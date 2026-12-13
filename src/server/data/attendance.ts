// Attendance marks (M2, #50; design M2 Attendance). The Student's own: no version or history, a later tap replaces the
// mark (like Assignment status). Every query filters on studentId.
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { attendance, classSession, course, semester, sessionChange, sessionGroup } from "@/server/db/schema";
import { attendanceSummary } from "@/server/domain/attendance";
import { canMark } from "@/server/domain/occurrences";
import { invalid, notFound } from "@/server/http/errors";
import { attendanceKey, attendanceKeyString } from "@/lib/occurrence-key";
import type { Attendance, AttendanceKey, AttendancePut, AttendanceSummary } from "@/shared/schemas/attendance";
import { getOccurrences } from "./timetable";

const NOT_A_CLASS_DAY = "That isn't a day this class meets in its Semester";

/**
 * The class a mark names, as the timetable shows it, checked in the design's order: not the Student's or archived (404),
 * a cancel or reschedule named as an extra, not one of the class's days, cancelled, not started yet.
 */
async function markable(studentId: string, key: AttendanceKey, now: Date) {
  const where = "classSessionId" in key
    ? and(eq(classSession.studentId, studentId), eq(classSession.id, key.classSessionId), isNull(classSession.deletedAt))
    : and(eq(sessionChange.studentId, studentId), eq(sessionChange.id, key.sessionChangeId));
  const [c] = "classSessionId" in key
    ? await db.select({ start: semester.startDate, end: semester.endDate, kind: classSession.kind, courseArchived: course.archivedAt, semesterArchived: semester.archivedAt }).from(classSession).innerJoin(course, eq(course.id, classSession.courseId)).innerJoin(semester, eq(semester.id, course.semesterId)).where(where)
    : await db.select({ start: semester.startDate, end: semester.endDate, kind: sessionChange.kind, courseArchived: course.archivedAt, semesterArchived: semester.archivedAt }).from(sessionChange).innerJoin(course, eq(course.id, sessionChange.courseId)).innerJoin(semester, eq(semester.id, course.semesterId)).where(where);
  if (!c || c.courseArchived || c.semesterArchived) throw notFound("Class");
  if ("sessionChangeId" in key && c.kind !== "extra") throw invalid("sessionChangeId", "Mark the weekly class instead");
  // The class as every screen shows it (don't trust the browser): its Semester's Occurrences, matched by key. A moved
  // class can be on another day than its key's, so the whole Semester is read, not just that day.
  const want = attendanceKeyString(key);
  const o = (await getOccurrences(studentId, c.start, c.end)).find((x) => attendanceKeyString(attendanceKey(x)) === want);
  if (!o) throw invalid("date", NOT_A_CLASS_DAY);
  if (o.status === "cancelled") throw invalid("date", "A cancelled class can't be marked");
  if (!canMark(o, now)) throw invalid("date", "This class hasn't started yet");
}

export async function putAttendance(studentId: string, input: AttendancePut, now = new Date()): Promise<Attendance> {
  const { status, ...key } = input;
  await markable(studentId, key, now);
  const values = "classSessionId" in key
    ? { studentId, classSessionId: key.classSessionId, occurrenceDate: key.date, sessionChangeId: null, status }
    : { studentId, classSessionId: null, occurrenceDate: null, sessionChangeId: key.sessionChangeId, status };
  // The upsert targets the partial unique index of that key.
  const target = "classSessionId" in key
    ? { target: [attendance.classSessionId, attendance.occurrenceDate], targetWhere: sql`${attendance.classSessionId} is not null` }
    : { target: [attendance.sessionChangeId], targetWhere: sql`${attendance.sessionChangeId} is not null` };
  const [row] = await db.insert(attendance).values(values).onConflictDoUpdate({ ...target, set: { status, updatedAt: new Date() } }).returning();
  return { status: row!.status, classSessionId: row!.classSessionId, date: row!.occurrenceDate, sessionChangeId: row!.sessionChangeId };
}

/** Clears a mark; fine with no mark (204 either way). */
export async function clearAttendance(studentId: string, key: AttendanceKey) {
  const where = "classSessionId" in key
    ? and(eq(attendance.studentId, studentId), eq(attendance.classSessionId, key.classSessionId), eq(attendance.occurrenceDate, key.date))
    : and(eq(attendance.studentId, studentId), eq(attendance.sessionChangeId, key.sessionChangeId));
  await db.delete(attendance).where(where);
  return null;
}


