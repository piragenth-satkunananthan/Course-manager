// Online classes (#127, spec #124): Zoom links on classes, and the recorder's work. A link is encrypted with the data key
// and never logged. A class is matched to its online_class row by (Course, date, start time).
import { createHash, timingSafeEqual } from "node:crypto";
import { and, between, desc, eq, gte, inArray, isNull, lte, min, notInArray, or, sql } from "drizzle-orm";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db, type Tx } from "@/server/db/client";
import { activityEvent, classSession, course, inboxMessage, onlineClass, onlineLinkChange, recorderToken, recordingDue, semester, user } from "@/server/db/schema";
import { expandOccurrences } from "@/server/domain/occurrences";
import { HAND_OUT_MIN, missedEnd, type RecorderClass, recorderHas } from "@/server/domain/recorder";
import { instantToLocal, localToInstant, todayIn } from "@/server/domain/time";
import { DriveDisconnected, DriveRefused } from "@/server/google/drive";
import { AppError, invalid, notFound } from "@/server/http/errors";
import { formatDate, WEEKDAYS } from "@/lib/format";
import type { Operation } from "@/shared/schemas/ai-ops";
import { type OnlineLinkSet, type RecorderStatus, type RecorderUpload, zoomLinksIn } from "@/shared/schemas/online-class";
import { recorderJoinsAs } from "@/shared/schemas/settings";
import { log } from "@/server/log";
import { raiseAlert } from "./alerts";
import type * as z from "zod";
import { courseFileLink, courseUploadSession } from "./google-drive";
import { getOccurrences, loadTimetable } from "./timetable";

const OPEN = ["scheduled", "cancelled"] as const; // not given to the recorder yet: the Student can still change these
const BUSY = ["starting", "waiting_room", "recording", "uploading"] as const; // the recorder has it
const hhmm = (t: string) => t.slice(0, 5);

/** Add, Change or Remove the link of one class, or of every class of its weekly Class Session. */
export async function setOnlineLink(studentId: string, v: OnlineLinkSet) {
  const key = loadKey();
  const [c] = await db.select({ id: course.id }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, v.courseId)));
  if (!c) throw notFound("Course");
  let weekly: Buffer | null = null;
  if (v.classSessionId) {
    const [s] = await db
      .select({ linkEnc: classSession.onlineLinkEnc })
      .from(classSession)
      .where(and(eq(classSession.studentId, studentId), eq(classSession.courseId, v.courseId), eq(classSession.id, v.classSessionId), isNull(classSession.deletedAt)));
    if (!s) throw notFound("Class");
    weekly = s.linkEnc;
  }
  const linkEnc = v.link ? encrypt(v.link, key) : null;
  const setAt = new Date();
  await db.transaction(async (tx) => {
    if (v.every) {
      await tx.update(classSession).set({ onlineLinkEnc: linkEnc, onlineLinkMessageId: null, onlineLinkSetAt: setAt }).where(eq(classSession.id, v.classSessionId!));
      // Every class means every class: its one-class links and "not this time"s from today on give way.
      await tx.delete(onlineClass).where(and(eq(onlineClass.classSessionId, v.classSessionId!), gte(onlineClass.date, todayIn()), inArray(onlineClass.status, OPEN)));
      return;
    }
    const occ = and(eq(onlineClass.courseId, v.courseId), eq(onlineClass.date, v.date), eq(onlineClass.startTime, v.startTime));
    // Removing one class's link keeps a "cancelled" row: no online class this time, and when it was removed, so that an
    // older message doesn't put a link back (#128). With no weekly link the row holds an empty text, not the old link.
    const set = { linkEnc: linkEnc ?? weekly ?? encrypt("", key), endTime: v.endTime, status: linkEnc ? ("scheduled" as const) : ("cancelled" as const), sourceMessageId: null, linkSetAt: setAt }; // by hand: from no message
    await tx
      .insert(onlineClass)
      .values({ studentId, courseId: v.courseId, classSessionId: v.classSessionId, date: v.date, startTime: v.startTime, ...set })
      .onConflictDoUpdate({ target: [onlineClass.courseId, onlineClass.date, onlineClass.startTime], set, setWhere: inArray(onlineClass.status, OPEN) });
    // Checked after the write: a row the recorder took first was left as it is, so saying "saved" would be untrue.
    const [taken] = await tx.select({ id: onlineClass.id }).from(onlineClass).where(and(occ, notInArray(onlineClass.status, [...OPEN])));
    if (taken) throw new AppError("CONFLICT", "The recorder already has this class, so its link can't be changed now.");
  });
  return null;
}

