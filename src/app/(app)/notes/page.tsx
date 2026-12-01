import { NotebookText } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/app/empty-state";
import { COLOUR_BG } from "@/lib/course-colours";
import { formatDate } from "@/lib/format";
import { notesHome } from "@/server/data/notes";
import { instantToLocal } from "@/server/domain/time";
import { requireStudentId } from "@/server/session";

const day = (iso: string) => formatDate(instantToLocal(new Date(iso)).date, { weekday: false });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

// Notes (#55): the last 5 edited anywhere, then the current Semester's Courses with their Note counts.
export default async function NotesPage() {
  const { recent, courses } = await notesHome(await requireStudentId());
  return (
    <>
      <h1 className="text-2xl font-bold md:text-display">Notes</h1>
      {recent.length > 0 && (
        <section aria-labelledby="recent-heading" className="mt-6">
          <h2 id="recent-heading" className="text-title font-semibold">Recently edited</h2>
          <ul className="mt-3 divide-y divide-border rounded-md border border-border bg-card">
            {recent.map((n) => (
              <li key={n.id}>
                <Link href={`/courses/${n.courseId}/notes/${n.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-muted">
                  <span aria-hidden="true" className={`h-8 w-1 shrink-0 rounded-full ${COLOUR_BG[n.colour]}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{n.title}</span>
                    <span className="text-sm text-muted-foreground">{n.courseCode} · {day(n.updatedAt)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="courses-heading" className="mt-6">
        <h2 id="courses-heading" className="text-title font-semibold">This Semester&apos;s Courses</h2>
        {courses.length ? (
          <ul className="mt-3 divide-y divide-border rounded-md border border-border bg-card">
            {courses.map((c) => (
              <li key={c.id}>
                <Link href={`/courses/${c.id}/notes`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-muted">
                  <span aria-hidden="true" className={`h-8 w-1 shrink-0 rounded-full ${COLOUR_BG[c.colour]}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{c.code}</span>
                    <span className="block truncate text-sm text-muted-foreground">{c.name}</span>
                  </span>
                  <span className="text-sm text-muted-foreground">{plural(c.noteCount, "Note")}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={NotebookText}>Add Courses to this Semester to keep Notes for them.</EmptyState>
        )}
      </section>
      <p className="mt-6 text-sm text-muted-foreground">Notes for older Semesters: open the Course from Courses, or use Search.</p>
    </>
  );
}
