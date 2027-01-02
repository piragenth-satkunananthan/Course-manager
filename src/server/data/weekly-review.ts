// The weekly review's data (#269), from the same functions as the Timetable, Deadlines and Attendance pages, and the copy
// the Dashboard shows.
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { SESSION_KIND_LABEL } from "@/lib/format";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { autoChange, inboxMessage, semester, weeklyReview } from "@/server/db/schema";
import { canMark } from "@/server/domain/occurrences";
import { addDays, instantToLocal, todayIn } from "@/server/domain/time";
import type { Review, WeekData } from "@/server/domain/weekly-review";
import { listAssignments, listExams } from "./assessments";
import { currentSemesterCourses, summaries } from "./attendance";
import { offDaysIn } from "./off-days";
import { getSettings } from "./settings";
import { getOccurrences } from "./timetable";

/** Null without a current Semester, or when neither week is inside it. */
export async function loadWeek(studentId: string, now: Date): Promise<{ semesterId: string; week: WeekData } | null> {
  const sem = await currentSemesterCourses(studentId);
  const today = todayIn(now);
  const [from, to] = [addDays(today, -6), addDays(today, 7)];
  if (!sem || sem.end < from || sem.start > to) return null;
  const [row] = await db.select({ id: semester.id }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.isCurrent, true)));
  const mine = new Set(sem.ids);
  const assignments = (await listAssignments(studentId, {})).filter((a) => mine.has(a.courseId));
  const exams = (await listExams(studentId, {})).filter((e) => mine.has(e.courseId) && e.date && (e.dueAt ? Date.parse(e.dueAt) > +now : e.date >= today) && e.date <= to);
  const all = (await getOccurrences(studentId, sem.start, sem.end)).filter((o) => mine.has(o.courseId));
  const held = all.filter((o) => o.date >= from && o.date <= today && canMark(o, now));
  const off = Object.entries(await offDaysIn(studentId, addDays(today, 1), to)).sort(([a], [b]) => a.localeCompare(b));
  const changes = await db.select({ summary: autoChange.summary }).from(autoChange).where(and(eq(autoChange.studentId, studentId), isNull(autoChange.undoneAt), gt(autoChange.createdAt, new Date(+now - 7 * 86_400_000)))).orderBy(autoChange.createdAt);
  const open = assignments.filter((a) => a.status !== "submitted");
  const week: WeekData = {
    today,
    submitted: assignments.flatMap((a) => (a.submittedAt && Date.parse(a.submittedAt) > +now - 7 * 86_400_000 ? [{ course: a.courseCode, title: a.title, date: instantToLocal(new Date(a.submittedAt)).date }] : [])),
    late: open.filter((a) => Date.parse(a.dueAt) < +now).map((a) => ({ course: a.courseCode, title: a.title, date: a.dueDate })),
    missed: held.filter((o) => o.attendance === "absent").map((o) => ({ course: o.courseCode, kind: SESSION_KIND_LABEL[o.kind], date: o.date })),
    unmarked: held.filter((o) => !o.attendance).length,
    whatsapp: changes.map((c) => c.summary),
    due: [
      ...open.filter((a) => Date.parse(a.dueAt) >= +now && a.dueDate <= to).map((a) => ({ course: a.courseCode, title: a.title, type: "Assignment" as const, date: a.dueDate, time: a.dueTime })),
      ...exams.map((e) => ({ course: e.courseCode, title: e.title, type: "Exam" as const, date: e.date!, time: e.startTime })),
    ].sort((a, b) => `${a.date}${a.time ?? "~"}`.localeCompare(`${b.date}${b.time ?? "~"}`)),
    classes: all.flatMap((o) => {
      const change = ({ cancelled: "cancelled", rescheduled: "moved", extra: "extra" } as Record<string, WeekData["classes"][number]["change"]>)[o.status];
      return change && o.date > today && o.date <= to ? [{ course: o.courseCode, kind: SESSION_KIND_LABEL[o.kind], change, date: o.date, time: o.startTime, from: change === "moved" ? o.originalDate : null }] : [];
    }),
    // A Break Week is one line, on its first day here.
    daysOff: off.filter(([, o], i) => o.kind === "holiday" || off.findIndex(([, x]) => x.kind === o.kind && x.name === o.name) === i).map(([date, o]) => ({ kind: o.kind === "holiday" ? ("Holiday" as const) : ("Break Week" as const), name: o.name, date })),
    attendance: summaries(sem, all, now).flatMap((c) => ((c.state === "amber" || c.state === "red") && c.ratePercent !== null ? [{ course: c.courseCode, rate: c.ratePercent, min: c.minPercent, canMiss: c.canMiss! }] : [])),
    possiblyMissed: await db.$count(inboxMessage, and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.possiblyMissed, true), isNull(inboxMessage.revokedAt))),
  };
  return { semesterId: row!.id, week };
}

const read = (enc: Buffer) => JSON.parse(decrypt(enc, loadKey())) as Review;

export async function storedReview(studentId: string, day: string): Promise<Review | null> {
  const [row] = await db.select({ enc: weeklyReview.bodyEnc }).from(weeklyReview).where(and(eq(weeklyReview.studentId, studentId), eq(weeklyReview.day, day)));
  return row ? read(row.enc) : null;
}

/**
 * Keeps the first one made for a day, so a retry sends the same words the Dashboard shows. Null when the Semester was
 * archived while the AI was writing: archiving erases reviews, so none may come after it.
 */
export async function storeReview(studentId: string, semesterId: string, day: string, review: Review): Promise<Review | null> {
  const open = await db.transaction(async (tx) => {
    const [s] = await tx.select({ archivedAt: semester.archivedAt }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, semesterId))).for("share");
    if (!s || s.archivedAt) return false;
    await tx.insert(weeklyReview).values({ studentId, semesterId, day, bodyEnc: encrypt(JSON.stringify(review), loadKey()) }).onConflictDoNothing();
    return true;
  });
  return open ? storedReview(studentId, day) : null;
}

/** The Dashboard's: the last one while the review is on, until the next is due. */
export async function latestReview(studentId: string, now = new Date()): Promise<(Review & { day: string }) | null> {
  if (!(await getSettings(studentId)).weeklyReview.on) return null;
  const [row] = await db.select({ enc: weeklyReview.bodyEnc, day: weeklyReview.day }).from(weeklyReview).where(and(eq(weeklyReview.studentId, studentId), gt(weeklyReview.day, addDays(todayIn(now), -8)))).orderBy(desc(weeklyReview.day)).limit(1);
  return row ? { day: row.day, ...read(row.enc) } : null;
}
