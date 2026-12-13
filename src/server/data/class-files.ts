// Class Files (M4, #134): files posted in the Class Group, kept in storage and read by the AI.
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { waFile } from "@/server/db/schema";
import { blobConfig, readUrl } from "@/server/files/blob";
import { contentDisposition, kindOf } from "@/server/files/rules";
import { notFound } from "@/server/http/errors";

/** A 5-minute read link, like an Attachment's. */
export async function classFileUrl(studentId: string, id: string) {
  const [f] = await db.select().from(waFile).where(and(eq(waFile.studentId, studentId), eq(waFile.id, id), isNull(waFile.courseId), eq(waFile.status, "saved")));
  if (!f) throw notFound("File");
  const kind = kindOf(f.fileName)!;
  return readUrl(blobConfig(), `${studentId}/${f.id}`, kind.contentType, contentDisposition(f.fileName, kind.inline));
}
