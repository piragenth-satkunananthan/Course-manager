// Break Weeks and Holidays of a Semester (M2, #44). The Student's own settings: the AI never writes them, so they need
// no version or history. Every query filters on studentId.
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { db, type Tx } from "@/server/db/client";
import { semester, semesterOffDay } from "@/server/db/schema";
import { mondayOf, NO_OFF_DAYS, type OffDays, teachingWeekOf } from "@/server/domain/occurrences";
import { addDays } from "@/server/domain/time";
import { invalid, notFound } from "@/server/http/errors";
import type { OffDay, OffDayCreate, OffDayLabel, Semester } from "@/shared/schemas/semester";
import { listSemesters } from "./semesters";
import { isUniqueViolation } from "./util";

const toOffDay = (r: typeof semesterOffDay.$inferSelect): OffDay => ({
  id: r.id, semesterId: r.semesterId, kind: r.kind, date: r.date, endDate: r.kind === "break_week" ? addDays(r.date, 6) : r.date, name: r.name,
});

/** Each Semester's off-days, as the occurrence rules read them; a Semester with none gets the empty calendar. */
export async function offDaysBySemester(dbOrTx: typeof db | Tx, studentId: string, semesterIds: string[]): Promise<(semesterId: string) => OffDays> {
  const rows = semesterIds.length
    ? await dbOrTx.select().from(semesterOffDay).where(and(eq(semesterOffDay.studentId, studentId), inArray(semesterOffDay.semesterId, semesterIds)))
    : [];
  const calendars = new Map<string, { holidays: Set<string>; breakWeeks: Set<string> }>();
  for (const r of rows) {
    const c = calendars.get(r.semesterId) ?? { holidays: new Set(), breakWeeks: new Set() };
    c[r.kind === "holiday" ? "holidays" : "breakWeeks"].add(r.date);
    calendars.set(r.semesterId, c);
  }
  return (semesterId) => calendars.get(semesterId) ?? NO_OFF_DAYS;
}

/**
 * The off-day on each date in [from, to] (#45), from Semesters that aren't archived and contain the date: a Holiday, or
 * each day of a Break Week. A Holiday added before a Break Week over it keeps its own name.
 */
export async function offDaysIn(studentId: string, from: string, to: string): Promise<Record<string, OffDayLabel>> {
  const rows = await db
    .select({ kind: semesterOffDay.kind, date: semesterOffDay.date, name: semesterOffDay.name, start: semester.startDate, end: semester.endDate })
    .from(semesterOffDay)
    .innerJoin(semester, eq(semester.id, semesterOffDay.semesterId))
    .where(and(eq(semesterOffDay.studentId, studentId), isNull(semester.archivedAt), gte(semesterOffDay.date, addDays(from, -6)), lte(semesterOffDay.date, to)));
  const out: Record<string, OffDayLabel> = {};
  for (const r of rows.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "holiday" ? 1 : -1))) { // Break Weeks first, so a Holiday wins
    for (let i = 0; i < (r.kind === "break_week" ? 7 : 1); i++) {
      const d = addDays(r.date, i);
      if (d >= from && d <= to && d >= r.start && d <= r.end) out[d] = { kind: r.kind, name: r.name };
    }
  }
  return out;
}

/**
 * The week grid header's Teaching Week (#46) for the Monday-to-Sunday week starting `monday`: its number, "break" in a
 * Break Week, or null when no Semester that isn't archived covers it. The current Semester wins if two overlap.
 */
export async function teachingWeekAt(studentId: string, monday: string): Promise<number | "break" | null> {
  const [s] = await db
    .select({ id: semester.id, start: semester.startDate, end: semester.endDate })
    .from(semester)
    .where(and(eq(semester.studentId, studentId), isNull(semester.archivedAt), lte(semester.startDate, addDays(monday, 6)), gte(semester.endDate, monday)))
    .orderBy(desc(semester.isCurrent))
    .limit(1);
  if (!s) return null;
  const offDays = (await offDaysBySemester(db, studentId, [s.id]))(s.id);
  return offDays.breakWeeks.has(monday) ? "break" : teachingWeekOf({ semesterStart: s.start, semesterEnd: s.end, offDays }, monday);
}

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

/** The Semester a Holiday on this day goes into (#249), with what it has: the one the day is in, the current one first; else the current one. */
export async function offDaysAround(studentId: string, date: string): Promise<{ semester: Semester; offDays: OffDay[] } | null> {
  const open = (await listSemesters(studentId)).filter((s) => !s.archivedAt).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  const found = open.find((s) => s.startDate <= date && date <= s.endDate) ?? open.find((s) => s.isCurrent);
  return found ? { semester: found, offDays: await listOffDays(studentId, found.id) } : null;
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
    const [row] = await db.insert(semesterOffDay).values({ studentId, semesterId, kind: input.kind, date, name: input.name }).returning();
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
