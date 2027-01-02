import { BookPlus, CalendarCheck, CalendarOff, Link as LinkIcon, ListChecks, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { AddMenu } from "@/components/app/add-menu";
import { AutoChangeItem } from "@/components/app/auto-change-item";
import { DeadlineItem } from "@/components/app/deadline-item";
import { EmptyState } from "@/components/app/empty-state";
import { SessionItem } from "@/components/app/occurrence";
import { occurrenceKey } from "@/lib/occurrence-key";
import { Button } from "@/components/ui/button";
import { dayLabel, formatDate, plural } from "@/lib/format";
import { offDayText } from "@/lib/off-day";
import { listCourseOptions } from "@/server/data/courses";
import { getDashboard } from "@/server/data/dashboard";
import { getSetupStep } from "@/server/data/settings";
import { latestReview } from "@/server/data/weekly-review";
import { isHappeningNow } from "@/server/domain/occurrences";
import { addDays, todayIn } from "@/server/domain/time";
import { requireStudentId } from "@/server/session";
import type { Dashboard, Deadline } from "@/shared/schemas/dashboard";
import type { OffDayLabel } from "@/shared/schemas/semester";
import type { Occurrence } from "@/shared/schemas/timetable";

const localDate = (d: Deadline) => (d.type === "assignment" ? d.item.dueDate : d.item.date!);

/** The classes of today or tomorrow, then its off-day by name (#45), under any extra or moved class that still meets. */
function DayClasses({ day, sessions, offDay }: { day: "today" | "tomorrow"; sessions: Occurrence[]; offDay: OffDayLabel | null }) {
  return (
    <>
      {sessions.length > 0 && (
        <ul className="mt-2 space-y-2" aria-label={day === "today" ? "Today's classes" : "Tomorrow's classes"}>
          {sessions.map((o) => (
            <SessionItem key={occurrenceKey(o)} o={o} now={isHappeningNow(o, new Date())} />
          ))}
        </ul>
      )}
      {offDay ? (
        <p className="mt-2 flex items-center gap-2 text-muted-foreground">
          <CalendarOff size={20} strokeWidth={1.75} aria-hidden="true" />
          {offDayText(offDay, sessions.length > 0)}
        </p>
      ) : (
        sessions.length === 0 && <p className="mt-2 text-muted-foreground">No classes {day}.</p>
      )}
    </>
  );
}

// The dashboard (design-system §7.1), fixed order: Overdue → Today and Tomorrow → Due soon → TBA Exams → Check these → Recent changes.
// Banners are in the (app) layout.
export default async function DashboardPage() {
  const studentId = await requireStudentId();
  const [courses, dashboard] = await Promise.all([listCourseOptions(studentId), getDashboard(studentId)]);
  const setupStep = await getSetupStep(studentId);
  const review = await latestReview(studentId);
  const today = todayIn();
  const tomorrow = addDays(today, 1);
  const item = { today, tomorrow, courses };

  if (courses.length === 0)
    return (
      <>
        <h1 className="text-2xl font-bold md:text-display">Dashboard</h1>
        <EmptyState
          icon={BookPlus}
          action={
            <>
              <Button asChild>
                <Link href="/courses">Add Course</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/settings#whatsapp">
                  <LinkIcon size={20} strokeWidth={1.75} aria-hidden="true" />
                  Link WhatsApp
                </Link>
              </Button>
            </>
          }
        >
          Add your Courses and the Deadlines you already know about.
        </EmptyState>
      </>
    );

  const byDay = Map.groupBy(dashboard.upcoming, localDate);
  // Each section, shown in the Student's order (#84); Overdue is always among them.
  const SECTIONS: Record<Dashboard["sections"][number], React.ReactNode> = {
    overdue: (
      <Fragment key="overdue">
        {dashboard.overdue.length > 0 && (
          <section aria-labelledby="overdue-heading" className="mt-6">
            <h2 id="overdue-heading" className="text-title font-semibold">
              Overdue <span className="text-destructive">({dashboard.overdue.length})</span>
            </h2>
            <ul className="mt-2 space-y-2">
              {dashboard.overdue.map((d) => (
                <DeadlineItem key={d.item.id} deadline={d} overdue {...item} />
              ))}
            </ul>
          </section>
        )}
      </Fragment>
    ),
    today: (
      <Fragment key="today">
        <section aria-labelledby="today-heading" className="mt-6">
          <h2 id="today-heading" className="text-title font-semibold">Today · {formatDate(today)}</h2>
          <DayClasses day="today" sessions={dashboard.todaySessions} offDay={dashboard.todayOffDay} />
        </section>
        {/* What the Student looks for in the evening (#247). Its Deadlines are under Due soon, so here they are only named. */}
        <section aria-labelledby="tomorrow-heading" className="mt-6">
          <h2 id="tomorrow-heading" className="text-title font-semibold">Tomorrow · {formatDate(tomorrow)}</h2>
          <DayClasses day="tomorrow" sessions={dashboard.tomorrowSessions} offDay={dashboard.tomorrowOffDay} />
          {byDay.has(tomorrow) && (
            <Link href={`/timetable?date=${tomorrow}`} className="inline-flex min-h-11 items-center font-medium wrap-anywhere text-primary underline md:min-h-10">
              Due tomorrow: {byDay.get(tomorrow)!.map((d) => d.item.title).join(", ")} ›
            </Link>
          )}
        </section>
        {/* Attendance (#53, decision A3: right after Today, with tomorrow), only when a Course is red or classes wait to be marked. */}
        {(dashboard.attendance.red.length > 0 || dashboard.attendance.unmarked > 0) && (
          <section aria-labelledby="attendance-heading" className="mt-6">
            <h2 id="attendance-heading" className="text-title font-semibold">Attendance</h2>
            <ul className="mt-2 space-y-2">
              {dashboard.attendance.red.map((c) => (
                <li key={c.courseId}>
                  <Link href={`/attendance?course=${c.courseId}`} className="flex min-h-11 items-start gap-2 rounded-md border border-destructive bg-card p-3 text-sm">
                    <TriangleAlert size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-destructive" />
                    <span>
                      {c.courseCode} attendance: {c.ratePercent === null ? "no marks yet" : `${c.ratePercent}%`} (min {c.minPercent}%). You can&apos;t reach {c.minPercent}% even if you attend every class left.
                    </span>
                  </Link>
                </li>
              ))}
              {dashboard.attendance.unmarked > 0 && (
                <li>
                  <Link href="/attendance" className="inline-flex min-h-11 items-center font-medium text-primary underline md:min-h-10">
                    {plural(dashboard.attendance.unmarked, "class", "classes")} to mark ›
                  </Link>
                </li>
              )}
            </ul>
          </section>
        )}
      </Fragment>
    ),
    dueSoon: (
      <Fragment key="dueSoon">
        <section aria-labelledby="soon-heading" className="mt-6">
          <h2 id="soon-heading" className="text-title font-semibold">Due soon (next {dashboard.dueSoonDays} days)</h2>
          {byDay.size === 0 ? (
            <EmptyState icon={CalendarCheck}>Nothing due in the next {dashboard.dueSoonDays} days.</EmptyState>
          ) : (
            [...byDay].map(([date, deadlines]) => (
              <div key={date} className="mt-3">
                <h3 className="sticky top-0 z-10 bg-background py-1 text-sm font-semibold text-muted-foreground">{dayLabel(date, today)}</h3>
                <ul className="mt-1 space-y-2">
                  {deadlines.map((d) => (
                    <DeadlineItem key={d.item.id} deadline={d} {...item} />
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      </Fragment>
    ),
    tbaExams: (
      <Fragment key="tbaExams">
        {dashboard.tbaExams.length > 0 && (
          <details className="mt-6">
            <summary className="flex min-h-11 cursor-pointer items-center text-title font-semibold">Exams with date TBA ({dashboard.tbaExams.length})</summary>
            <ul className="mt-2 space-y-2">
              {dashboard.tbaExams.map((e) => (
                <DeadlineItem key={e.id} deadline={{ type: "exam", item: e }} {...item} />
              ))}
            </ul>
          </details>
        )}
      </Fragment>
    ),
    checkThese: (
      <Fragment key="checkThese">
        {dashboard.highlightedChanges.length > 0 && (
          <section aria-labelledby="check-heading" className="mt-6">
            <h2 id="check-heading" className="text-title font-semibold">
              Check these <span className="text-warning">({dashboard.highlightedChanges.length})</span>
            </h2>
            <ul className="mt-2 space-y-2">
              {dashboard.highlightedChanges.map((c) => (
                <AutoChangeItem key={c.id} item={c} />
              ))}
            </ul>
          </section>
        )}
      </Fragment>
    ),
    recent: (
      <Fragment key="recent">
        {dashboard.recentAutoChanges.length > 0 && (
          <section aria-labelledby="recent-heading" className="mt-6">
            <div className="flex items-center justify-between gap-2">
              <h2 id="recent-heading" className="text-title font-semibold">Recent changes (48 h)</h2>
              <Link href="/activity" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary md:min-h-10">Activity ›</Link>
            </div>
            <ul className="mt-2 space-y-2">
              {dashboard.recentAutoChanges.map((c) => (
                <AutoChangeItem key={c.id} item={c} />
              ))}
            </ul>
          </section>
        )}
      </Fragment>
    ),
  };

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold md:text-display">Dashboard</h1>
        <AddMenu courses={courses} />
      </div>
      {setupStep !== null && (
        // While setup isn't finished: a way back, never a redirect (#63).
        <p role="status" className="mt-4 flex flex-wrap items-center gap-2 rounded-md bg-primary-subtle p-3 text-sm font-medium text-primary">
          <ListChecks size={20} strokeWidth={1.75} aria-hidden="true" />
          Setup isn&apos;t finished.
          <Link href="/setup" className="inline-flex min-h-11 items-center font-semibold underline md:min-h-10">Continue setup</Link>
        </p>
      )}

      {review && (
        // The weekly review (#269), closed so Overdue stays near the top.
        <details className="mt-4 rounded-md border border-border bg-card px-4">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Weekly review · {formatDate(review.day)}</summary>
          <div className="space-y-3 pb-4 wrap-anywhere">
            {review.sentences && (
              <div>
                <p>{review.sentences}</p>
                <p className="mt-1 text-sm text-muted-foreground">Written by AI from the lists below.</p>
              </div>
            )}
            {review.sections.map((s) => (
              <section key={s.title} aria-label={s.title}>
                <h2 className="text-sm font-semibold text-muted-foreground">{s.title}</h2>
                <ul className="mt-1 list-disc space-y-1 pl-5">{s.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
              </section>
            ))}
          </div>
        </details>
      )}

      {dashboard.sections.map((s) => SECTIONS[s])}
    </>
  );
}
