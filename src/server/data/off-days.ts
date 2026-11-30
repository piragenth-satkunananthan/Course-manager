// Break Weeks and Holidays of a Semester (M2, #44). The Student's own settings: the AI never writes them, so they need
// no version or history. Every query filters on studentId.
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { semester, semesterOffDay } from "@/server/db/schema";
import { mondayOf } from "@/server/domain/occurrences";
import { addDays } from "@/server/domain/time";
import { invalid, notFound } from "@/server/http/errors";
import type { OffDay, OffDayCreate } from "@/shared/schemas/semester";
import { isUniqueViolation } from "./util";

const toOffDay = (r: typeof semesterOffDay.$inferSelect): OffDay => ({
  id: r.id, semesterId: r.semesterId, kind: r.kind, date: r.date, endDate: r.kind === "break_week" ? addDays(r.date, 6) : r.date, name: r.name,
});

async function ownSemester(studentId: string, id: string) {
  const [s] = await db.select().from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, id)));
  if (!s) throw notFound("Semester");
  return s;
}

/** Every Break Week and Holiday the Student has, by date (Settings shows them per Semester). */
export async function listAllOffDays(studentId: string) {
  const rows = await db.select().from(semesterOffDay).where(eq(semesterOffDay.studentId, studentId)).orderBy(asc(semesterOffDay.date));
  return rows.map(toOffDay);
}

export async function listOffDays(studentId: string, semesterId: string) {
  await ownSemester(studentId, semesterId);
  const rows = await db
    .select()
    .from(semesterOffDay)
    .where(and(eq(semesterOffDay.studentId, studentId), eq(semesterOffDay.semesterId, semesterId)))
    .orderBy(asc(semesterOffDay.date));
  return rows.map(toOffDay);
}

export async function createOffDay(studentId: string, semesterId: string, input: OffDayCreate) {
  const s = await ownSemester(studentId, semesterId);
  const breakWeek = input.kind === "break_week";
  const date = breakWeek ? mondayOf(input.date) : input.date;
  // A Break Week must overlap the Semester; a Holiday must be inside it.
  const inside = breakWeek ? addDays(date, 6) >= s.startDate && date <= s.endDate : date >= s.startDate && date <= s.endDate;
  if (!inside) throw invalid("date", "Choose a date inside the Semester");
  if (!breakWeek) {
    const mine = and(eq(semesterOffDay.studentId, studentId), eq(semesterOffDay.semesterId, semesterId));
    const [week] = await db.select({ id: semesterOffDay.id }).from(semesterOffDay).where(and(mine, eq(semesterOffDay.kind, "break_week"), eq(semesterOffDay.date, mondayOf(date))));
    if (week) throw invalid("date", "That day is already in a Break Week");
  }
  try {
    const [row] = await db.insert(semesterOffDay).values({ studentId, semesterId, kind: input.kind, date, name: input.name ?? null }).returning();
    return toOffDay(row!);
  } catch (e) {
    if (isUniqueViolation(e, "semester_off_day_unique")) throw invalid("date", breakWeek ? "That week is already a Break Week" : "That day is already a Holiday");
    throw e;
  }
}

export async function deleteOffDay(studentId: string, id: string) {
  const deleted = await db.delete(semesterOffDay).where(and(eq(semesterOffDay.studentId, studentId), eq(semesterOffDay.id, id))).returning({ id: semesterOffDay.id });
  if (!deleted.length) throw notFound("Break Week or Holiday");
  return null;
}
