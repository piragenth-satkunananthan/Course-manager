import { DayItems } from "@/components/app/day-items";
import type { CourseOption } from "@/components/app/form";
import { Header, Pager } from "@/components/app/timetable-header";
import { WeekGrid } from "@/components/app/week-grid";
import { calendarHref, deadlineDate } from "@/lib/deadline-date";
import { formatDate } from "@/lib/format";
import { listDeadlinesIn } from "@/server/data/assessments";
import { listCourseOptions } from "@/server/data/courses";
import { offDaysAround, offDaysIn, teachingWeekAt } from "@/server/data/off-days";
import { getOccurrences } from "@/server/data/timetable";
import { getPrefs } from "@/server/data/settings";
import { weekStartOf } from "@/server/domain/defaults";
import { addDays, todayIn, weekdayOf } from "@/server/domain/time";
import { requireStudentId } from "@/server/session";
import { IsoDate } from "@/shared/schemas/common";
import type { Deadline } from "@/shared/schemas/dashboard";
import type { OffDayLabel } from "@/shared/schemas/semester";
import type { Occurrence } from "@/shared/schemas/timetable";

const dayHref = (date: string) => `/timetable?view=day&date=${date}`;
const weekHref = (week: string) => `/timetable?view=week&week=${week}`;
const monthHref = (date: string) => calendarHref(date.slice(0, 7));
/** "23–29 Nov" or "30 Nov – 6 Dec", with the year only when it isn't this year (#46). */
function weekRange(from: string, to: string, today: string) {
  const year = to.slice(0, 4) !== today.slice(0, 4);
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8))}–${formatDate(to, { weekday: false, year })}`
    : `${formatDate(from, { weekday: false })} – ${formatDate(to, { weekday: false, year })}`;
}

/** The day list (design-system §6.7): that day's classes, then what's due. */
function DayList({ date, today, occurrences, deadlines, courses, offDay }: { date: string; today: string; occurrences: Occurrence[]; deadlines: Deadline[]; courses: CourseOption[]; offDay: OffDayLabel | null }) {
  return (
    <>
      <Pager
        label={date === today ? `Today · ${formatDate(date)}` : formatDate(date)}
        prev={dayHref(addDays(date, -1))} prevLabel="Previous day" next={dayHref(addDays(date, 1))} nextLabel="Next day"
        home={dayHref(today)} homeLabel="Today" current={date === today}
      />
      <div className="mt-4">
        <DayItems date={date} today={today} now={new Date()} occurrences={occurrences} deadlines={deadlines} courses={courses} offDay={offDay} />
      </div>
    </>
  );
}

// The timetable (design-system §7.4): the day list everywhere, and from 1024 px the week grid, its default there (#19). Month: #20.
export default async function TimetablePage({ searchParams }: { searchParams: Promise<{ date?: string; view?: string; week?: string }> }) {
  const studentId = await requireStudentId();
  const today = todayIn();
  const q = await searchParams;
  // With no choice in the URL, the week: a grid from 1024 px, today's list below that (the design's routes table).
  const view: "day" | "week" = q.view === "day" || (!q.view && q.date) ? "day" : "week";
  const valid = (d?: string) => (IsoDate.safeParse(d).success ? d! : null);
  // The week starts on the Student's chosen day (Monday by default; #83).
  const { weekStart } = await getPrefs(studentId);
  const firstDay = (d: string) => weekStartOf(d, weekStart);

  if (view === "day") {
    const date = valid(q.date) ?? today;
    const [occurrences, deadlines, courses] = await Promise.all([getOccurrences(studentId, date, date), listDeadlinesIn(studentId, date, date), listCourseOptions(studentId)]);
    const [offDays, holidays] = await Promise.all([offDaysIn(studentId, date, date), offDaysAround(studentId, date)]); // after, to stay inside the 5-connection pool
    return (
      <>
        <Header courses={courses} date={date} holidays={holidays} view="day" hrefs={{ day: dayHref(date), week: weekHref(firstDay(date)), month: monthHref(date) }} />
        <DayList date={date} today={today} occurrences={occurrences} deadlines={deadlines} courses={courses} offDay={offDays[date] ?? null} />
      </>
    );
  }

  const week = firstDay(valid(q.week) ?? today); // any date in the URL means its week
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const focus = days.includes(today) ? today : week; // the day shown below 1024 px
  const [occurrences, deadlines, courses] = await Promise.all([getOccurrences(studentId, week, days[6]!), listDeadlinesIn(studentId, week, days[6]!), listCourseOptions(studentId)]);
  const [offDays, holidays] = await Promise.all([offDaysIn(studentId, week, days[6]!), offDaysAround(studentId, focus)]); // after, to stay inside the 5-connection pool
  // The Teaching Week of the Monday shown (#46): a week that starts on Sunday (#83) still numbers by its Monday.
  const teaching = await teachingWeekAt(studentId, days.find((d) => weekdayOf(d) === 1)!);
  const weekWord = teaching === "break" ? "Break Week · " : teaching ? `Week ${teaching} · ` : "";
  const thisWeek = firstDay(today);
  return (
    <>
      <Header courses={courses} date={focus} holidays={holidays} view="week" hrefs={{ day: dayHref(focus), week: weekHref(week), month: monthHref(focus) }} />
      <div className="max-lg:hidden">
        <Pager
          label={`${weekWord}${weekRange(week, days[6]!, today)}`}
          prev={weekHref(addDays(week, -7))} prevLabel="Previous week" next={weekHref(addDays(week, 7))} nextLabel="Next week"
          home={weekHref(thisWeek)} homeLabel="This week" current={week === thisWeek}
        />
        <WeekGrid days={days} occurrences={occurrences} deadlines={deadlines} today={today} courses={courses} offDays={offDays} />
      </div>
      {/* Under 1024 px there's no week grid: the day list instead (design-system §1). */}
      <div className="lg:hidden">
        <DayList
          date={focus} today={today} courses={courses} offDay={offDays[focus] ?? null}
          occurrences={occurrences.filter((o) => o.date === focus)}
          deadlines={deadlines.filter((d) => deadlineDate(d) === focus)}
        />
      </div>
    </>
  );
}
