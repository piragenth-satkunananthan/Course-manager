// The AI context from Postgres (design §9), every query scoped to the Student. Shared by the worker's batches and
// Unknown Course resolution (#14).
import { and, desc, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import { decrypt } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import { assignment, course, courseNickname, exam, inboxMessage, semester, sessionGroup, suppression } from "@/server/db/schema";
import { expandOccurrences } from "@/server/domain/occurrences";
import { addDays, localToInstant, todayIn } from "@/server/domain/time";
import type { ContextAdapter } from "@/server/ai/context";
import { loadTimetable } from "./timetable";

/** The context from Postgres (design §9). The current Semester and its Courses that aren't archived. */
export function pgAdapter(db: Tx, studentId: string, groupId: string, batchIds: string[], key: Buffer, now: Date): ContextAdapter {
  const currentSemester = async () =>
    (await db.select().from(semester).where(and(eq(semester.studentId, studentId), eq(semester.isCurrent, true), isNull(semester.archivedAt))))[0];
  // The current Semester's Courses that aren't archived, with each one's Session Group pick (#47) for the timetable loader.
  const courseRows = async () => {
    const s = await currentSemester();
    return s ? db.select({ id: course.id, groupId: course.sessionGroupId }).from(course).where(and(eq(course.studentId, studentId), eq(course.semesterId, s.id), isNull(course.archivedAt))) : [];
  };
  const courseIds = async () => (await courseRows()).map((c) => c.id);
  const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
  return {
    async getSemester() {
      const s = await currentSemester();
      return s ? { id: s.id, startDate: s.startDate, endDate: s.endDate } : null;
    },
    async getCourses() {
      const ids = await courseIds();
      if (!ids.length) return [];
      // One after another: `db` is a transaction (see buildContext).
      const cs = await db.select().from(course).where(and(eq(course.studentId, studentId), inArray(course.id, ids)));
      const nicks = await db.select().from(courseNickname).where(and(eq(courseNickname.studentId, studentId), inArray(courseNickname.courseId, ids)));
      const groups = await db.select().from(sessionGroup).where(and(eq(sessionGroup.studentId, studentId), inArray(sessionGroup.courseId, ids))).orderBy(sessionGroup.name); // stable prompt input
      return cs.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        nicknames: nicks.filter((n) => n.courseId === c.id).map((n) => n.nickname),
        ...(c.practicalOfCourseId && ids.includes(c.practicalOfCourseId) ? { practicalOf: c.practicalOfCourseId } : {}),
        // #49: group names only; the Student's own when picked.
        ...(groups.some((g) => g.courseId === c.id) ? { sessionGroups: groups.filter((g) => g.courseId === c.id).map((g) => g.name) } : {}),
        ...(c.sessionGroupId ? { mySessionGroup: groups.find((g) => g.id === c.sessionGroupId)?.name } : {}),
      }));
    },
    async getOccurrences() {
      const s = await currentSemester();
      const ids = await courseRows();
      if (!s || !ids.length) return [];
      // The same loader as every screen, so Break Weeks and Holidays hide classes here too (#44).
      const { sessions, changes } = await loadTimetable(db, studentId, ids.map((c) => ({ ...c, semesterId: s.id, start: s.startDate, end: s.endDate })));
      const today = todayIn(now);
      const occ = expandOccurrences(sessions, changes, { from: today, to: addDays(today, 21) });
      // #49: each class's Session Group name (only the Student's group's classes are here, through the loader).
      const groupIds = [...new Set(sessions.flatMap((x) => (x.sessionGroupId ? [x.sessionGroupId] : [])))];
      const names = new Map(groupIds.length ? (await db.select({ id: sessionGroup.id, name: sessionGroup.name }).from(sessionGroup).where(and(eq(sessionGroup.studentId, studentId), inArray(sessionGroup.id, groupIds)))).map((g) => [g.id, g.name]) : []);
      const groupOf = new Map(sessions.map((x) => [x.id, x.sessionGroupId]));
      return occ.map((o) => ({
        classSessionId: o.classSessionId, courseId: o.courseId, kind: o.kind, date: o.date, start: o.startTime, end: o.endTime, location: o.location,
        status: o.status, originalDate: o.originalDate, sessionChangeId: o.sessionChangeId,
        sessionGroup: (o.classSessionId && names.get(groupOf.get(o.classSessionId) ?? "")) ?? null,
      }));
    },
    async getOpenAndRecentAssessments() {
      const ids = await courseIds();
      if (!ids.length) return { assignments: [], exams: [] };
      const recent = addDays(todayIn(now), -30);
      // One after another: `db` is a transaction (see buildContext).
      const as = await db
        .select()
        .from(assignment)
        .where(and(eq(assignment.studentId, studentId), inArray(assignment.courseId, ids), isNull(assignment.deletedAt), or(ne(assignment.status, "submitted"), gte(assignment.submittedAt, localToInstant(recent, "00:00")))));
      const es = await db.select().from(exam).where(and(eq(exam.studentId, studentId), inArray(exam.courseId, ids), isNull(exam.deletedAt), or(isNull(exam.date), gte(exam.date, todayIn(now)))));
      return {
        assignments: as.map((a) => ({ id: a.id, courseId: a.courseId, title: a.title, dueDate: a.dueDate, dueTime: hhmm(a.dueTime), status: a.status })),
        exams: es.map((e) => ({ id: e.id, courseId: e.courseId, title: e.title, kindLabel: e.kindLabel, date: e.date, startTime: hhmm(e.startTime) })),
      };
    },
    async getSuppressions() {
      const ids = await courseIds();
      if (!ids.length) return [];
      const rows = await db.select().from(suppression).where(and(eq(suppression.studentId, studentId), inArray(suppression.courseId, ids)));
      return rows.map((r) => ({ courseId: r.courseId, entityType: r.entityType as "assignment" | "exam", title: r.titleKey, dueDate: r.dueDate }));
    },
    async getRecentMessages() {
      const rows = await db
        .select()
        .from(inboxMessage)
        // Deleted messages are left out: their changes were withdrawn, and a repost must read as new.
        .where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.waGroupId, groupId), eq(inboxMessage.status, "done"), inArray(inboxMessage.kind, ["text", "edit"]), isNull(inboxMessage.revokedAt), gte(inboxMessage.sentAt, new Date(+now - 7 * 86_400_000))))
        .orderBy(desc(inboxMessage.sentAt))
        .limit(60);
      return rows
        .filter((r) => !batchIds.includes(r.id) && r.textEnc)
        .reverse()
        .map((r) => ({ id: r.id, sender: r.senderName, sentAt: r.sentAt.toISOString(), text: decrypt(r.textEnc!, key), decision: r.decision }));
    },
  };
}