/** Classes on the local dates of from..to, on Courses with recording on, that have a link; with what the recorder did with each. */
export async function recordableClasses(from: Date, to: Date) {
  const [d1, d2] = [instantToLocal(from).date, instantToLocal(to).date];
  const on = await db
    .select({ id: course.id, studentId: course.studentId })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(course.recordOnline, true), isNull(course.archivedAt), isNull(semester.archivedAt)));
  const out = [];
  for (const studentId of new Set(on.map((c) => c.studentId))) {
    const recording = new Set(on.filter((c) => c.studentId === studentId).map((c) => c.id));
    const found = (await getOccurrences(studentId, d1, d2)).filter((o) => o.status !== "cancelled" && o.onlineLink && recording.has(o.courseId));
    if (!found.length) continue;
    const rows = await db
      .select({ id: onlineClass.id, courseId: onlineClass.courseId, date: onlineClass.date, startTime: onlineClass.startTime, status: onlineClass.status })
      .from(onlineClass)
      .where(and(eq(onlineClass.studentId, studentId), between(onlineClass.date, d1, d2)));
    const rowOf = new Map(rows.map((r) => [`${r.courseId}|${r.date}|${hhmm(r.startTime)}`, r]));
    for (const o of found) {
      const r = rowOf.get(`${o.courseId}|${o.date}|${o.startTime}`);
      out.push({ ...o, studentId, link: o.onlineLink!, rowId: r?.id ?? null, status: r?.status ?? "scheduled", startsAt: localToInstant(o.date, o.startTime), endsAt: localToInstant(o.date, o.endTime) });
    }
  }
  return out;
}

/**
 * The classes the recorder has, straight from online_class: a Course's recording turned off, an archive or a Session
 * Change doesn't drop them. With `since`, also the ones it had that it reported on from then (#129).
 */
export async function recorderClasses(since?: Date) {
  const rows = await db
    .select()
    .from(onlineClass)
    .where(or(inArray(onlineClass.status, BUSY), since && gte(onlineClass.reportedAt, since)));
  return rows.map(({ id, status, restartAt, restartedAt, ...r }) => ({
    id, status, restartAt, restartedAt, reportedAt: r.reportedAt ?? r.updatedAt, // no report time: taken before #129
    startsAt: localToInstant(r.date, r.startTime), endsAt: r.endTime ? localToInstant(r.date, r.endTime) : null,
  }));
}

/** The recorder's next class (D4): one link at a time, each given out once, within 15 minutes of its start; the earliest first (D9). */
export async function takeNextClass(now: Date) {
  if ((await recorderClasses()).some((c) => recorderHas(c, now))) return null; // one recorder, so one class at a time (ADR-0008)
  const window = HAND_OUT_MIN * 60_000;
  const due = (await recordableClasses(new Date(+now - window), new Date(+now + window)))
    .filter((c) => c.status === "scheduled" && Math.abs(+c.startsAt - +now) <= window)
    .sort((x, y) => +x.startsAt - +y.startsAt);
  for (const c of due) {
    // Given out once: only a "scheduled" row turns "starting", and a weekly class's row is made here, once.
    const [taken] = c.rowId
      ? await db.update(onlineClass).set({ status: "starting", reportedAt: now }).where(and(eq(onlineClass.id, c.rowId), eq(onlineClass.status, "scheduled"))).returning({ id: onlineClass.id })
      : await db
          .insert(onlineClass)
          .values({ studentId: c.studentId, courseId: c.courseId, classSessionId: c.classSessionId, date: c.date, startTime: c.startTime, endTime: c.endTime, linkEnc: encrypt(c.link, loadKey()), status: "starting", reportedAt: now })
          .onConflictDoNothing()
          .returning({ id: onlineClass.id });
    if (!taken) continue;
    const [u] = await db.select({ name: user.name, recorderName: user.recorderName, fps: user.recordFps, quality: user.recordQuality }).from(user).where(eq(user.id, c.studentId));
    return { id: taken.id, link: c.link, joinAs: recorderJoinsAs(u!.recorderName ?? u!.name), courseCode: c.courseCode, kind: c.kind, date: c.date, startTime: c.startTime, endTime: c.endTime, fps: u!.fps, quality: u!.quality };
  }
  return null;
}

