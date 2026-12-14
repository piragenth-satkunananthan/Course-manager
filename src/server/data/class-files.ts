// Class Files (M4, #134): files posted in the Class Group, kept in storage and read by the AI.
import { and, eq, isNull } from "drizzle-orm";
import { db, type Tx } from "@/server/db/client";
import { waFile } from "@/server/db/schema";
import { blobConfig, readUrl } from "@/server/files/blob";
import { contentDisposition, kindOf } from "@/server/files/rules";
import { notFound } from "@/server/http/errors";
import { eraseClassFiles, withFilesLock } from "./attachments";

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
