import { ChevronLeft, NotebookText } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import * as z from "zod";
import { AddNote } from "@/components/app/add-note";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/app/empty-state";
import { formatDate } from "@/lib/format";
import { getCourse } from "@/server/data/courses";
import { listNotes } from "@/server/data/notes";
import { instantToLocal } from "@/server/domain/time";
import { AppError } from "@/server/http/errors";
import { requireStudentId } from "@/server/session";

const missing = (e: unknown): never => {
  if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
  throw e;
};

// A Course's Notes (#55): files saved from its WhatsApp group first (#119), then most recently edited.
export default async function CourseNotesPage({ params }: { params: Promise<{ id: string }> }) {
  const studentId = await requireStudentId();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const course = await getCourse(studentId, id).catch(missing);
  const notes = await listNotes(studentId, id);
  return (
    <>
      <Link href={`/courses/${id}`} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        {course.code}
      </Link>
      <div className="mt-2 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="text-2xl font-bold md:text-display">{course.code} · Notes</h1>
        <AddNote courseId={id} code={course.code} />
      </div>
      {notes.length ? (
        <ul className="mt-6 divide-y divide-border rounded-md border border-border bg-card">
          {notes.map((n) => (
            <li key={n.id}>
              <Link href={`/courses/${id}/notes/${n.id}`} className="flex min-h-14 flex-col justify-center px-4 py-2 hover:bg-muted">
                <span className="flex items-center gap-2 font-medium">
                  {n.title}
                  {n.fromWhatsApp && <Badge variant="secondary">WhatsApp</Badge>}
                </span>
                <span className="text-sm text-muted-foreground">{n.attachmentCount ? `${n.attachmentCount} Attachment${n.attachmentCount === 1 ? "" : "s"} · ` : ""}{formatDate(instantToLocal(new Date(n.updatedAt)).date, { weekday: false })}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={NotebookText}>No Notes yet. Add your first Note.</EmptyState>
      )}
    </>
  );
}
