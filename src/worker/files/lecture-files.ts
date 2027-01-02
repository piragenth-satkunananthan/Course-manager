// Reads the Student's Attachments page by page for the chat's questions (#259), one file a turn. Started by the file
// saver's loop when it has nothing to save, so two files are never read at once and files from groups go first.
import { and, asc, eq, exists, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { db } from "@/server/db/client";
import { attachment, attachmentPage, inboxMessage, user, waFile } from "@/server/db/schema";
import { workerGetBlob, type WorkerStorage } from "@/server/files/blob";
import { extensionOf } from "@/server/files/rules";
import { log } from "@/server/log";
import { type FilePages, readPages } from "./read-file";

const MAX_TRIES = 3; // a file that ends the worker, or storage that doesn't answer
const ROWS_AT_ONCE = 50;
const WAIT_FOR_MESSAGES_MS = 10 * 60_000; // not for ever: while Auto Changes are paused, messages stay pending
/** Without what Postgres can't store and the wide gaps of a page's layout, which only cost the AI room. */
const tidy = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").replace(/ {3,}/g, "  ").trim();

/** Returns what came of the next file, or null when nothing is due. */
export async function readNextLectureFile(studentId: string, storage: WorkerStorage, read: (bytes: Uint8Array, ext: string) => Promise<FilePages> = readPages): Promise<"ready" | "partly" | "no" | "retry" | "off" | null> {
  const isOn = exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, studentId), eq(user.askLectureFiles, true))));
  const [next] = await db
    .select({ id: attachment.id, fileName: attachment.fileName, blobName: attachment.blobName, tries: attachment.textAttempts })
    .from(attachment)
    .where(and(eq(attachment.studentId, studentId), eq(attachment.status, "ready"), isNull(attachment.textStatus), lt(attachment.textAttempts, MAX_TRIES), isOn))
    .orderBy(asc(attachment.textAttempts), asc(attachment.createdAt))
    .limit(1);
  if (!next) return null;
  // Messages and Class Files first: both need the same small VM.
  const [busy] = await db.select({ id: inboxMessage.id }).from(inboxMessage).where(and(eq(inboxMessage.studentId, studentId), inArray(inboxMessage.status, ["pending", "processing"]), gt(inboxMessage.sentAt, new Date(Date.now() - WAIT_FOR_MESSAGES_MS)))).limit(1);
  const [saving] = await db.select({ id: waFile.id }).from(waFile).where(and(eq(waFile.studentId, studentId), eq(waFile.status, "pending"), or(isNull(waFile.nextAttemptAt), lt(waFile.nextAttemptAt, new Date())))).limit(1);
  if (busy || saving) return null;

  const last = next.tries + 1 >= MAX_TRIES;
  // Counted first: a file that ends the worker isn't tried for ever. On the last try it is given up beforehand.
  await db.update(attachment).set({ textAttempts: next.tries + 1, ...(last && { textStatus: "no" as const }) }).where(eq(attachment.id, next.id));
  let got: FilePages;
  try {
    const bytes = await workerGetBlob(storage, next.blobName);
    got = bytes ? await read(bytes, extensionOf(next.fileName)) : { problem: "failed" };
  } catch (e) {
    log.warn("lecture file not read", { attachmentId: next.id, tries: next.tries + 1, error: e });
    return last ? "no" : "retry";
  }
  const pages = "problem" in got ? [] : got.pages.map((p) => ({ attachmentId: next.id, studentId, page: p.page, text: tidy(p.text) })).filter((p) => p.text);
  const status = "problem" in got || !pages.length ? "no" : got.truncated ? "partly" : "ready";
  const result = await db.transaction(async (tx) => {
    // The same row the switch changes: turned off meanwhile, nothing is written; turned off later, this is erased.
    const [me] = await tx.select({ on: user.askLectureFiles }).from(user).where(eq(user.id, studentId)).for("share");
    if (!me?.on) return "off" as const;
    const [still] = await tx.update(attachment).set({ textStatus: status }).where(eq(attachment.id, next.id)).returning({ id: attachment.id });
    if (!still) return "off" as const; // deleted meanwhile
    await tx.delete(attachmentPage).where(eq(attachmentPage.attachmentId, next.id));
    for (let i = 0; i < pages.length; i += ROWS_AT_ONCE) await tx.insert(attachmentPage).values(pages.slice(i, i + ROWS_AT_ONCE));
    return status;
  });
  log.info("lecture file read", { attachmentId: next.id, result, pages: pages.length });
  return result;
}
