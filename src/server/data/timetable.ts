// Class Sessions, Session Changes and the occurrences built from them (design files 40, 41, 45).
import { and, asc, between, eq, inArray, isNotNull, isNull, max, or, sql } from "drizzle-orm";
import { decrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { attendance, classSession, course, inboxMessage, onlineClass, semester, sessionChange, sessionGroup, waGroup } from "@/server/db/schema";
import { expandOccurrences, isOccurrenceDate, type SessionInput } from "@/server/domain/occurrences";
import { addDays } from "@/server/domain/time";
import { AppError, invalid, notFound } from "@/server/http/errors";
import type { ClassSession, ClassSessionCreate, ClassSessionUpdate, Occurrence, SessionChange, SessionChangeCreate, SessionChangeUpdate } from "@/shared/schemas/timetable";
import { attendanceKey, attendanceKeyString } from "@/lib/occurrence-key";
import { offDaysBySemester } from "./off-days";
import { assertGroupOf } from "./session-groups";
import { isUniqueViolation } from "./util";
import { snapshot, writeEntity } from "./write-entity";

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
const NOT_A_CLASS_DAY = "That isn't a day this class meets in its Semester";
const OUTSIDE_SEMESTER = "Choose a date inside the Semester";

// ---- Class Sessions ------------------------------------------------------------------------

const toSession = (r: typeof classSession.$inferSelect): ClassSession => ({
  id: r.id, courseId: r.courseId, kind: r.kind, weekday: r.weekday, startTime: hhmm(r.startTime)!, endTime: hhmm(r.endTime)!, location: r.location,
  repeatEveryWeeks: r.repeatEveryWeeks, startsWeek: r.startsWeek, sessionGroupId: r.sessionGroupId,
  effectiveFrom: r.effectiveFrom, effectiveUntil: r.effectiveUntil, version: r.version,
});

/** The Course with its Semester's dates, or 404. */
async function ownCourse(studentId: string, courseId: string) {
  const [c] = await db
    .select({ id: course.id, start: semester.startDate, end: semester.endDate })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(course.studentId, studentId), eq(course.id, courseId)));
  if (!c) throw notFound("Course");
  return c;
}

export async function listClassSessions(studentId: string, courseId: string) {
  const rows = await db
    .select()
    .from(classSession)
    .where(and(eq(classSession.studentId, studentId), eq(classSession.courseId, courseId), isNull(classSession.deletedAt)))
    .orderBy(asc(classSession.weekday), asc(classSession.startTime), sql`${classSession.effectiveFrom} nulls first`);
  return rows.map(toSession);
}

/** `effectiveFrom` (#145): its first date, when it doesn't count from the start of the Semester. */
export async function createClassSession(studentId: string, courseId: string, input: ClassSessionCreate, effectiveFrom: string | null = null) {
  const c = await ownCourse(studentId, courseId);
  if (effectiveFrom && (effectiveFrom < c.start || effectiveFrom > c.end)) throw invalid("effectiveFrom", OUTSIDE_SEMESTER);
  await assertGroupOf(studentId, courseId, input.sessionGroupId, "sessionGroupId");
  return db.transaction(async (tx) => {
    const { row } = await writeEntity(tx, { studentId, entityType: "class_session", op: "create", proposed: { courseId, ...input, ...(effectiveFrom && { effectiveFrom }) }, ...student() });
    return sessionDto(row);
  });
}

const sessionDto = async (r: object) => toSession(r as typeof classSession.$inferSelect);

export async function updateClassSession(studentId: string, id: string, { expectedVersion, ...input }: ClassSessionUpdate) {
  const [current] = await db.select().from(classSession).where(and(eq(classSession.studentId, studentId), eq(classSession.id, id), isNull(classSession.deletedAt)));
  if (!current) throw notFound("Class");
  const startTime = input.startTime ?? hhmm(current.startTime)!;
  const endTime = input.endTime ?? hhmm(current.endTime)!;
  if (endTime <= startTime) throw invalid("endTime", "The end time must be after the start time");
  await assertGroupOf(studentId, current.courseId, input.sessionGroupId, "sessionGroupId");
  return db.transaction(async (tx) => sessionDto((await writeEntity(tx, { studentId, entityType: "class_session", op: "update", entityId: id, proposed: input, expectedVersion, ...student(), toDto: sessionDto })).row));
}