/**
 * The recorder's report on a class it has; false once that class is done, failed or skipped, or was never given out. The
 * same status again, or a late earlier one, only says it is still there (#129). done, and failed when part of the class
 * was saved, comes with its Drive file, checked to be one the app put in the Course's folder; the class then shows it as
 * "Recording". An {error} when Drive can't confirm the file.
 */
export async function setRecorderStatus(id: string, { status, reason, error, driveFileId, durationSeconds }: z.output<typeof RecorderStatus>) {
  let driveLink: string | null = null;
  if (driveFileId) {
    const [r] = await db.select().from(onlineClass).where(and(eq(onlineClass.id, id), inArray(onlineClass.status, BUSY)));
    if (!r) return false;
    try {
      driveLink = await courseFileLink(r.studentId, r.courseId, driveFileId);
    } catch (e) {
      return driveRefusal(r.studentId, e);
    }
    if (!driveLink) return { error: "drive_file_not_found" as const }; // a leaked token can't point the class at another file
  }
  return db.transaction(async (tx) => {
    const [r] = await tx
      .update(onlineClass)
      .set({
        status: sql`greatest(${onlineClass.status}, ${status}::online_class_status)`, // the enum's order is a class's order
        reportedAt: new Date(),
        ...((status === "failed" || status === "skipped") && { failureReason: reason || error || "the recorder didn't say why" }),
        ...(driveFileId && { driveFileId, driveLink, durationSeconds }),
      })
      .where(and(eq(onlineClass.id, id), inArray(onlineClass.status, BUSY)))
      .returning();
    if (!r) return false;
    if (!(BUSY as readonly string[]).includes(r.status)) await logRecording(tx, r);
    return true;
  });
}

/**
 * The Activity Log's entry for a class that ended, in the transaction that ends it, so it is told once: "Recorded …", or
 * why it wasn't (#129), which the worker's next minute emails (sendWaitingAlerts).
 */
async function logRecording(tx: Tx, r: typeof onlineClass.$inferSelect) {
  const [c] = await tx.select({ code: course.code }).from(course).where(eq(course.id, r.courseId));
  const [s] = r.classSessionId ? await tx.select({ kind: classSession.kind }).from(classSession).where(eq(classSession.id, r.classSessionId)) : [];
  const payload = { onlineClassId: r.id, courseId: r.courseId, courseCode: c!.code, kind: s?.kind ?? null, date: r.date, startTime: hhmm(r.startTime), driveLink: r.driveLink, durationSeconds: r.durationSeconds };
  await tx.insert(activityEvent).values({ studentId: r.studentId, ...(r.status === "done" ? { kind: "recording_done", payload } : { kind: "recording_failed", payload: { ...payload, reason: r.failureReason, emailWaiting: true } }) });
}

/** The recorder still has the class and hasn't reported on it since the worker looked. */
const silentSince = (c: { reportedAt: Date }) => and(inArray(onlineClass.status, BUSY), or(isNull(onlineClass.reportedAt), lte(onlineClass.reportedAt, c.reportedAt)));

/** #129: the worker ends a class the recorder can't finish, unless the recorder reported since the worker looked. */
export const failClass = (c: { id: string; reportedAt: Date }, reason: string) =>
  db.transaction(async (tx) => {
    const [r] = await tx
      .update(onlineClass)
      .set({ status: "failed", failureReason: reason })
      .where(and(eq(onlineClass.id, c.id), silentSince(c)))
      .returning();
    if (r) await logRecording(tx, r);
  });

/** #129: the recorder VM's restart for a class begins; false when the recorder reported since the worker looked. */
export const beginRestart = async (c: { id: string; reportedAt: Date }, now: Date) =>
  (await db.update(onlineClass).set({ restartAt: now }).where(and(eq(onlineClass.id, c.id), isNull(onlineClass.restartAt), silentSince(c))).returning({ id: onlineClass.id })).length > 0;

/** #129: and its VM, deallocated, is being started again. */
export const markRestarted = (id: string, now: Date) => db.update(onlineClass).set({ restartedAt: now }).where(eq(onlineClass.id, id));

/** #129: the start of the first day with a class still to be recorded or told about; null when there is none. */
export async function firstDue() {
  const [d] = await db.select({ date: min(recordingDue.date) }).from(recordingDue);
  return d?.date ? localToInstant(d.date, "00:00") : null;
}

/**
 * #129: ends each class whose time to be given out passed with no recorder taking it. Only one the worker saw asked for in
 * time (recording_due, kept here to the classes that still are): one whose recording or link came later is left alone.
 */