/** One active Course's attendance numbers (#51), from every Occurrence of its Semester; null for an archived one. */
export async function courseAttendance(studentId: string, courseId: string, now = new Date()) {
  const [c] = await db
    .select({ min: course.attendanceMinPercent, pick: course.sessionGroupId, start: semester.startDate, end: semester.endDate, courseArchived: course.archivedAt, semesterArchived: semester.archivedAt })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(course.studentId, studentId), eq(course.id, courseId)));
  if (!c) throw notFound("Course");
  if (c.courseArchived || c.semesterArchived) return null;
  const occurrences = (await getOccurrences(studentId, c.start, c.end)).filter((o) => o.courseId === courseId);
  // With groups but no pick, every group's classes count, so N is too high: the line says so (design M2, groups meet).
  const [g] = c.pick ? [] : await db.select({ id: sessionGroup.id }).from(sessionGroup).where(and(eq(sessionGroup.studentId, studentId), eq(sessionGroup.courseId, courseId))).limit(1);
  return { minPercent: c.min, needsGroupPick: !!g, ...attendanceSummary(occurrences, c.min, now) };
}

/**
 * The Attendance page (#52): a summary per active Course of the current Semester, and its started, not-cancelled
 * classes, newest first; "unmarked" keeps only those with no mark. One getOccurrences call over the whole Semester.
 */
export async function attendanceOverview(studentId: string, q: { courseId?: string; show: "unmarked" | "all" }, now = new Date()) {
  const sem = await currentSemesterCourses(studentId);
  if (!sem) return { courses: [] as AttendanceSummary[], occurrences: [] };
  const all = (await getOccurrences(studentId, sem.start, sem.end)).filter((o) => sem.ids.includes(o.courseId));
  const courses = summaries(sem, all, now);
  const occurrences = all
    .filter((o) => canMark(o, now) && (!q.courseId || o.courseId === q.courseId) && (q.show === "all" || !o.attendance))
    .sort((x, y) => y.date.localeCompare(x.date) || y.startTime.localeCompare(x.startTime));
  return { courses, occurrences };
}

/** The current Semester's dates and active Courses (with which have Session Groups), or null without one. */
export async function currentSemesterCourses(studentId: string) {
  const [sem] = await db.select().from(semester).where(and(eq(semester.studentId, studentId), eq(semester.isCurrent, true), isNull(semester.archivedAt)));
  if (!sem) return null;
  const cs = await db.select().from(course).where(and(eq(course.studentId, studentId), eq(course.semesterId, sem.id), isNull(course.archivedAt))).orderBy(asc(course.code));
  const ids = cs.map((c) => c.id);
  const grouped = new Set(ids.length ? (await db.select({ courseId: sessionGroup.courseId }).from(sessionGroup).where(and(eq(sessionGroup.studentId, studentId), inArray(sessionGroup.courseId, ids)))).map((g) => g.courseId) : []);
  return { start: sem.startDate, end: sem.endDate, courses: cs, ids, grouped };
}

/** Each Course's numbers from its Occurrences in the Semester. */
export function summaries(sem: NonNullable<Awaited<ReturnType<typeof currentSemesterCourses>>>, all: Awaited<ReturnType<typeof getOccurrences>>, now: Date) {
  const { courses: cs, grouped } = sem;
  return cs.map((c): AttendanceSummary => ({
    courseId: c.id, courseCode: c.code, colour: c.colour, minPercent: c.attendanceMinPercent,
    ...attendanceSummary(all.filter((o) => o.courseId === c.id), c.attendanceMinPercent, now),
    needsGroupPick: grouped.has(c.id) && !c.sessionGroupId,
  }));
}

/**
 * "Mark all shown as Present" (#54, decision A2): every unmarked, started, not-cancelled class of the current Semester's
 * active Courses (of one Course with courseId). Existing marks are never overwritten (on conflict do nothing).
 */
export async function markRestPresent(studentId: string, courseId: string | undefined, now = new Date()) {
  const { occurrences } = await attendanceOverview(studentId, { courseId, show: "unmarked" }, now);
  if (!occurrences.length) return { marked: 0 };
  const rows = occurrences.map((o) => {
    const k = attendanceKey(o);
    return "classSessionId" in k
      ? { studentId, classSessionId: k.classSessionId, occurrenceDate: k.date, sessionChangeId: null, status: "present" as const }
      : { studentId, classSessionId: null, occurrenceDate: null, sessionChangeId: k.sessionChangeId, status: "present" as const };
  });
  const inserted = await db.insert(attendance).values(rows).onConflictDoNothing().returning({ id: attendance.id });
  return { marked: inserted.length };
}
