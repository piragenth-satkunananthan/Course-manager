import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import * as z from "zod";
import { NoteEditor } from "@/components/app/note-editor";
import { getNote } from "@/server/data/notes";
import { AppError } from "@/server/http/errors";
import { requireStudentId } from "@/server/session";

// One Note (#55). Tiptap loads only on this route.
export default async function NotePage({ params }: { params: Promise<{ id: string; noteId: string }> }) {
  const studentId = await requireStudentId();
  const { id, noteId } = await params;
  if (!z.uuid().safeParse(noteId).success) notFound();
  const note = await getNote(studentId, noteId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  if (note.courseId !== id) notFound();
  const listHref = `/courses/${id}/notes`;
  return (
    <>
      <Link href={listHref} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
        {note.courseCode} · Notes
      </Link>
      <NoteEditor note={note} listHref={listHref} />
    </>
  );
}