export async function endMissedClasses(now: Date, recordable: Awaited<ReturnType<typeof recordableClasses>>, others: RecorderClass[]) {
  const keyOf = (c: { courseId: string; date: string; startTime: string }) => `${c.courseId}|${c.date}|${hhmm(c.startTime)}`;
  const asked = new Map(recordable.filter((c) => c.status === "scheduled").map((c) => [keyOf(c), c]));
  const due = await db.select().from(recordingDue);
  const row = (d: typeof recordingDue.$inferInsert) => and(eq(recordingDue.courseId, d.courseId), eq(recordingDue.date, d.date), eq(recordingDue.startTime, d.startTime));
  for (const d of due.filter((x) => !asked.has(keyOf(x)))) await db.delete(recordingDue).where(row(d));
  const seen = new Set(due.map(keyOf));
  for (const [key, c] of asked) {
    try {
      const end = missedEnd(c, now, others);
      if (!end) await db.insert(recordingDue).values({ courseId: c.courseId, date: c.date, startTime: c.startTime }).onConflictDoNothing();
      else if (seen.has(key))
        await db.transaction(async (tx) => {
          const set = { status: end.status, failureReason: end.reason };
          const [r] = c.rowId
            ? await tx.update(onlineClass).set(set).where(and(eq(onlineClass.id, c.rowId), eq(onlineClass.status, "scheduled"))).returning()
            : await tx
                .insert(onlineClass)
                .values({ studentId: c.studentId, courseId: c.courseId, classSessionId: c.classSessionId, date: c.date, startTime: c.startTime, endTime: c.endTime, linkEnc: encrypt(c.link, loadKey()), ...set })
                .onConflictDoNothing()
                .returning();
          if (r) await logRecording(tx, r);
        });
    } catch (e) {
      log.error("a missed online class couldn't be ended", { courseId: c.courseId, date: c.date, error: e }); // the others go on; tried again next minute
    }
  }
}

/**
 * Where the recorder uploads the class it has (#127): a resumable upload session in its Course's Drive folder, made with
 * the Student's own Drive connection (#126), so the recorder never holds a Google token. null: not a class it has.
 */
export async function recordingUploadSession(id: string, f: RecorderUpload) {
  const [r] = await db.select().from(onlineClass).where(and(eq(onlineClass.id, id), inArray(onlineClass.status, BUSY)));
  if (!r) return null;
  try {
    const uploadUrl = await courseUploadSession(r.studentId, r.courseId, f.name, f.mimeType, f.sizeBytes);
    await db.update(onlineClass).set({ sizeBytes: f.sizeBytes }).where(eq(onlineClass.id, id));
    return { uploadUrl };
  } catch (e) {
    return driveRefusal(r.studentId, e);
  }
}

/** A Drive answer the recorder can report as the class's failure; anything else is thrown (500: it tries again). */
async function driveRefusal(studentId: string, e: unknown) {
  if (e instanceof DriveRefused) return { error: e.reason === "storageQuotaExceeded" ? ("drive_full" as const) : ("drive_refused" as const) };
  if (!(e instanceof DriveDisconnected)) throw e;
  if ((e as DriveDisconnected & { newlyDisconnected?: boolean }).newlyDisconnected) await raiseAlert(studentId, "drive_disconnected", {}, new Date());
  return { error: "drive_not_connected" as const };
}

/** Is this the recorder's token (D4)? Its SHA-256 compared in constant time with each stored one. */
export async function isRecorderToken(token: string) {
  const hash = createHash("sha256").update(token).digest();
  let ok = false;
  for (const { tokenHash } of await db.select({ tokenHash: recorderToken.tokenHash }).from(recorderToken)) {
    const stored = Buffer.from(tokenHash, "hex");
    if (stored.length === hash.length && timingSafeEqual(stored, hash)) ok = true;
  }
  if (ok) await db.update(recorderToken).set({ lastUsedAt: new Date() }).where(eq(recorderToken.tokenHash, hash.toString("hex")));
  return ok;
}

// ---- Links the AI found (#128, D10) ----

type LinkOp = Extract<Operation, { op: "set_online_link" }>;
/** One class's or one weekly class's new link, for its Auto Change and the Undo. */
export type LinkWrite = { entityId: string; summary: string; undo: Omit<typeof onlineLinkChange.$inferInsert, "autoChangeId"> };

/**
 * An AI Zoom link, inside the batch's transaction. The link is the one in the source message (validation found it, and the
 * class): the AI never copies it. One class: its online_class row. Every class: each weekly class of the kind, and its
 * one-class links from today on, so the new link is on every class. The most recently sent wins: a message sent before
 * the current link was sent, or set or removed by hand, changes nothing. A class the recorder already has is refused, so
 * the message is Possibly Missed.
 */
