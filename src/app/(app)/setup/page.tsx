import { CalendarPlus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AddMenu } from "@/components/app/add-menu";
import { AddCourseButton } from "@/components/app/course-list-controls";
import { CourseRow } from "@/components/app/course-row";
import { EmptyState } from "@/components/app/empty-state";
import { SemesterManager } from "@/components/app/semester-manager";
import { SetupSteps } from "@/components/app/setup-steps";
import { WeeklyClasses } from "@/components/app/weekly-classes";
import { WhatsAppSection } from "@/components/app/whatsapp-section";
import { formatDate } from "@/lib/format";
import { loadOpenDeadlines } from "@/server/data/assessments";
import { listCourseOptions, listCourses } from "@/server/data/courses";
import { listAllOffDays } from "@/server/data/off-days";
import { listSemesters } from "@/server/data/semesters";
import { getSetupStep, getSettings } from "@/server/data/settings";
import { listClassSessions } from "@/server/data/timetable";
import { getWhatsApp } from "@/server/data/whatsapp";
import { requireStudentId } from "@/server/session";

// The setup wizard (#63; design M2 Setup wizard). Opens after sign-in while setup_step is set; never traps: it sits in
// the normal layout, and only ever redirects to the dashboard.
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const studentId = await requireStudentId();
  const saved = await getSetupStep(studentId);
  if (saved === null) redirect("/");
  const asked = Number((await searchParams).step);
  const step = Number.isInteger(asked) && asked >= 1 && asked <= 5 ? asked : saved;

  const semesters = await listSemesters(studentId);
  const current = semesters.find((s) => s.isCurrent && !s.archivedAt) ?? null;
  const courses = current ? (await listCourses(studentId, { semesterId: current.id })).filter((c) => !c.archivedAt) : [];
  const rerun = semesters.filter((s) => !s.archivedAt).length > 1; // a new Semester beside the old one: remind to archive
  const needSemester = (
    <EmptyState icon={CalendarPlus} action={<Link href="/setup?step=1" className="inline-flex min-h-11 items-center font-medium text-primary underline">Go to step 1</Link>}>
      Add your Semester first.
    </EmptyState>
  );

  let empty = false;
  let content: React.ReactNode;
  if (step === 1) {
    empty = !current;
    content = (
      <>
        <p className="text-sm text-muted-foreground">
          {current ? `Your Courses go into ${current.name}, the current Semester. If you're starting a new one, add it and set it as current first.` : semesters.length ? "Set the Semester you're in as current." : "Add the Semester you're in. Your first Semester becomes current on its own."}
        </p>
        <SemesterManager semesters={semesters} offDays={await listAllOffDays(studentId)} />
      </>
    );
  } else if (!current) {
    empty = true;
    content = needSemester;
  } else if (step === 2) {
    empty = !courses.length;
    content = (
      <>
        {courses.length > 0 && (
          <ul className="space-y-2 rounded-md border border-border bg-card p-2" aria-label="Courses">
            {courses.map((c) => <CourseRow key={c.id} course={c} practicalOf={courses.find((t) => t.id === c.practicalOfCourseId)} />)}
          </ul>
        )}
        <AddCourseButton semesters={semesters} semesterId={current.id} courses={courses} />
      </>
    );
  } else if (step === 3) {
    const sessions: Awaited<ReturnType<typeof listClassSessions>>[] = [];
    for (const c of courses) sessions.push(await listClassSessions(studentId, c.id)); // one at a time: the pool has 5
    empty = sessions.every((s) => !s.length);
    content = courses.length ? (
      courses.map((c, i) => <WeeklyClasses key={c.id} inSetup courseId={c.id} code={c.code} name={c.name} sessions={sessions[i]!} groups={c.sessionGroups} myGroupId={c.mySessionGroupId} />)
    ) : (
      <p className="text-sm text-muted-foreground">Add your Courses in step 2 first, then their classes here.</p>
    );
  } else if (step === 4) {
    const open = (await loadOpenDeadlines(studentId, { includeTba: true })).filter((d) => courses.some((c) => c.id === d.deadline.item.courseId));
    empty = !open.length;
    content = (
      <>
        <p className="text-sm text-muted-foreground">WhatsApp messages from before you link a group are never read. Add the Assignments and Exams you already know about.</p>
        <AddMenu courses={await listCourseOptions(studentId)} variant="outline" />
        {open.length > 0 && (
          <ul aria-label="Open Deadlines" className="divide-y divide-border rounded-md border border-border bg-card">
            {open.map(({ deadline: d }) => (
              <li key={d.item.id} className="flex min-h-14 flex-col justify-center px-4 py-2">
                <span className="font-medium">{d.item.courseCode} {d.item.title}</span>
                <span className="text-sm text-muted-foreground">
                  {d.type === "assignment" ? `Assignment · due ${formatDate(d.item.dueDate)}` : `Exam · ${d.item.date ? formatDate(d.item.date) : "date TBA"}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  } else {
    const [whatsapp, settings] = [await getWhatsApp(studentId), await getSettings(studentId)];
    content = (
      <>
        <p className="text-sm text-muted-foreground">Ask your Class Representative to pin the notice that messages are kept until the end of the Semester.</p>
        <WhatsAppSection
          initial={whatsapp}
          semester={{ id: current.id, label: current.name }}
          autoChangesPaused={settings.autoChangesPaused}
          readClassFiles={settings.readClassFiles}
          courses={courses.map((c) => ({ id: c.id, label: `${c.code} ${c.name}`, code: c.practicalOfCourseId ? undefined : c.code }))}
        />
      </>
    );
  }

  return (
    <SetupSteps step={step} empty={empty} semesterName={current?.name ?? null} rerun={rerun}>
      {content}
    </SetupSteps>
  );
}
