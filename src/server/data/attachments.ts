// Attachments (M2, #57; design M2 Attachments). Upload in three steps: the server writes an "uploading" row and hands
// out a create-only link; the browser sends the file straight to Blob storage; the server checks the first bytes and
// the real size, then marks it ready. Blobs are always deleted before their rows, so no blob is ever left without one.
import { and, count, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, type Tx } from "@/server/db/client";
import { attachment, inboxMessage, note, user, waFile } from "@/server/db/schema";
import { blobConfig, deleteBlob, firstBytes, readUrl, uploadUrl } from "@/server/files/blob";
import { cleanFileName, contentDisposition, extensionOf, fileProblem, kindOf, matchesMagic, MAX_BYTES, MAX_TOTAL_BYTES } from "@/server/files/rules";
import { AppError, notFound } from "@/server/http/errors";
import type { Attachment, AttachmentRequest } from "@/shared/schemas/note";

type Row = typeof attachment.$inferSelect;
export const toAttachment = (r: Row, from: string | null = null): Attachment => ({ id: r.id, noteId: r.noteId, fileName: r.fileName, contentType: r.contentType, sizeBytes: r.sizeBytes, from, createdAt: r.createdAt.toISOString() });
const fileError = (message: string) => new AppError("VALIDATION", message, { fieldErrors: { file: message } });
const mine = (studentId: string, id: string) => and(eq(attachment.studentId, studentId), eq(attachment.id, id));

/** Bytes taken by every Attachment, also those still being added, and every stored Class File (#134); `except` leaves one out. */
export async function storageUsed(studentId: string, { tx = db, except }: { tx?: Tx | typeof db; except?: string } = {}) {
  const [row] = await tx
    .select({ bytes: sql<string>`coalesce(sum(${attachment.sizeBytes}), 0)` })
    .from(attachment)
    .where(and(eq(attachment.studentId, studentId), except ? ne(attachment.id, except) : undefined));
  const [classFiles] = await tx
    .select({ bytes: sql<string>`coalesce(sum(${waFile.sizeBytes}), 0)` })
    .from(waFile)
    .where(and(eq(waFile.studentId, studentId), isNull(waFile.courseId), eq(waFile.status, "saved"), except ? ne(waFile.id, except) : undefined));
  return Number(row!.bytes) + Number(classFiles!.bytes);
}

export async function requestUpload(studentId: string, noteId: string, { fileName, sizeBytes }: AttachmentRequest) {
  const [n] = await db.select({ id: note.id }).from(note).where(and(eq(note.studentId, studentId), eq(note.id, noteId)));
  if (!n) throw notFound("Note");
  const name = cleanFileName(fileName);
  const problem = fileProblem(name, sizeBytes);
  if (problem) throw fileError(problem);
  // A link can't cap what is written through it, so only a few may be live at once (they last 10 minutes). The count
  // and the insert run under a per-Student lock, so parallel requests can't both slip under the cap.
  const id = crypto.randomUUID();
  const blobName = `${studentId}/${id}`; // never the real file name
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`attachment-upload:${studentId}`}))`);
    const [{ live }] = (await tx.select({ live: count() }).from(attachment).where(and(eq(attachment.studentId, studentId), eq(attachment.status, "uploading"), gt(attachment.createdAt, new Date(Date.now() - 10 * 60_000))))) as [{ live: number }];
    if (Number(live) >= 10) throw fileError("Wait for the Attachments being added to finish, then try again.");
    // shortcut: the worker checks on its own, so an upload and a file from a group at the same moment can pass the limit
    // by one file. Azure's free 5 GB leaves room for that.
    if ((await storageUsed(studentId, { tx })) + sizeBytes > MAX_TOTAL_BYTES) throw fileError("Attachments are full (3 GB). Delete some to add more.");
    await tx.insert(attachment).values({ id, studentId, noteId, fileName: name, contentType: kindOf(name)!.contentType, sizeBytes, blobName });
  });
  const { url, expiresAt } = uploadUrl(blobConfig(), blobName);
  return { attachmentId: id, uploadUrl: url, expiresAt: expiresAt.toISOString() };
}

/**
 * Checks the uploaded blob: missing → a field error, the row stays; wrong size or bytes → the blob is deleted but the
 * row stays "uploading" (hidden), because its create-only link may still be used: a blob written again through it is
 * then still erased with its Note, Course or account.
 */
export async function completeUpload(studentId: string, id: string) {
  const [row] = await db.select().from(attachment).where(mine(studentId, id));
  if (!row) throw notFound("Attachment");
  if (row.status === "ready") return toAttachment(row);
  const cfg = blobConfig();
  const got = await firstBytes(cfg, row.blobName);
  if (!got) throw fileError("Couldn't add the Attachment. Check your connection and try again.");
  const kind = kindOf(row.fileName)!;
  const problem =
    got.size > MAX_BYTES ? "Attachments must be 20 MB or smaller"
    : got.size !== row.sizeBytes ? "The file changed while it was being added. Try again."
    : !matchesMagic(kind, got.bytes) ? `This file isn't a real ${kind.label === "Photo" ? extensionOf(row.fileName).toUpperCase() : kind.label} file`
    : null;
  if (problem) {
    await deleteBlob(cfg, row.blobName);
    throw fileError(problem);
  }
  const [ready] = await db.update(attachment).set({ status: "ready" }).where(mine(studentId, id)).returning();
  return toAttachment(ready!);
}

