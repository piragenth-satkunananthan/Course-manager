// Notes (M2, #55; design M2 Notes and files). The Student's own: the AI never writes them, so there is no history,
// only a version that stops two devices overwriting each other. Every query filters on studentId.
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { course, note, semester } from "@/server/db/schema";
import { eraseAttachmentBlobs, listAttachments, withFilesLock } from "@/server/data/attachments";
import { AppError, notFound } from "@/server/http/errors";
import { type Note, type NoteCreate, type NoteSummary, type NoteUpdate, noteText } from "@/shared/schemas/note";

type Row = typeof note.$inferSelect;
const summary = (r: Pick<Row, "id" | "courseId" | "kind" | "title" | "updatedAt">): NoteSummary => ({ id: r.id, courseId: r.courseId, title: r.title, attachmentCount: 0, fromWhatsApp: r.kind === "from_whatsapp", updatedAt: r.updatedAt.toISOString() });
const mine = (studentId: string, id: string) => and(eq(note.studentId, studentId), eq(note.id, id));

async function ownCourse(studentId: string, courseId: string) {
  const [c] = await db.select({ id: course.id, code: course.code }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, courseId)));
  if (!c) throw notFound("Course");
  return c;
}

async function toNote(studentId: string, r: Row): Promise<Note> {
  const [c] = await db.select({ code: course.code }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, r.courseId)));
  return { id: r.id, courseId: r.courseId, courseCode: c?.code ?? "", title: r.title, body: r.body, version: r.version, updatedAt: r.updatedAt.toISOString(), attachments: await listAttachments(studentId, r.id) };
}

/** A Course's Notes, the "From WhatsApp" one first (#119), then most recently edited. Archived Courses' Notes stay readable and editable. */
export async function listNotes(studentId: string, courseId: string) {
  await ownCourse(studentId, courseId);
  const rows = await db
    .select({ id: note.id, courseId: note.courseId, kind: note.kind, title: note.title, updatedAt: note.updatedAt, attachmentCount: sql<number>`(select count(*)::int from "attachment" a where a.note_id = "note"."id" and a.status = 'ready')` })
    .from(note)
    .where(and(eq(note.studentId, studentId), eq(note.courseId, courseId)))
    .orderBy(desc(eq(note.kind, "from_whatsapp")), desc(note.updatedAt));
  return rows.map((r) => ({ ...summary(r), attachmentCount: r.attachmentCount }));
}

export async function createNote(studentId: string, courseId: string, { title }: NoteCreate) {
  await ownCourse(studentId, courseId);
  const [row] = await db.insert(note).values({ studentId, courseId, title }).returning();
  return toNote(studentId, row!);
}

export async function getNote(studentId: string, id: string) {
  const [row] = await db.select().from(note).where(mine(studentId, id));
  if (!row) throw notFound("Note");
  return toNote(studentId, row);
}

/**
 * Saves a title and/or body against the version the editor last saw. A stale version is 409 CONFLICT with the current
 * Note, so the editor can offer "Keep mine" (save again with that version) or "Load the other version".
 */
export async function updateNote(studentId: string, id: string, { expectedVersion, title, body }: NoteUpdate) {
  const set = { ...(title !== undefined ? { title } : {}), ...(body !== undefined ? { body, bodyText: noteText(body) } : {}) };
  const [row] = await db
    .update(note)
    .set({ ...set, version: expectedVersion + 1, updatedAt: new Date() })
    .where(and(mine(studentId, id), eq(note.version, expectedVersion)))
    .returning();
  if (row) return toNote(studentId, row);
  const current = await getNote(studentId, id); // 404 if it isn't the Student's
  throw new AppError("CONFLICT", "This Note was changed on another device.", { current });
}

export async function deleteNote(studentId: string, id: string) {
  await getNote(studentId, id); // 404 first
  const deleted = await withFilesLock(studentId, async (tx) => {
    await eraseAttachmentBlobs(tx, studentId, { noteIds: [id] }, "Couldn't delete the Note: some Attachments couldn't be erased. Try again.");
    return tx.delete(note).where(mine(studentId, id)).returning({ id: note.id });
  });
  if (!deleted.length) throw notFound("Note");
  return null;
}

/** /notes (#55): the last 5 edited Notes anywhere, and the current Semester's active Courses with their Note counts. */
export async function notesHome(studentId: string) {
  const recent = await db
    .select({ id: note.id, courseId: note.courseId, kind: note.kind, title: note.title, updatedAt: note.updatedAt, code: course.code, colour: course.colour })
    .from(note)
    .innerJoin(course, eq(course.id, note.courseId))
    .where(eq(note.studentId, studentId))
    .orderBy(desc(note.updatedAt))
    .limit(5);
  const [sem] = await db.select({ id: semester.id }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.isCurrent, true), isNull(semester.archivedAt)));
  const cs = sem ? await db.select({ id: course.id, code: course.code, name: course.name, colour: course.colour }).from(course).where(and(eq(course.studentId, studentId), eq(course.semesterId, sem.id), isNull(course.archivedAt))).orderBy(course.code) : [];
  const counts = await noteCounts(studentId, cs.map((c) => c.id));
  return { recent: recent.map((r) => ({ ...summary(r), courseCode: r.code, colour: r.colour })), courses: cs.map((c) => ({ ...c, noteCount: counts.get(c.id) ?? 0 })) };
}

/** Note counts per Course (the Course page's Notes row, /notes). */
export async function noteCounts(studentId: string, courseIds: string[]) {
  if (!courseIds.length) return new Map<string, number>();
  const rows = await db.select({ courseId: note.courseId, n: count() }).from(note).where(and(eq(note.studentId, studentId), inArray(note.courseId, courseIds))).groupBy(note.courseId);
  return new Map(rows.map((r) => [r.courseId, Number(r.n)]));
}
