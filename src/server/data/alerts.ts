// Direct alerts (design §10, file 65): an email naming the cause, and an activity_event of kind alert.
// The same cause is sent at most once every 12 hours per Student (the recorder VM's: once each time it goes wrong, #129).
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { getNotify } from "@/server/data/settings";
import { db } from "@/server/db/client";
import { activityEvent, user } from "@/server/db/schema";
import { alertEmailed, recipient } from "@/server/domain/email-settings";
import { sendEmail } from "@/server/email/resend";
import { alertEmail } from "@/server/email/templates/alert";
import { inQuietHours } from "@/server/domain/reminders";
import { instantToLocal } from "@/server/domain/time";
import { formatDate, whyNotRecorded } from "@/lib/format";

type Cause = { title: string; whatToDo: string | ((detail: Record<string, unknown>) => string) };
const CAUSES = {
  whatsapp_logged_out: {
    title: "WhatsApp logged the app out",
    whatToDo: "New announcements aren't being read. Open Settings → WhatsApp and link it again with a pairing code. If it keeps happening, check WhatsApp → Linked devices on your phone.",
  },
  whatsapp_replaced: {
    title: "another copy of the app connected to WhatsApp",
    whatToDo: "This copy stopped reading WhatsApp so the two don't fight. If you didn't start another one, unlink and link again from Settings.",
  },
  whatsapp_not_started: {
    title: "WhatsApp reading couldn't start",
    whatToDo: "The worker couldn't start reading WhatsApp (for example, the encryption key is missing). It retries every 5 minutes; check the server's .env.",
  },
  whatsapp_mismatch: {
    title: "WhatsApp refused the connection",
    whatToDo: "WhatsApp reported a multi-device mismatch. Unlink from Settings, then link again with a pairing code.",
  },
  ai_overflow: {
    title: "one batch of messages asked for too many changes",
    whatToDo: "The AI applied the first 10 changes and flagged the rest. Check the Activity Log for what was applied and what wasn't.",
  },
  ai_auth: {
    title: "the AI service refused the key or the model",
    whatToDo: "Auto Changes have stopped; messages are queued. Check NIM_API_KEY and NIM_MODEL in the server's .env (the key may be refused, or the model no longer offered). The AI checks again every 5 minutes.",
  },
  ai_outage: {
    title: "the AI service has been failing for over an hour",
    whatToDo: "NVIDIA NIM keeps timing out or refusing (busy or down). Auto Changes are delayed; messages are queued and retried every hour, and nothing is lost. If it lasts, check NIM's status page.",
  },
  drive_disconnected: {
    title: "Google Drive disconnected",
    whatToDo: "Google no longer accepts Course-manager's access to your Drive (it was removed, or it expired), so online classes can't be saved there. Open Settings → Online classes and connect Google Drive again.",
  },
  drive_almost_full: {
    title: "Google Drive is almost full",
    whatToDo: "Your Google account has less than 1 GB free, so the next online class's recording may not fit. Delete files you don't need and empty the bin in Google Drive (Gmail and Google Photos count too). You're told once until there is space again.",
  },
  recording_failed: {
    title: "an online class wasn't recorded",
    whatToDo: (p) =>
      `${String(p.courseCode)} ${p.kind ? String(p.kind) : "class"} on ${formatDate(String(p.date))} at ${String(p.startTime)}: ${whyNotRecorded(String(p.reason))}.${p.driveLink ? ` The part that was recorded: ${String(p.driveLink)}` : " Ask someone who was there for what you missed."}`,
  },
  recorder_not_starting: {
    title: "the recorder isn't starting",
    whatToDo: "The recorder VM hasn't started for 10 minutes, so an online class starting now isn't being recorded. Course-manager tries every minute until 15 minutes after the class's start; if you can, record it yourself. Check the recorder VM in the Azure portal.",
  },
  recorder_not_shutting_down: {
    title: "the recorder can't be shut down",
    whatToDo: "For 30 minutes the recorder VM couldn't be shut down, or Azure didn't say that it is, and it costs money while it runs. Course-manager keeps trying every minute. In the Azure portal, open the recorder VM and choose Stop until it says Stopped (deallocated).",
  },
  final_reminder_undeliverable: {
    title: "a Final Reminder couldn't be sent",
    whatToDo: "A reminder email failed until its Deadline passed. Check the dashboard for what's due, and check the Resend key and account.",
  },
} as const satisfies Record<string, Cause>;
export type AlertCause = keyof typeof CAUSES;
const RETRIED_BY_TICK = new Set<AlertCause>(["final_reminder_undeliverable", "recorder_not_starting", "recorder_not_shutting_down"]);
// Settings design, Rules: only alerts that need action now are emailed in quiet hours. These can wait for the morning:
// nothing is lost meanwhile (messages stay queued), as can recording_failed (sendWaitingAlerts). They're emailed by sendWaitingAlerts once quiet hours end.
const CAN_WAIT = new Set<AlertCause>(["ai_overflow", "ai_outage", "drive_almost_full"]);
const WAITING = sql`${activityEvent.payload} || '{"emailWaiting": true}'::jsonb`;

