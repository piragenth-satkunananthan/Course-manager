// Search (#56; design M2 Search): Courses, Assignments, Exams and Notes across every Semester. Four plain queries, one
// after another, because the pool has only 5 connections. Every query filters on studentId.
import { and, asc, desc, eq, exists, ilike, isNull, or, type SQL, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { assignment, course, courseNickname, exam, note, semester } from "@/server/db/schema";
import { likePattern, resultHref, searchWords, snippet } from "@/server/domain/search";
import type { SearchResults } from "@/shared/schemas/search";

const LIMIT = 20;
const all = (conds: SQL[]) => and(...conds)!;
const ctx = {
  courseId: course.id,
  courseCode: course.code,
  colour: course.colour,
  semesterName: sql<string | null>`case when ${semester.isCurrent} then null else ${semester.name} end`,
  archived: sql<boolean>`(${course.archivedAt} is not null or ${semester.archivedAt} is not null)`,
};

export async function search(studentId: string, q: string): Promise<SearchResults> {
  const words = searchWords(q);
  const pats = words.map(likePattern);
  const titleMatch = (col: typeof assignment.title | typeof exam.title | typeof note.title) => all(pats.map((p) => ilike(col, p)));

  const courses = await db
    .select({ id: course.id, code: course.code, name: course.name, colour: course.colour, archived: ctx.archived, semesterName: ctx.semesterName })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(
      and(
        eq(course.studentId, studentId),
        ...pats.map((p) =>
          or(ilike(course.code, p), ilike(course.name, p), exists(db.select({ x: sql`1` }).from(courseNickname).where(and(eq(courseNickname.courseId, course.id), ilike(courseNickname.nickname, p))))),
        ),
      ),
    )
    .orderBy(asc(course.code))
    .limit(LIMIT);

  // Assignments and Exams match on the title only, so every result is a full title match: newest first.
  const assignments = await db
    .select({ id: assignment.id, title: assignment.title, dueDate: assignment.dueDate, status: assignment.status, ...ctx })
    .from(assignment)
    .innerJoin(course, eq(course.id, assignment.courseId))
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(assignment.studentId, studentId), isNull(assignment.deletedAt), titleMatch(assignment.title)))
    .orderBy(desc(assignment.createdAt), desc(assignment.id))
    .limit(LIMIT);

  const exams = await db
    .select({ id: exam.id, title: exam.title, date: exam.date, ...ctx })
    .from(exam)
    .innerJoin(course, eq(course.id, exam.courseId))
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(exam.studentId, studentId), isNull(exam.deletedAt), titleMatch(exam.title)))
    .orderBy(desc(exam.createdAt), desc(exam.id))
    .limit(LIMIT);

  const notes = await db
    .select({ id: note.id, title: note.title, bodyText: note.bodyText, updatedAt: note.updatedAt, ...ctx })
    .from(note)
    .innerJoin(course, eq(course.id, note.courseId))
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(note.studentId, studentId), ...pats.map((p) => or(ilike(note.title, p), ilike(note.bodyText, p)))))
    .orderBy(desc(sql`(${titleMatch(note.title)})`), desc(note.updatedAt), desc(note.id))
    .limit(LIMIT);

  return {
    courses,
    assignments: assignments.map(({ archived, ...a }) => ({ ...a, href: resultHref({ type: "assignment", id: a.id, courseId: a.courseId, archived, status: a.status }) })),
    exams: exams.map(({ archived, ...e }) => ({ ...e, href: resultHref({ type: "exam", id: e.id, courseId: e.courseId, archived }) })),
    notes: notes.map(({ bodyText, updatedAt, ...n }) => ({ id: n.id, courseId: n.courseId, courseCode: n.courseCode, colour: n.colour, title: n.title, semesterName: n.semesterName, snippet: snippet(bodyText, words), updatedAt: updatedAt.toISOString() })),
  };
}
