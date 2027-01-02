// Questions about lecture files (#258): the text of each Attachment, page by page, for the chat to search. The worker
// reads them (worker/files/lecture-files.ts) while the Student's switch is on; turning it off erases the text.
import { and, desc, eq, sql } from "drizzle-orm";
import { db, type Tx } from "@/server/db/client";
import { attachment, attachmentPage, course, note, user } from "@/server/db/schema";

const MAX_PAGES = 6; // S3: only what matches the question leaves for NVIDIA
const PAGE_CHARS = 3_000;
const NOTE_WORDS = 250;

export async function forgetLectureText(tx: Tx, studentId: string) {
  await tx.delete(attachmentPage).where(eq(attachmentPage.studentId, studentId));
  await tx.update(attachment).set({ textStatus: null, textAttempts: 0 }).where(eq(attachment.studentId, studentId));
}

export async function asksLectureFiles(studentId: string) {
  const [me] = await db.select({ on: user.askLectureFiles }).from(user).where(eq(user.id, studentId));
  return !!me?.on;
}

/** Where a page is, for the Student: a Word file has no page numbers of its own. */
export function pageLabel(fileName: string, page: number) {
  if (/\.pdf$/i.test(fileName)) return `${fileName}, page ${page}`;
  return /\.pptx$/i.test(fileName) ? `${fileName}, slide ${page}` : fileName;
}

/**
 * The pages and Notes with the most of these words, best first. Any of the words may match, because the AI guesses what
 * the lecturer wrote; a page with more different ones comes first. A file's name counts for each of its pages ("week 3").
 */
export async function searchLectureFiles(studentId: string, words: string, o: { courseId?: string; file?: string } = {}) {
  const lexemes = sql`tsvector_to_array(to_tsvector('english', ${words}))`;
  const matched = (v: ReturnType<typeof sql>) => sql<number>`(select count(*) from unnest(${lexemes}) l where l = any(tsvector_to_array(${v})))`.mapWith(Number);
  const rank = (v: ReturnType<typeof sql>) => sql<number>`ts_rank(${v}, replace(plainto_tsquery('english', ${words})::text, '&', '|')::tsquery)`.mapWith(Number);
  const nameWords = sql`to_tsvector('english', regexp_replace(${attachment.fileName}, '[-_.]+', ' ', 'g'))`;
  const page = sql`(${attachmentPage.words} || ${nameWords})`;
  const pages = await db
    .select({ attachmentId: attachment.id, fileName: attachment.fileName, page: attachmentPage.page, text: attachmentPage.text, courseCode: course.code, courseId: course.id, noteId: note.id, status: attachment.textStatus, matched: matched(page) })
    .from(attachmentPage)
    .innerJoin(attachment, eq(attachment.id, attachmentPage.attachmentId))
    .innerJoin(note, eq(note.id, attachment.noteId))
    .innerJoin(course, eq(course.id, note.courseId))
    .where(
      and(
        eq(attachmentPage.studentId, studentId),
        o.courseId ? eq(course.id, o.courseId) : undefined,
        o.file ? sql`to_tsvector('english', ${o.file}) <> '' and tsvector_to_array(to_tsvector('english', regexp_replace(${o.file}, '[-_.]+', ' ', 'g'))) <@ tsvector_to_array(${nameWords})` : undefined,
        sql`${matched(page)} > 0`,
      ),
    )
    .orderBy(desc(matched(page)), desc(rank(page)), attachment.fileName, attachmentPage.page)
    .limit(MAX_PAGES);
  const body = sql`to_tsvector('english', ${note.title} || ' ' || ${note.bodyText})`;
  const notes = o.file
    ? []
    : await db
        .select({
          noteId: note.id, title: note.title, courseId: course.id, courseCode: course.code, matched: matched(body),
          text: sql<string>`ts_headline('english', ${note.bodyText}, replace(plainto_tsquery('english', ${words})::text, '&', '|')::tsquery, ${`StartSel="", StopSel="", MaxFragments=2, MaxWords=${NOTE_WORDS / 2}, MinWords=30`})`,
        })
        .from(note)
        .innerJoin(course, eq(course.id, note.courseId))
        .where(and(eq(note.studentId, studentId), o.courseId ? eq(course.id, o.courseId) : undefined, sql`${matched(body)} > 0`))
        .orderBy(desc(matched(body)), desc(rank(body)), note.id)
        .limit(2);
  return { pages: pages.map((p) => ({ ...p, text: p.text.slice(0, PAGE_CHARS) })), notes };
}

/** How many files are ready, still waiting, or can't be read: so "not in your files" can say what wasn't looked at. */
export async function lectureFileCounts(studentId: string, courseId?: string) {
  const rows = await db
    .select({ status: attachment.textStatus, n: sql<number>`count(*)`.mapWith(Number) })
    .from(attachment)
    .innerJoin(note, eq(note.id, attachment.noteId))
    .where(and(eq(attachment.studentId, studentId), eq(attachment.status, "ready"), courseId ? eq(note.courseId, courseId) : undefined))
    .groupBy(attachment.textStatus);
  const of = (...s: (string | null)[]) => rows.filter((r) => s.includes(r.status)).reduce((n, r) => n + r.n, 0);
  return { ready: of("ready", "partly"), waiting: of(null), cantBeRead: of("no") };
}