/** Ends the weekly class after `until` (#145): nothing is deleted, so earlier weeks and their marks stay. */
export async function endClassSession(studentId: string, id: string, expectedVersion: number, until: string) {
  return db.transaction(async (tx) => sessionDto((await writeEntity(tx, { studentId, entityType: "class_session", op: "update", entityId: id, proposed: { effectiveUntil: until }, expectedVersion, ...student(), toDto: sessionDto })).row));
}

/** The last date of this weekly class that has an Attendance mark. */
export async function lastMarkOf(studentId: string, classSessionId: string) {
  const [r] = await db.select({ last: max(attendance.occurrenceDate) }).from(attendance).where(and(eq(attendance.studentId, studentId), eq(attendance.classSessionId, classSessionId)));
  return r?.last ?? null;
}

/** Deletes the weekly class (kept for history, hidden everywhere), and for good its Session Changes and Attendance marks, as the Student is told. */
export async function deleteClassSession(studentId: string, id: string, expectedVersion: number) {
  await db.transaction(async (tx) => {
    await writeEntity(tx, { studentId, entityType: "class_session", op: "delete", entityId: id, expectedVersion, ...student(), toDto: sessionDto });
    await tx.delete(sessionChange).where(and(eq(sessionChange.studentId, studentId), eq(sessionChange.classSessionId, id)));
    await tx.delete(attendance).where(and(eq(attendance.studentId, studentId), eq(attendance.classSessionId, id)));
  });
  return null;
}

// ---- Session Changes -----------------------------------------------------------------------

const toChange = (r: typeof sessionChange.$inferSelect): SessionChange => ({
  id: r.id, courseId: r.courseId, classSessionId: r.classSessionId, kind: r.kind, sessionKind: r.sessionKind, originalDate: r.originalDate,
  newDate: r.newDate, newStartTime: hhmm(r.newStartTime), newEndTime: hhmm(r.newEndTime), newLocation: r.newLocation, version: r.version,
});
const oneChange = async (dbOrTx: DbOrTx, studentId: string, id: string) =>
  toChange((await dbOrTx.select().from(sessionChange).where(and(eq(sessionChange.studentId, studentId), eq(sessionChange.id, id))))[0]!);

/** The active cancel or reschedule for one occurrence, if any. The AI applier (#16) uses it to update instead of duplicating (§9). */
export async function activeChangeFor(dbOrTx: DbOrTx, studentId: string, classSessionId: string, date: string) {
  const [row] = await dbOrTx
    .select()
    .from(sessionChange)
    .where(and(eq(sessionChange.studentId, studentId), eq(sessionChange.classSessionId, classSessionId), eq(sessionChange.originalDate, date), isNull(sessionChange.deletedAt)));
  return row;
}
const alreadyChanged = (row: typeof sessionChange.$inferSelect | undefined) =>
  row
    ? new AppError("CONFLICT", "This class already has a change. Edit that one instead.", { existingId: row.id, current: toChange(row) })
    : new AppError("CONFLICT", "This class just changed. Reload and try again.");

/**
 * The rules a Session Change must meet after any write, by anyone: Student edits here, and the AI applier (#16)
 * after its writeEntity calls. Throwing inside the transaction rolls the write back.
 */
export async function checkSessionChange(tx: DbOrTx, studentId: string, row: Record<string, unknown>) {
  const after = snapshot("session_change", row) as Record<string, string | null>;
  if (!after.classSessionId !== (after.kind === "extra")) throw invalid("kind", "An extra session can't become a change to a weekly class, or the other way round");
  if (after.kind === "cancel") return;
  if (!after.newDate || !after.newStartTime || !after.newEndTime) throw invalid("newDate", "Give the new date, start and end time");
  if (after.newEndTime <= after.newStartTime) throw invalid("newEnd", "The end time must be after the start time");
  const [sem] = await tx
    .select({ start: semester.startDate, end: semester.endDate })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(course.studentId, studentId), eq(course.id, after.courseId!)));
  if (!sem || after.newDate < sem.start || after.newDate > sem.end) throw invalid("newDate", OUTSIDE_SEMESTER);
}