export async function applyAiLink(tx: Tx, studentId: string, op: LinkOp, setAt: string): Promise<LinkWrite[]> {
  const key = loadKey();
  const sources = await tx
    .select({ id: inboxMessage.id, textEnc: inboxMessage.textEnc })
    .from(inboxMessage)
    .where(and(eq(inboxMessage.studentId, studentId), inArray(inboxMessage.id, op.sourceMessageIds)))
    .orderBy(desc(inboxMessage.sentAt));
  const from = sources.map((m) => ({ id: m.id, links: m.textEnc ? zoomLinksIn(decrypt(m.textEnc, key)) : [] })).find((m) => m.links.length === 1);
  if (!from) throw invalid("link", "The message has no Zoom link");
  const [link, messageId] = [from.links[0]!, from.id];
  const sentAt = new Date(setAt);
  const taken = () => new AppError("CONFLICT", "The recorder already has this class");

  const [c] = await tx
    .select({ code: course.code, semesterId: course.semesterId, groupId: course.sessionGroupId, start: semester.startDate, end: semester.endDate })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(course.studentId, studentId), eq(course.id, op.courseId)));
  if (!c) throw notFound("Course");
  const { sessions, changes } = await loadTimetable(tx, studentId, [{ id: op.courseId, semesterId: c.semesterId, start: c.start, end: c.end, groupId: c.groupId }]);
  const weekly = await tx
    .select({ id: classSession.id, enc: classSession.onlineLinkEnc, messageId: classSession.onlineLinkMessageId, setAt: classSession.onlineLinkSetAt })
    .from(classSession)
    .where(and(eq(classSession.studentId, studentId), eq(classSession.courseId, op.courseId), isNull(classSession.deletedAt)))
    .for("no key update"); // not "update": the recorder's insert of a class's row must not wait for this
  const out: LinkWrite[] = [];

  /** `w`: its weekly class as it was before this message; a class with no link of its own has that one's. */
  async function oneClass(o: { classSessionId: string | null; kind: string; date: string; startTime: string; endTime: string }, w: (typeof weekly)[number] | undefined, weeklyLink = w?.enc ? decrypt(w.enc, key) : null) {
    const [row] = await tx
      .select()
      .from(onlineClass)
      .where(and(eq(onlineClass.studentId, studentId), eq(onlineClass.courseId, op.courseId), eq(onlineClass.date, o.date), eq(onlineClass.startTime, o.startTime)))
      .for("update"); // the recorder can't take the class between this check and the write
    if (row && !(OPEN as readonly string[]).includes(row.status)) throw taken();
    const had = row ? (row.status === "cancelled" ? null : decrypt(row.linkEnc, key)) : weeklyLink;
    if (had === link || [row?.linkSetAt, w?.setAt].some((t) => t && t >= sentAt)) return;
    const set = { linkEnc: encrypt(link, key), status: "scheduled" as const, sourceMessageId: messageId, endTime: o.endTime, linkSetAt: sentAt };
    const [r] = row
      ? await tx.update(onlineClass).set(set).where(and(eq(onlineClass.studentId, studentId), eq(onlineClass.id, row.id))).returning({ id: onlineClass.id })
      : await tx.insert(onlineClass).values({ studentId, courseId: op.courseId, classSessionId: o.classSessionId, date: o.date, startTime: o.startTime, ...set }).onConflictDoNothing().returning({ id: onlineClass.id });
    if (!r) throw taken(); // the recorder made its row first
    out.push({
      entityId: r.id, summary: `${c!.code} ${o.kind} ${formatDate(o.date)}: Zoom link ${had ? "changed" : "added"}`,
      undo: { onlineClassId: r.id, messageId, beforeEnc: row?.linkEnc ?? null, beforeStatus: row?.status ?? null, beforeMessageId: row?.sourceMessageId ?? null, beforeSetAt: row?.linkSetAt ?? null },
    });
  }

  if (!op.every) {
    const o = expandOccurrences(sessions, changes, { from: op.date!, to: op.date! }).find((x) => x.courseId === op.courseId && x.startTime === op.start && x.status !== "cancelled");
    if (!o) throw invalid("date", "Not a class in the timetable");
    await oneClass(o, weekly.find((r) => r.id === o.classSessionId));
    return out;
  }
  const today = todayIn();
  const meant = sessions.filter((x) => x.courseId === op.courseId && (!op.kind || x.kind === op.kind) && (!op.start || x.startTime === op.start) && (!x.effectiveUntil || x.effectiveUntil >= today));
  if (!meant.length) throw invalid("start", "No such weekly class");
  for (const s of meant) {
    const w = weekly.find((r) => r.id === s.id)!;
    const had = w.enc ? decrypt(w.enc, key) : null;
    if (had !== link) {
      if (w.setAt && w.setAt >= sentAt) continue; // every class's link was set or removed since
      await tx.update(classSession).set({ onlineLinkEnc: encrypt(link, key), onlineLinkMessageId: messageId, onlineLinkSetAt: sentAt }).where(and(eq(classSession.studentId, studentId), eq(classSession.id, s.id)));
      out.push({
        entityId: s.id, summary: `${c.code} ${s.kind} ${WEEKDAYS[s.weekday - 1]!.slice(0, 3)} ${s.startTime}, every week: Zoom link ${had ? "changed" : "added"}`,
        undo: { classSessionId: s.id, messageId, beforeEnc: w.enc, beforeMessageId: w.messageId, beforeSetAt: w.setAt },
      });
    }
    // A class whose weekly link the Student took off ("not this time") stays without one. Locked, so one the recorder takes now is left out.
    const own = await tx
      .select()
      .from(onlineClass)
      .where(and(eq(onlineClass.studentId, studentId), eq(onlineClass.classSessionId, s.id), gte(onlineClass.date, today), inArray(onlineClass.status, had ? ["scheduled"] : OPEN)))
      .for("update");
    for (const r of own) await oneClass({ classSessionId: s.id, kind: s.kind, date: r.date, startTime: r.startTime, endTime: r.endTime ?? s.endTime }, w, link);
  }
  return out;
}

