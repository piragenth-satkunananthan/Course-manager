// The dashboard (design file 44).
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { DEFAULT_DUE_SOON_DAYS, dashboardSections } from "@/server/domain/dashboard-layout";
import { classifyForDashboard, type DeadlineInput } from "@/server/domain/deadlines";
import { addDays, todayIn } from "@/server/domain/time";
import type { Dashboard, Deadline } from "@/shared/schemas/dashboard";
import type { Exam } from "@/shared/schemas/exam";
import { dashboardChanges } from "./activity";
import { loadOpenDeadlines } from "./assessments";
import { getBanners } from "./health";
import { offDaysIn } from "./off-days";
import { currentSemesterCourses, summaries } from "./attendance";
import { getOccurrences } from "./timetable";

type Item = DeadlineInput & { deadline: Deadline };

export async function getDashboard(studentId: string, now = new Date()): Promise<Dashboard> {
  const today = todayIn(now);
  const tomorrow = addDays(today, 1);
  // Exams dated before yesterday can't be upcoming. Today's off-day is read after, to stay inside the 5-connection pool.
  // One getOccurrences call (design M2, "Where the groups meet"): the current Semester's, today and tomorrow (#247)
  // included, so their classes and the attendance numbers (#53) come from the same result.
  const sem = await currentSemesterCourses(studentId);
  const [open, occurrences, banners, changes] = await Promise.all([
    loadOpenDeadlines(studentId, { examsFrom: addDays(today, -1), includeTba: true }),
    getOccurrences(studentId, sem && sem.start < today ? sem.start : today, sem && sem.end > tomorrow ? sem.end : tomorrow),
    getBanners(studentId, now),
    dashboardChanges(studentId, now),
  ]);
  const todaySessions = occurrences.filter((o) => o.date === today);
  const numbers = sem ? summaries(sem, occurrences.filter((o) => sem.ids.includes(o.courseId)), now) : [];
  const items: Item[] = open.map(({ deadline: d }): Item =>
    d.type === "assignment"
      ? { type: "assignment", id: d.item.id, dueDate: d.item.dueDate, dueTime: d.item.dueTime, status: d.item.status, deadline: d }
      : { type: "exam", id: d.item.id, date: d.item.date, startTime: d.item.startTime, deadline: d },
  );
  const [[prefs], offDays] = await Promise.all([
    db.select({ days: user.dueSoonDays, layout: user.dashboardLayout }).from(user).where(eq(user.id, studentId)),
    offDaysIn(studentId, today, tomorrow),
  ]);
  const c = classifyForDashboard(items, now, prefs?.days ?? DEFAULT_DUE_SOON_DAYS);
  return {
    overdue: c.overdue.map((i) => i.deadline),
    todaySessions,
    todayOffDay: offDays[today] ?? null,
    tomorrowSessions: occurrences.filter((o) => o.date === tomorrow),
    tomorrowOffDay: offDays[tomorrow] ?? null,
    attendance: { unmarked: numbers.reduce((n, c) => n + c.unmarked, 0), red: numbers.filter((c) => c.state === "red") },
    upcoming: c.upcoming.map((i) => i.deadline),
    tbaExams: c.tbaExams.map((i) => i.deadline.item as Exam),
    ...changes,
    banners,
    dueSoonDays: prefs?.days ?? DEFAULT_DUE_SOON_DAYS,
    sections: dashboardSections(prefs?.layout ?? null),
  };
}