const student = () => ({ actor: "student" as const, setAt: new Date().toISOString() });

/** The weekly class, if `date` is one of its Occurrences (rules 1-6: Semester, its own dates, weekday, not an off-day, one of its Teaching Weeks); otherwise 400. */
export async function assertOccurrence(dbOrTx: DbOrTx, studentId: string, classSessionId: string, date: string) {
  const [s] = await dbOrTx
    .select({
      courseId: classSession.courseId, weekday: classSession.weekday, repeatEveryWeeks: classSession.repeatEveryWeeks, startsWeek: classSession.startsWeek,
      effectiveFrom: classSession.effectiveFrom, effectiveUntil: classSession.effectiveUntil,
      semesterId: semester.id, start: semester.startDate, end: semester.endDate,
    })
    .from(classSession)
    .innerJoin(course, eq(course.id, classSession.courseId))
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(classSession.studentId, studentId), eq(classSession.id, classSessionId), isNull(classSession.deletedAt)));
  if (!s) throw notFound("Class");
  const offDays = (await offDaysBySemester(dbOrTx, studentId, [s.semesterId]))(s.semesterId);
  if (!isOccurrenceDate({ ...s, semesterStart: s.start, semesterEnd: s.end, offDays }, date)) throw invalid("date", NOT_A_CLASS_DAY);
  return s;
}

export async function createSessionChange(studentId: string, input: SessionChangeCreate) {
  let proposed: Record<string, unknown>;
  if (input.kind === "extra") {
    const c = await ownCourse(studentId, input.courseId);
    if (input.date < c.start || input.date > c.end) throw invalid("date", OUTSIDE_SEMESTER);
    proposed = { courseId: c.id, kind: "extra", sessionKind: input.sessionKind, newDate: input.date, newStartTime: input.start, newEndTime: input.end, newLocation: input.location };
  } else {
    const s = await assertOccurrence(db, studentId, input.classSessionId, input.date);
    if (input.kind === "reschedule" && (input.newDate < s.start || input.newDate > s.end)) throw invalid("newDate", OUTSIDE_SEMESTER);
    proposed = { courseId: s.courseId, classSessionId: input.classSessionId, kind: input.kind, originalDate: input.date };
    if (input.kind === "reschedule") Object.assign(proposed, { newDate: input.newDate, newStartTime: input.newStart, newEndTime: input.newEnd, newLocation: input.newLocation });
  }

  try {
    return await db.transaction(async (tx) => {
      if (input.kind !== "extra") {
        const existing = await activeChangeFor(tx, studentId, input.classSessionId, input.date);
        if (existing) throw alreadyChanged(existing);
      }
      const { row } = await writeEntity(tx, { studentId, entityType: "session_change", op: "create", proposed, ...student() });
      return oneChange(tx, studentId, row.id);
    });
  } catch (e) {
    // Two creates at once: the partial unique index stops the second; answer it like the check above.
    if (input.kind !== "extra" && isUniqueViolation(e, "session_change_one_active")) throw alreadyChanged(await activeChangeFor(db, studentId, input.classSessionId, input.date));
    throw e;
  }
}

export async function updateSessionChange(studentId: string, id: string, { expectedVersion, kind, newDate, newStart, newEnd, newLocation }: SessionChangeUpdate) {
  return db.transaction(async (tx) => {
    const proposed = { kind, newDate, newStartTime: newStart, newEndTime: newEnd, newLocation };
    const { row } = await writeEntity(tx, { studentId, entityType: "session_change", op: "update", entityId: id, proposed, expectedVersion, ...student(), toDto: async (r) => oneChange(tx, studentId, r.id) });
    await checkSessionChange(tx, studentId, row); // on the result, since a PATCH sends only some fields
    if (kind === "cancel" && row.classSessionId && row.originalDate) await assertOccurrence(tx, studentId, row.classSessionId as string, row.originalDate as string);
    return oneChange(tx, studentId, row.id);
  });
}

