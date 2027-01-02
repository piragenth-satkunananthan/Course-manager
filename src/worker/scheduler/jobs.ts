// The scheduler's jobs (design file 65). Each takes `now`, so tests can drive them with an injected clock.
import { and, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { decrypt, loadKey } from "@/server/crypto";
import { loadDueSteps } from "@/server/data/assignment-steps";
import { loadOpenDeadlines } from "@/server/data/assessments";
import { db } from "@/server/db/client";
import { autoChange, emailLog, entityVersion, inboxMessage, unknownCourseMention, user, waGroup } from "@/server/db/schema";
import { type CheckTheseInput, isDigestWindow, selectDigest } from "@/server/domain/digest";
import { recipient } from "@/server/domain/email-settings";
import { remindersDue } from "@/server/domain/reminders";
import { getNotify } from "@/server/data/settings";
import { checkSpace, driveAccess, linksToCheck, markChecked } from "@/server/data/google-drive";
import { todayIn } from "@/server/domain/time";
import { digestEmail } from "@/server/email/templates/digest";
import { finalReminderEmail } from "@/server/email/templates/final-reminder";
import { formatDate } from "@/lib/format";
import { log } from "@/server/log";
import { raiseAlert } from "@/server/data/alerts";
import { claimAndSend, lastDigestAt, recordSkippedDigest } from "./claim";

const origin = () => process.env.APP_ORIGIN ?? "";
// `email`: where this Student's emails go (a confirmed address, else the login email; #82).
const students = () =>
  db
    .select({ id: user.id, login: user.email, notifyEmail: user.notifyEmail, paused: user.autoChangesPaused, timeFormat: user.timeFormat })
    .from(user)
    .then((rows) => rows.map((r) => ({ ...r, email: recipient({ email: r.login, notifyEmail: r.notifyEmail }) })));

/** Check these (#14): risky changes not undone and Possibly Missed messages since the last digest, and every open Unknown Course. */
/** The digest's Check these (exported for the AI worker's test: another group's message never reaches it, #49). */
export async function loadCheckThese(studentId: string, since: Date, paused: boolean): Promise<CheckTheseInput> {
  const key = loadKey();
  const [riskyChanges, missed, unknownCourses] = await Promise.all([
    db
      .select({ summary: autoChange.summary, risk: autoChange.risk })
      .from(autoChange)
      .where(and(eq(autoChange.studentId, studentId), ne(autoChange.risk, "normal"), isNull(autoChange.undoneAt), gt(autoChange.createdAt, since)))
      .orderBy(autoChange.createdAt),
    db
      .select({ kind: inboxMessage.kind, senderName: inboxMessage.senderName, groupSubject: waGroup.subject, textEnc: inboxMessage.textEnc, decision: inboxMessage.decision, decisionReason: inboxMessage.decisionReason })
      .from(inboxMessage)
      .innerJoin(waGroup, eq(waGroup.id, inboxMessage.waGroupId))
      .where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.possiblyMissed, true), isNull(inboxMessage.revokedAt), gt(inboxMessage.possiblyMissedAt, since)))
      .orderBy(inboxMessage.sentAt),
    db.select({ name: unknownCourseMention.name }).from(unknownCourseMention).where(and(eq(unknownCourseMention.studentId, studentId), eq(unknownCourseMention.status, "open"))).orderBy(unknownCourseMention.createdAt),
  ]);
  // "other" with text is a refused edit (#156): the email gives the reason, never the words, which could pass for an announcement.
  const possiblyMissed = missed.map((m) => ({ senderName: m.senderName, groupSubject: m.groupSubject, text: m.textEnc && m.kind !== "other" ? decrypt(m.textEnc, key) : null, reason: m.decision === "possibly_missed" ? m.decisionReason : null }));
  return { riskyChanges, possiblyMissed, unknownCourses, paused };
}

/** Open Deadlines whose reminder is due (the Student's lead time, an optional second reminder, quiet hours; U44): one rule for email and phone. */
export async function dueReminders(studentId: string, now: Date) {
  const prefs = await getNotify(studentId);
  return remindersDue(await loadOpenDeadlines(studentId, { examsFrom: todayIn(now), includeTba: false }), now, prefs);
}