/** A 5-minute read link with our own content type and a download name that survives Tamil, Sinhala and quotes. */
export async function attachmentFileUrl(studentId: string, id: string) {
  const [row] = await db.select().from(attachment).where(and(mine(studentId, id), eq(attachment.status, "ready")));
  if (!row) throw notFound("Attachment");
  return readUrl(blobConfig(), row.blobName, row.contentType, contentDisposition(row.fileName, kindOf(row.fileName)?.inline ?? false));
}

export async function deleteAttachment(studentId: string, id: string) {
  const [row] = await db.select({ blobName: attachment.blobName }).from(attachment).where(mine(studentId, id));
  if (!row) throw notFound("Attachment");
  await deleteBlobsOrThrow([row.blobName], "Couldn't delete the Attachment. Try again.");
  // shortcut: the upload link lives 10 minutes, so a blob re-written through it right after this delete has no row and
  // isn't erased later; only the Student holds the link. Add a sweep by prefix if Attachments ever get shared links.
  await db.delete(attachment).where(mine(studentId, id));
  return null;
}

/** Ready Attachments of a Note, oldest first. */
export async function listAttachments(studentId: string, noteId: string) {
  const rows = await db
    .select({ a: attachment, from: inboxMessage.senderName, asks: user.askLectureFiles })
    .from(attachment)
    .innerJoin(user, eq(user.id, attachment.studentId))
    .leftJoin(inboxMessage, eq(inboxMessage.id, attachment.inboxMessageId))
    .where(and(eq(attachment.studentId, studentId), eq(attachment.noteId, noteId), eq(attachment.status, "ready")))
    .orderBy(attachment.createdAt);
  return rows.map((r) => ({ ...toAttachment(r.a, r.from), ...(r.asks && { questions: r.a.textStatus ?? ("waiting" as const) }) }));
}

/**
 * Erasing files (with a Note, Course or account) and the worker's upload (#119) never overlap: otherwise a file uploaded
 * just after its row was erased would stay in storage with nothing pointing to it.
 */
export const withFilesLock = <T>(studentId: string, fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`attachment-files:${studentId}`}))`);
    return fn(tx);
  });

/**
 * Call inside withFilesLock, and delete the rows in the same transaction.
 * Deletes the blobs of every Attachment (any status) matching `where`, 4 at a time, before the caller deletes the rows
 * (directly, or by cascade from a Note, Course or account). "all" takes the Class Files too. Throws `message` if any
 * blob couldn't be deleted.
 */
export async function eraseAttachmentBlobs(tx: Tx, studentId: string, scope: { noteIds?: string[]; courseId?: string } | "all", message: string) {
  const base = eq(attachment.studentId, studentId);
  const where =
    scope === "all" ? base
    : scope.courseId ? and(base, inArray(attachment.noteId, tx.select({ id: note.id }).from(note).where(and(eq(note.studentId, studentId), eq(note.courseId, scope.courseId)))))
    : and(base, inArray(attachment.noteId, scope.noteIds ?? []));
  const rows = await tx.select({ blobName: attachment.blobName }).from(attachment).where(where);
  await deleteBlobsOrThrow(rows.map((r) => r.blobName), message);
  if (scope === "all") await eraseClassFiles(tx, studentId, {}, message);
}

/**
 * Class Files (#134), all, one Semester's or one (#138): their blobs and text go, whatever their status (a crash can leave a blob
 * before "saved"). The rows stay, so the Activity Log still knows which changes came from a file. Call inside withFilesLock.
 */
export async function eraseClassFiles(tx: Tx, studentId: string, { semesterId, id }: { semesterId?: string; id?: string }, message: string) {
  const where = and(
    eq(waFile.studentId, studentId), isNull(waFile.courseId), id ? eq(waFile.id, id) : undefined,
    semesterId ? inArray(waFile.inboxMessageId, tx.select({ id: inboxMessage.id }).from(inboxMessage).where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.semesterId, semesterId)))) : undefined,
  );
  const rows = await tx.update(waFile).set({ status: "skipped", textEnc: null, mediaEnc: null, photoEnc: null, unsureEnc: null, nextAttemptAt: null }).where(where).returning({ id: waFile.id });
  await deleteBlobsOrThrow(rows.map((r) => `${studentId}/${r.id}`), message);
}

async function deleteBlobsOrThrow(names: string[], message: string) {
  if (!names.length) return; // no storage needed (and none configured in older tests)
  const cfg = blobConfig();
  let failed = false;
  for (let i = 0; i < names.length; i += 4) {
    const results = await Promise.allSettled(names.slice(i, i + 4).map((n) => deleteBlob(cfg, n)));
    failed ||= results.some((r) => r.status === "rejected");
  }
  if (failed) throw new AppError("INTERNAL", message);
}