/**
 * The Undo rule for an AI link: unchanged since while the class's link still comes from the change's message, and the
 * recorder doesn't have the class yet. `lock` holds the row until the Undo's write. online_link_change has no
 * student_id: it is read by the id of an Auto Change already loaded for this Student.
 */
export async function aiLinkUndoState(x: typeof db | Tx, c: { id: string; studentId: string; undoneAt: Date | null }, lock = false) {
  if (c.undoneAt) return { ok: false as const, reason: "Already undone" };
  const [u] = await x.select().from(onlineLinkChange).where(eq(onlineLinkChange.autoChangeId, c.id));
  if (!u) return { ok: false as const, reason: "This change can't be undone" };
  let now: { messageId: string | null; status?: string } | undefined;
  if (u.onlineClassId) {
    const q = x.select({ messageId: onlineClass.sourceMessageId, status: onlineClass.status }).from(onlineClass).where(and(eq(onlineClass.studentId, c.studentId), eq(onlineClass.id, u.onlineClassId)));
    [now] = lock ? await q.for("update") : await q;
  } else if (u.classSessionId) {
    const q = x.select({ messageId: classSession.onlineLinkMessageId }).from(classSession).where(and(eq(classSession.studentId, c.studentId), eq(classSession.id, u.classSessionId)));
    [now] = lock ? await q.for("update") : await q;
  }
  if (now?.status && !(OPEN as readonly string[]).includes(now.status)) return { ok: false as const, reason: "The recorder already has this class" };
  if (now && now.messageId === u.messageId) return { ok: true as const, u };
  return { ok: false as const, reason: now?.messageId ? "A later message changed this" : "You edited this after the change" };
}

/** Puts back the link an AI link replaced: none (one class: its row goes), the Student's, or an earlier message's. */
export async function undoAiLink(tx: Tx, studentId: string, u: typeof onlineLinkChange.$inferSelect) {
  if (!u.onlineClassId) {
    const before = { onlineLinkEnc: u.beforeEnc, onlineLinkMessageId: u.beforeMessageId, onlineLinkSetAt: u.beforeSetAt };
    return void (await tx.update(classSession).set(before).where(and(eq(classSession.studentId, studentId), eq(classSession.id, u.classSessionId!))));
  }
  const mine = and(eq(onlineClass.studentId, studentId), eq(onlineClass.id, u.onlineClassId));
  if (!u.beforeEnc) await tx.delete(onlineClass).where(mine);
  else await tx.update(onlineClass).set({ linkEnc: u.beforeEnc, status: u.beforeStatus!, sourceMessageId: u.beforeMessageId, linkSetAt: u.beforeSetAt! }).where(mine);
}