/** Emails each due reminder with none of that kind logged for the Deadline's current due instant (a moved one gets a new one). */
export async function runFinalReminders(now: Date) {
  for (const s of await students()) {
    for (const { item: d, kind, hours } of await dueReminders(s.id, now)) {
      await claimAndSend(
        { studentId: s.id, kind: kind === "final" ? "final_reminder" : "second_reminder", entityType: d.deadline.type, entityId: d.id, dueAt: d.dueAt! },
        { to: s.email, ...finalReminderEmail(d.deadline, origin(), hours, s.timeFormat) },
      );
    }
    // A reminder still failed when its Deadline arrived: give up on it and alert (§10). Failures from the last day count,
    // so each is alerted at most twice (at its due instant and 12 hours later).
    const [givenUp] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(emailLog)
      .where(and(eq(emailLog.studentId, s.id), eq(emailLog.kind, "final_reminder"), eq(emailLog.status, "failed"), sql`${emailLog.dueAt} <= ${now}`, sql`${emailLog.dueAt} > ${new Date(+now - 86_400_000)}`));
    if (givenUp && givenUp.n > 0) await raiseAlert(s.id, "final_reminder_undeliverable", { count: givenUp.n }, now);
  }
}

/** At most one digest a day, within two hours of the Student's digest time (07:00 by default; U44); a day with nothing to report is recorded as skipped. */
export async function runDigest(now: Date) {
  const today = todayIn(now);
  for (const s of await students()) {
    const prefs = await getNotify(s.id);
    if (!isDigestWindow(now, prefs)) continue;
    const open = await loadOpenDeadlines(s.id, { examsFrom: today, includeTba: false });
    // Added or moved since the last digest: creates, and edits or undos that touched a due date or time. Before the
    // first digest, everything still open is new.
    const since = (await lastDigestAt(s.id, today)) ?? new Date(0);
    const changed = open.length
      ? await db
          .selectDistinct({ id: entityVersion.entityId })
          .from(entityVersion)
          .where(
            and(
              eq(entityVersion.studentId, s.id),
              inArray(entityVersion.entityId, open.map((d) => d.id)),
              gt(entityVersion.createdAt, since),
              sql`(${entityVersion.op} = 'create' or (${entityVersion.op} in ('update', 'undo') and ${entityVersion.after} ?| array['dueDate','dueTime','date','startTime']))`,
            ),
          )
      : [];
    // Until the Assignment is due: after that its own line says enough, and an old step would be in every digest (#265).
    const stillDue = new Map(open.flatMap(({ deadline: d }) => (d.type === "assignment" && d.item.dueDate >= today ? [[d.item.id, d.item]] : [])));
    const steps = (await loadDueSteps(s.id, [...stillDue.keys()], today)).map((x) => `${stillDue.get(x.assignmentId)!.courseCode} · ${stillDue.get(x.assignmentId)!.title}: ${x.text}${x.date < today ? ` (since ${formatDate(x.date)})` : ""}`);
    const sections = selectDigest(open, new Set(changed.map((c) => c.id)), today, await loadCheckThese(s.id, since, s.paused), prefs.digestDays, steps);
    if (!sections) {
      await recordSkippedDigest(s.id, today);
      continue;
    }
    const email = digestEmail({ dueSoon: sections.dueSoon.map((d) => d.deadline), addedOrMoved: sections.addedOrMoved.map((d) => d.deadline), steps: sections.steps, checkThese: sections.checkThese }, formatDate(today), origin(), s.timeFormat);
    await claimAndSend({ studentId: s.id, kind: "digest", digestDate: today }, { to: s.email, ...email });
  }
}

/**
 * Google Drive connections (#126), each checked every 6 hours by getting an access token, so a revoked or expired one
 * is found before a class needs it: marked disconnected, logged and emailed once. Google being unreachable isn't a
 * disconnection: logged, and checked again in 6 hours. Under 1 GB free is told once until space is freed (#129).
 */
export async function runDriveCheck(now: Date) {
  for (const { studentId } of await linksToCheck(now)) {
    await markChecked(studentId, now);
    try {
      const { token, newlyDisconnected } = await driveAccess(studentId, now);
      if (newlyDisconnected) await raiseAlert(studentId, "drive_disconnected", {}, now);
      if (token && (await checkSpace(studentId, token, now))) await raiseAlert(studentId, "drive_almost_full", {}, now);
    } catch (e) {
      log.warn("google drive check failed", { error: e });
    }
  }
}