export async function deleteSessionChange(studentId: string, id: string, expectedVersion: number) {
  await db.transaction((tx) =>
    writeEntity(tx, { studentId, entityType: "session_change", op: "delete", entityId: id, expectedVersion, ...student(), toDto: async (r) => oneChange(tx, studentId, r.id) }),
  );
  return null;
}

// ---- Reading -------------------------------------------------------------------------------

/** A weekly class as the loader returns it: what expandOccurrences needs, plus its Session Group (#48). */
type LoadedSession = SessionInput & { sessionGroupId: string | null };

/**
 * The one loader of what expandOccurrences needs (design M2, Timetable accuracy): every screen (getOccurrences) and
 * the AI's context (pgAdapter) read through it, so off-days apply everywhere. Never expand raw table rows instead.
 */
export async function loadTimetable(dbOrTx: DbOrTx, studentId: string, courses: { id: string; semesterId: string; start: string; end: string; groupId: string | null }[]) {
  if (!courses.length) return { sessions: [] as LoadedSession[], changes: [] as SessionChange[] };
  const info = new Map(courses.map((c) => [c.id, c]));
  const ids = [...info.keys()];
  // One after another: a transaction's single connection takes one query at a time.
  const sessions = await dbOrTx.select().from(classSession).where(and(eq(classSession.studentId, studentId), isNull(classSession.deletedAt), inArray(classSession.courseId, ids)));
  const changes = await dbOrTx.select().from(sessionChange).where(and(eq(sessionChange.studentId, studentId), isNull(sessionChange.deletedAt), inArray(sessionChange.courseId, ids)));
  const offDays = await offDaysBySemester(dbOrTx, studentId, [...new Set(courses.map((c) => c.semesterId))]);
  // Rule 7 (#47): a class for a Session Group shows only when its Course has no pick, or the pick is that group.
  const mineOnly = sessions.filter((r) => !r.sessionGroupId || !info.get(r.courseId)!.groupId || r.sessionGroupId === info.get(r.courseId)!.groupId);
  return {
    sessions: mineOnly.map((r): LoadedSession => {
      const c = info.get(r.courseId)!;
      return { ...toSession(r), semesterStart: c.start, semesterEnd: c.end, offDays: offDays(c.semesterId) };
    }),
    changes: changes.map(toChange),
  };
}

/** Occurrences in [from, to] for Courses and Semesters that aren't archived. */
export async function getOccurrences(studentId: string, from: string, to: string): Promise<Occurrence[]> {
  const active = and(eq(course.studentId, studentId), isNull(course.archivedAt), isNull(semester.archivedAt));
  const courses = await db
    .select({ id: course.id, code: course.code, colour: course.colour, groupId: course.sessionGroupId, semesterId: semester.id, start: semester.startDate, end: semester.endDate })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(active);
  const info = new Map(courses.map((c) => [c.id, c]));
  const { sessions, changes } = await loadTimetable(db, studentId, courses);
  // #48: each tied class's group name (after the loader, to stay inside the pool).
  const groupIds = [...new Set(sessions.flatMap((s) => (s.sessionGroupId ? [s.sessionGroupId] : [])))];
  const names = new Map(
    groupIds.length ? (await db.select({ id: sessionGroup.id, name: sessionGroup.name }).from(sessionGroup).where(and(eq(sessionGroup.studentId, studentId), inArray(sessionGroup.id, groupIds)))).map((g) => [g.id, g.name]) : [],
  );
  const groupOf = new Map(sessions.map((s) => [s.id, s.sessionGroupId]));
  // #50: the Student's marks, read here only (never in loadTimetable, so the AI's context has no attendance).
  // Only the marks of the classes and extras loaded here, so the read stays small as Semesters pass.
  const sessionIds = sessions.map((s) => s.id);
  const extraIds = changes.filter((c) => c.kind === "extra").map((c) => c.id);
  const keyed = [...(sessionIds.length ? [inArray(attendance.classSessionId, sessionIds)] : []), ...(extraIds.length ? [inArray(attendance.sessionChangeId, extraIds)] : [])];
  const marks = new Map(
    (keyed.length ? await db.select().from(attendance).where(and(eq(attendance.studentId, studentId), or(...keyed))) : []).map((r) => [
      attendanceKeyString(r.classSessionId ? { classSessionId: r.classSessionId, date: r.occurrenceDate! } : { sessionChangeId: r.sessionChangeId! }), r.status,
    ]),
  );
  const linkOf = await onlineLinks(studentId, sessionIds, from, to);
  return expandOccurrences(sessions, changes, { from, to }).map((o) => ({
    ...o, courseCode: info.get(o.courseId)!.code, colour: info.get(o.courseId)!.colour,
    sessionGroupName: (o.classSessionId && names.get(groupOf.get(o.classSessionId) ?? "")) ?? null,
    attendance: marks.get(attendanceKeyString(attendanceKey(o))) ?? null,
    ...linkOf(o),
  }));
}

