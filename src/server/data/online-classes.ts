// Online classes (#127, spec #124): Zoom links on classes, and the recorder's work. A link is encrypted with the data key
// and never logged. A class is matched to its online_class row by (Course, date, start time).
import { createHash, timingSafeEqual } from "node:crypto";
import { and, between, eq, gte, inArray, isNull, notInArray } from "drizzle-orm";
import { encrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { activityEvent, classSession, course, onlineClass, recorderToken, semester, user } from "@/server/db/schema";
import { HAND_OUT_MIN, recorderHas } from "@/server/domain/recorder";
import { instantToLocal, localToInstant, todayIn } from "@/server/domain/time";
import { DriveDisconnected, DriveRefused } from "@/server/google/drive";
import { AppError, notFound } from "@/server/http/errors";
import type { OnlineLinkSet, RecorderStatus, RecorderUpload } from "@/shared/schemas/online-class";
import { raiseAlert } from "./alerts";
import type * as z from "zod";
import { courseFileLink, courseUploadSession } from "./google-drive";
import { getOccurrences } from "./timetable";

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
  await db.transaction(async (tx) => {
    if (v.every) {
      await tx.update(classSession).set({ onlineLinkEnc: linkEnc }).where(eq(classSession.id, v.classSessionId!));
      // Every class means every class: its one-class links and "not this time"s from today on give way.
      await tx.delete(onlineClass).where(and(eq(onlineClass.classSessionId, v.classSessionId!), gte(onlineClass.date, todayIn()), inArray(onlineClass.status, OPEN)));
      return;
    }
    const occ = and(eq(onlineClass.courseId, v.courseId), eq(onlineClass.date, v.date), eq(onlineClass.startTime, v.startTime));
    // Removing one class's link when its weekly class has one keeps a "cancelled" row: no online class this time.
    const enc = linkEnc ?? weekly;
    const set = enc && { linkEnc: enc, endTime: v.endTime, status: linkEnc ? ("scheduled" as const) : ("cancelled" as const) };
    if (!set) await tx.delete(onlineClass).where(and(occ, inArray(onlineClass.status, OPEN)));
    else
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

/** The classes the recorder has, straight from online_class: a Course's recording turned off, an archive or a Session Change doesn't drop them. */
export async function recorderClasses() {
  const rows = await db
    .select({ date: onlineClass.date, startTime: onlineClass.startTime, endTime: onlineClass.endTime, status: onlineClass.status })
    .from(onlineClass)
    .where(inArray(onlineClass.status, BUSY));
  return rows.map((r) => ({ status: r.status, startsAt: localToInstant(r.date, r.startTime), endsAt: r.endTime ? localToInstant(r.date, r.endTime) : null }));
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
      ? await db.update(onlineClass).set({ status: "starting" }).where(and(eq(onlineClass.id, c.rowId), eq(onlineClass.status, "scheduled"))).returning({ id: onlineClass.id })
      : await db
          .insert(onlineClass)
          .values({ studentId: c.studentId, courseId: c.courseId, classSessionId: c.classSessionId, date: c.date, startTime: c.startTime, endTime: c.endTime, linkEnc: encrypt(c.link, loadKey()), status: "starting" })
          .onConflictDoNothing()
          .returning({ id: onlineClass.id });
    if (!taken) continue;
    const [u] = await db.select({ name: user.name }).from(user).where(eq(user.id, c.studentId));
    return { id: taken.id, link: c.link, joinAs: `${u!.name} (recorder)`, courseCode: c.courseCode, kind: c.kind, date: c.date, startTime: c.startTime, endTime: c.endTime };
  }
  return null;
}

/**
 * The recorder's report on a class it has; false once that class is done or failed, or was never given out. done comes
 * with its Drive file, checked to be one the app put in the Course's folder; the class then shows it as "Recording",
 * and the Activity Log as "Recorded …". An {error} when Drive can't confirm the file.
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
      .set({ status, failureReason: reason ?? error ?? null, ...(driveFileId && { driveFileId, driveLink, durationSeconds }) })
      .where(and(eq(onlineClass.id, id), inArray(onlineClass.status, BUSY)))
      .returning();
    if (!r) return false;
    if (status === "done") {
      const [c] = await tx.select({ code: course.code }).from(course).where(eq(course.id, r.courseId));
      const [s] = r.classSessionId ? await tx.select({ kind: classSession.kind }).from(classSession).where(eq(classSession.id, r.classSessionId)) : [];
      const payload = { onlineClassId: r.id, courseId: r.courseId, courseCode: c!.code, kind: s?.kind ?? null, date: r.date, startTime: hhmm(r.startTime), driveLink, durationSeconds: durationSeconds ?? null };
      await tx.insert(activityEvent).values({ studentId: r.studentId, kind: "recording_done", payload });
    }
    return true;
  });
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
