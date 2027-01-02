// Class Files (M4, #134): files posted in the Class Group, kept in storage and read by the AI.
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { decrypt, loadKey } from "@/server/crypto";
import { db, type Tx } from "@/server/db/client";
import { semester, waFile } from "@/server/db/schema";
import { coursesInText } from "@/server/domain/class-files";
import { blobConfig, readUrl } from "@/server/files/blob";
import { contentDisposition, kindOf } from "@/server/files/rules";
import { AppError, notFound } from "@/server/http/errors";
import type { FoundCoursesAdd } from "@/shared/schemas/course";
import { eraseClassFiles, withFilesLock } from "./attachments";
import { createCourses, listCourses } from "./courses";
import { requestReread } from "./reread";

const saved = (studentId: string, id?: string) => and(eq(waFile.studentId, studentId), id ? eq(waFile.id, id) : undefined, isNull(waFile.courseId), eq(waFile.status, "saved"));

/** Erases the stored file and its text (#138). The row stays, so what the file changed is still known and the same file isn't read again. */
export async function deleteClassFile(studentId: string, id: string) {
  await withFilesLock(studentId, async (tx) => {
    const [f] = await tx.select({ id: waFile.id }).from(waFile).where(saved(studentId, id));
    if (!f) throw notFound("File");
    await eraseClassFiles(tx, studentId, { id }, "Couldn't delete the file. Try again.");
  });
  return null;
}

/** The stored Class Files, for Export (#138): never their text. */
export const listClassFiles = (tx: Tx, studentId: string) =>
  tx.select({ id: waFile.id, fileName: waFile.fileName, sizeBytes: waFile.sizeBytes, createdAt: waFile.createdAt }).from(waFile).where(saved(studentId)).orderBy(waFile.createdAt);

/** A 5-minute read link, like an Attachment's. */
export async function classFileUrl(studentId: string, id: string) {
  const [f] = await db.select().from(waFile).where(saved(studentId, id));
  if (!f) throw notFound("File");
  const kind = kindOf(f.fileName)!;
  return readUrl(blobConfig(), `${studentId}/${f.id}`, kind.contentType, contentDisposition(f.fileName, kind.inline));
}

async function readFile(studentId: string, id: string) {
  const [f] = await db.select().from(waFile).where(and(saved(studentId, id), isNotNull(waFile.textEnc)));
  if (!f) throw notFound("File");
  return f;
}

/** The Courses the file names that this Semester doesn't have (#256). */
export async function coursesInFile(studentId: string, id: string, semesterId: string) {
  const f = await readFile(studentId, id);
  const have = await listCourses(studentId, { semesterId });
  return coursesInText(decrypt(f.textEnc!, loadKey()), have.map((c) => c.code));
}

/** Adds the ones the Student ticked. In the current Semester the file is then read again, so their weekly classes come in as usual. */
export async function addCoursesFromFile(studentId: string, id: string, { semesterId, courses }: FoundCoursesAdd) {
  const f = await readFile(studentId, id);
  const [s] = await db.select().from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, semesterId)));
  if (!s) throw notFound("Semester");
  if (s.archivedAt) throw new AppError("CONFLICT", "That Semester is archived. Choose another one.");
  await createCourses(studentId, semesterId, courses);
  let reading = false;
  if (s.isCurrent)
    try {
      await requestReread(studentId, f.inboxMessageId);
      reading = true;
    } catch (e) {
      if (!(e instanceof AppError)) throw e; // deleted in the group, its group unlinked, or reading is off: the Courses are added all the same
    }
  return { added: courses.length, reading };
}
