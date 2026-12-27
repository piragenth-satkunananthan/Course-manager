import { Archive, ChevronLeft, ChevronRight, NotebookText } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import * as z from "zod";
import { AttendanceLine } from "@/components/app/attendance-line";
import { CourseActions } from "@/components/app/course-actions";
import { NicknameEditor } from "@/components/app/nickname-editor";
import { SessionGroupsEditor } from "@/components/app/session-groups-editor";
import { WeeklyClasses } from "@/components/app/weekly-classes";
import { Badge } from "@/components/ui/badge";
import { COLOUR_BG } from "@/lib/course-colours";
import { courseAttendance } from "@/server/data/attendance";
import { getCourse, listCourses } from "@/server/data/courses";
import { noteCounts } from "@/server/data/notes";
import { listClassSessions } from "@/server/data/timetable";
import { AppError } from "@/server/http/errors";
import { requireStudentId } from "@/server/session";

// Details, weekly classes and Nicknames. The Assignments and Exams tabs join later.
export default async function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  const studentId = await requireStudentId();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const course = await getCourse(studentId, id).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  const semesterCourses = await listCourses(studentId, { semesterId: course.semesterId });
  const practicalOf = semesterCourses.find((c) => c.id === course.practicalOfCourseId);
  const practical = semesterCourses.find((c) => c.practicalOfCourseId === course.id);
  const attendance = await courseAttendance(studentId, course.id); // null for an archived Course (#51)
  const notes = (await noteCounts(studentId, [course.id])).get(course.id) ?? 0;

  return (
    <>
      <Link href={`/courses?semester=${course.semesterId}`} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        Courses
      </Link>
      <div className="mt-2 flex items-start gap-3">
        <span aria-hidden="true" className={`mt-1 h-12 w-1 shrink-0 rounded-full ${COLOUR_BG[course.colour]}`} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold md:text-display">{course.code}</h1>
          <p className="text-heading">{course.name}</p>
          {course.lecturerName && <p className="text-sm text-muted-foreground">{course.lecturerName}</p>}
          {practicalOf && <Link href={`/courses/${practicalOf.id}`} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline md:min-h-10">Practical of {practicalOf.code}</Link>}
          {practical && <Link href={`/courses/${practical.id}`} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline md:min-h-10">Practical Course: {practical.code}</Link>}
          {attendance && <AttendanceLine a={attendance} href={`/attendance?course=${course.id}`} />}
          {course.archivedAt && (
            <Badge variant="secondary" className="mt-2 text-muted-foreground">
              <Archive aria-hidden="true" />
              Archived
            </Badge>
          )}
        </div>
        <CourseActions course={course} semesterCourses={semesterCourses} />
      </div>
      <div className="mt-6 space-y-6">
        <Link href={`/courses/${course.id}/notes`} className="flex min-h-14 items-center gap-3 rounded-md border border-border bg-card px-4 hover:bg-muted md:px-6">
          <NotebookText size={20} strokeWidth={1.75} aria-hidden="true" className="text-muted-foreground" />
          <span className="flex-1 font-medium">Notes</span>
          <span className="text-sm text-muted-foreground">{notes}</span>
          <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" className="text-muted-foreground" />
        </Link>
        <WeeklyClasses courseId={course.id} code={course.code} name={course.name} sessions={await listClassSessions(studentId, course.id)} groups={course.sessionGroups} myGroupId={course.mySessionGroupId} />
        <SessionGroupsEditor course={course} />
        <NicknameEditor courseId={course.id} code={course.code} nicknames={course.nicknames} />
      </div>
    </>
  );
}
