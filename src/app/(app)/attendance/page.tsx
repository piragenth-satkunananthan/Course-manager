import { UserCheck } from "lucide-react";
import Link from "next/link";
import { AttendanceLine } from "@/components/app/attendance-line";
import { CourseFilter } from "@/components/app/course-filter";
import { EmptyState } from "@/components/app/empty-state";
import { MarkRestPresent } from "@/components/app/mark-rest-present";
import { SessionItem } from "@/components/app/occurrence";
import { Segmented } from "@/components/app/segmented";
import { COLOUR_BG } from "@/lib/course-colours";
import { dayLabel } from "@/lib/format";
import { occurrenceKey } from "@/lib/occurrence-key";
import { attendanceOverview } from "@/server/data/attendance";
import { isHappeningNow } from "@/server/domain/occurrences";
import { todayIn } from "@/server/domain/time";
import { requireStudentId } from "@/server/session";
import { AttendanceQuery } from "@/shared/schemas/attendance";

const href = (course: string | null, show: string) => `/attendance?${new URLSearchParams({ ...(course ? { course } : {}), ...(show === "all" ? { show } : {}) })}`.replace(/\?$/, "");

// Attendance (M2, #52; design-system §7.9): one summary row per Course of the current Semester, then its started classes,
// newest first, to catch up ("To mark") or change any mark ("All"). Both filters are in the URL.
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ course?: string; show?: string }> }) {
  const studentId = await requireStudentId();
  const q = await searchParams;
  const parsed = AttendanceQuery.safeParse({ courseId: q.course, show: q.show === "all" ? "all" : undefined });
  const query = parsed.success ? parsed.data : { show: "unmarked" as const };
  const { courses, occurrences } = await attendanceOverview(studentId, query);
  const course = courses.some((c) => c.courseId === query.courseId) ? query.courseId! : null;
  const today = todayIn();
  const now = new Date();
  const days = [...new Set(occurrences.map((o) => o.date))];
  return (
    <>
      <h1 className="text-2xl font-bold md:text-display">Attendance</h1>
      {courses.length === 0 ? (
        <EmptyState icon={UserCheck} action={<Link href="/courses" className="font-medium text-primary underline">Add your Courses</Link>}>
          No Courses in your current Semester yet.
        </EmptyState>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <CourseFilter courses={courses.map((c) => ({ id: c.courseId, code: c.courseCode, name: "", colour: c.colour }))} value={course} hrefs={Object.fromEntries([["all", href(null, query.show)], ...courses.map((c) => [c.courseId, href(c.courseId, query.show)])])} />
            <Segmented
              label="Show"
              value={query.show}
              options={[{ value: "unmarked", label: "To mark", href: href(course, "unmarked") }, { value: "all", label: "All", href: href(course, "all") }]}
            />
          </div>
          <ul className="mt-6 space-y-3" aria-label="Attendance by Course">
            {courses.filter((c) => !course || c.courseId === course).map((c) => (
              <li key={c.courseId} className="flex gap-3 rounded-md border border-border bg-card p-3">
                <span aria-hidden="true" className={`w-1 shrink-0 rounded-full ${COLOUR_BG[c.colour]}`} />
                <div className="min-w-0 flex-1">
                  <Link href={`/courses/${c.courseId}`} className="inline-flex min-h-11 min-w-11 items-center font-semibold underline-offset-4 hover:underline md:min-h-10">{c.courseCode}</Link>
                  <AttendanceLine a={c} />
                  {c.needsGroupPick && <p className="mt-1 text-sm text-muted-foreground">Pick your Session Group on the Course page so only your classes count.</p>}
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">N assumes you attend every class left.</p>

          {occurrences.length === 0 ? (
            <EmptyState icon={UserCheck}>{query.show === "unmarked" ? "All caught up: every class so far is marked." : "No classes have started yet."}</EmptyState>
          ) : (
            <section aria-label={query.show === "unmarked" ? "Classes to mark" : "Classes so far"} className="mt-6 space-y-4">
              {query.show === "unmarked" && (
                <MarkRestPresent count={occurrences.length} courseId={course} courseCode={courses.find((c) => c.courseId === course)?.courseCode ?? null} />
              )}
              {days.map((d) => (
                <div key={d}>
                  <h2 className="sticky top-0 z-10 bg-background py-2 text-heading font-semibold">{dayLabel(d, today)}</h2>
                  <ul className="space-y-2">
                    {occurrences.filter((o) => o.date === d).map((o) => (
                      <SessionItem key={occurrenceKey(o)} o={o} now={isHappeningNow(o, now)} />
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </>
  );
}