/** Returns true when the alert was raised, false when the same cause was already raised since `since` (12 hours ago). */
export async function raiseAlert(studentId: string, cause: AlertCause, detail: Record<string, unknown>, now: Date, since = new Date(+now - 12 * 3_600_000)) {
  const raised = await db.transaction(async (tx) => {
    // One alert decision at a time per Student and cause.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`alert:${studentId}:${cause}`}))`);
    const [recent] = await tx
      .select({ id: activityEvent.id })
      .from(activityEvent)
      .where(and(eq(activityEvent.studentId, studentId), eq(activityEvent.kind, "alert"), sql`${activityEvent.payload}->>'cause' = ${cause}`, gt(activityEvent.createdAt, since)));
    if (recent) return null;
    const [row] = await tx.insert(activityEvent).values({ studentId, kind: "alert", payload: { cause, ...detail }, createdAt: now }).returning({ id: activityEvent.id });
    return row!.id;
  });
  if (!raised) return false;
  if (CAN_WAIT.has(cause) && inQuietHours(instantToLocal(now).time, await getNotify(studentId))) {
    await db.update(activityEvent).set({ payload: WAITING }).where(eq(activityEvent.id, raised));
    return true;
  }
  const res = await emailAlert(studentId, cause, detail);
  // If the email didn't go out and a later tick will raise this cause again, forget it so that tick retries;
  // one-off causes (a logout) stay recorded in the Activity Log either way.
  if (res && !res.ok && RETRIED_BY_TICK.has(cause)) await db.delete(activityEvent).where(eq(activityEvent.id, raised));
  return true;
}

/** Emails one alert, unless the Student turned that kind off (it stays in the Activity Log, #82). */
async function emailAlert(studentId: string, cause: AlertCause, detail: Record<string, unknown>) {
  const [s] = await db.select({ email: user.email, notifyEmail: user.notifyEmail, alertsOff: user.alertsOff }).from(user).where(eq(user.id, studentId));
  if (!s || !alertEmailed(cause, s.alertsOff)) return null;
  const { title, whatToDo }: Cause = CAUSES[cause];
  return sendEmail(studentId, "alert", { to: recipient(s), ...alertEmail(title, typeof whatToDo === "string" ? whatToDo : whatToDo(detail), process.env.APP_ORIGIN ?? "") });
}

/**
 * Each tick: alerts held during quiet hours are emailed once they end (one email per held alert); and so is each class
 * that wasn't recorded (#129), whose Activity Log entry is its own and always waits for this. One that doesn't go out is
 * tried again each tick until the entry is a day old.
 */
export async function sendWaitingAlerts(now: Date) {
  const waiting = await db
    .select({ id: activityEvent.id, studentId: activityEvent.studentId, cause: sql<AlertCause>`coalesce(${activityEvent.payload}->>'cause', ${activityEvent.kind}::text)`, payload: activityEvent.payload, createdAt: activityEvent.createdAt })
    .from(activityEvent)
    .where(and(inArray(activityEvent.kind, ["alert", "recording_failed"]), sql`${activityEvent.payload}->>'emailWaiting' = 'true'`));
  for (const a of waiting) {
    if (inQuietHours(instantToLocal(now).time, await getNotify(a.studentId))) continue;
    // Taken first, by one tick only: a slow tick can still be running when the next one starts.
    const [taken] = await db.update(activityEvent).set({ payload: sql`${activityEvent.payload} - 'emailWaiting'` }).where(and(eq(activityEvent.id, a.id), sql`${activityEvent.payload} ? 'emailWaiting'`)).returning({ id: activityEvent.id });
    const res = taken && (await emailAlert(a.studentId, a.cause, a.payload));
    if (res && !res.ok && +now - +a.createdAt < 24 * 3_600_000) await db.update(activityEvent).set({ payload: WAITING }).where(eq(activityEvent.id, a.id));
  }
}