/** #127: each class's Zoom link: its own (a "cancelled" row: none this time), else its weekly class's; #128: and the message it came from. */
async function onlineLinks(studentId: string, sessionIds: string[], from: string, to: string) {
  const own = await db
    .select({ courseId: onlineClass.courseId, date: onlineClass.date, startTime: onlineClass.startTime, linkEnc: onlineClass.linkEnc, status: onlineClass.status, messageId: onlineClass.sourceMessageId, driveLink: onlineClass.driveLink, failureReason: onlineClass.failureReason })
    .from(onlineClass)
    .where(and(eq(onlineClass.studentId, studentId), between(onlineClass.date, from, to)));
  const weekly = sessionIds.length
    ? await db.select({ id: classSession.id, linkEnc: classSession.onlineLinkEnc, messageId: classSession.onlineLinkMessageId }).from(classSession).where(and(eq(classSession.studentId, studentId), inArray(classSession.id, sessionIds), isNotNull(classSession.onlineLinkEnc)))
    : [];
  const key = own.length || weekly.length ? loadKey() : null;
  const ids = [...new Set([...own, ...weekly].flatMap((r) => (r.messageId ? [r.messageId] : [])))];
  const messages = ids.length
    ? await db
        .select({ id: inboxMessage.id, senderName: inboxMessage.senderName, sentAt: inboxMessage.sentAt, textEnc: inboxMessage.textEnc, groupSubject: waGroup.subject })
        .from(inboxMessage)
        .innerJoin(waGroup, eq(waGroup.id, inboxMessage.waGroupId))
        .where(and(eq(inboxMessage.studentId, studentId), inArray(inboxMessage.id, ids)))
    : [];
  // Text is erased when its Semester is archived (D1), like the Activity Log's.
  const fromOf = new Map(messages.map((m) => [m.id, { senderName: m.senderName, sentAt: m.sentAt.toISOString(), text: m.textEnc ? decrypt(m.textEnc, key!) : null, groupSubject: m.groupSubject }]));
  const sourceOf = (id: string | null) => (id && fromOf.get(id)) || null;
  const byClass = new Map(own.map((r) => [`${r.courseId}|${r.date}|${hhmm(r.startTime)}`, r]));
  const byWeekly = new Map(weekly.map((r) => [r.id, { link: decrypt(r.linkEnc!, key!), from: sourceOf(r.messageId) }]));
  return (o: { courseId: string; date: string; startTime: string; classSessionId: string | null }) => {
    const k = `${o.courseId}|${o.date}|${o.startTime}`;
    const r = byClass.get(k);
    if (r) {
      const off = r.status === "cancelled";
      return { onlineLink: off ? null : decrypt(r.linkEnc, key!), onlineLinkEvery: false, onlineLinkFrom: off ? null : sourceOf(r.messageId), recordingLink: r.driveLink, recordingError: r.failureReason };
    }
    const w = o.classSessionId ? byWeekly.get(o.classSessionId) : undefined;
    return { onlineLink: w?.link ?? null, onlineLinkEvery: !!w, onlineLinkFrom: w?.from ?? null, recordingLink: null, recordingError: null };
  };
}

export const getWeek = (studentId: string, weekStart: string) => getOccurrences(studentId, weekStart, addDays(weekStart, 6));
