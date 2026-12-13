// The file saver (M3, #119, #120; spec #117): PDF and Office files posted in a Course Group become Attachments on the Course's "From WhatsApp"
// Note, one at a time. It runs apart from Ingest, so a failed download never touches messages or reminders. Logs hold
// ids and sizes only, never names.
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { decrypt } from "@/server/crypto";
import { storageUsed, withFilesLock } from "@/server/data/attachments";
import { db } from "@/server/db/client";
import { activityEvent, attachment, course, inboxMessage, note, waFile, waGroup } from "@/server/db/schema";
import { type WorkerStorage, workerFirstBytes, workerPutBlob } from "@/server/files/blob";
import { kindOf, matchesMagic, MAX_TOTAL_BYTES } from "@/server/files/rules";
import { log } from "@/server/log";
import type { WaMedia } from "../whatsapp/classify";

export type Download = (media: WaMedia, size: number) => Promise<Uint8Array<ArrayBuffer>>;
type Deps = { key: Buffer; storage: WorkerStorage; download: Download };
type Row = typeof waFile.$inferSelect;

const BACKOFF_MIN = [1, 10, 60, 360]; // then given up (spec #117)
const FULL_RECHECK_MIN = 10; // our own count only: WhatsApp isn't contacted
const EVERY_MS = 10_000;
/** The file isn't what WhatsApp or its name said: trying again can't help. */
class BadFile extends Error {}

/** The Course's one "From WhatsApp" Note, made on its first file (or again after the Student deleted it). */
async function fromWhatsAppNote(studentId: string, courseId: string) {
  await db.insert(note).values({ studentId, courseId, kind: "from_whatsapp", title: "From WhatsApp" }).onConflictDoNothing();
  const [n] = await db.select({ id: note.id }).from(note).where(and(eq(note.studentId, studentId), eq(note.courseId, courseId), eq(note.kind, "from_whatsapp")));
  return n!.id;
}

async function save(f: Row, { key, storage, download }: Deps): Promise<"saved" | "skipped" | "full"> {
  const noteId = await fromWhatsAppNote(f.studentId, f.courseId);
  const kind = kindOf(f.fileName)!;
  const blobName = `${f.studentId}/${f.id}`;
  const [same] = await db
    .select({ id: attachment.id, status: attachment.status })
    .from(attachment)
    .where(and(eq(attachment.noteId, noteId), eq(attachment.source, "whatsapp"), eq(attachment.contentSha256, f.sha256)));
  if (same && same.id !== f.id) {
    if (same.status === "uploading") throw new Error("the same file is still being saved");
    return "skipped";
  }

  // A crash after the upload leaves the blob without its "ready": use it rather than download again. Only this code
  // writes that blob, and only after checking it.
  const there = same ? await workerFirstBytes(storage, blobName) : null;
  let bytes: Uint8Array<ArrayBuffer> | null = null;
  if (!there) {
    if ((await storageUsed(f.studentId, { except: f.id })) + f.sizeBytes > MAX_TOTAL_BYTES) return "full";
    bytes = await download(JSON.parse(decrypt(f.mediaEnc!, key)) as WaMedia, f.sizeBytes);
    if (bytes.length !== f.sizeBytes) throw new BadFile("size doesn't match");
    if (createHash("sha256").update(bytes).digest("hex") !== f.sha256) throw new BadFile("SHA-256 doesn't match");
    if (!matchesMagic(kind, bytes)) throw new BadFile("not a real file of its kind");
  }
  return withFilesLock(f.studentId, async (tx) => {
    // Gone: its message was deleted for everyone, or its Course deleted, during the download.
    const [still] = await tx.select({ id: waFile.id }).from(waFile).where(eq(waFile.id, f.id));
    if (!still) return "skipped";
    // Saved outside the lock's transaction, before the blob: after a crash, the row still names every blob we could
    // have stored, so it is erased with its Note, Course or account. If one of those is already gone, this fails.
    if (bytes) await db
      .insert(attachment)
      .values({ id: f.id, studentId: f.studentId, noteId, fileName: f.fileName, contentType: kind.contentType, sizeBytes: f.sizeBytes, blobName, source: "whatsapp", contentSha256: f.sha256, inboxMessageId: f.inboxMessageId })
      .onConflictDoNothing();
    if (bytes) await workerPutBlob(storage, blobName, bytes, kind.contentType);
    const [ready] = await tx.update(attachment).set({ status: "ready" }).where(eq(attachment.id, f.id)).returning({ id: attachment.id });
    if (!ready) throw new Error("the Note was deleted while saving");
    const [c] = await tx.select({ code: course.code }).from(course).where(eq(course.id, f.courseId));
    await tx.insert(activityEvent).values({ studentId: f.studentId, kind: "file_saved", payload: { fileName: f.fileName, courseId: f.courseId, courseCode: c!.code, noteId } });
    await tx.update(waFile).set({ status: "saved", mediaEnc: null, nextAttemptAt: null }).where(eq(waFile.id, f.id));
    return "saved";
  });
}

/** Saves the oldest file that is due. Returns what happened, or null when nothing is waiting. */
export async function saveNext(studentId: string, deps: Deps, now = new Date()): Promise<"saved" | "skipped" | "full" | "retry" | "failed" | null> {
  const [next] = await db
    .select({ f: waFile, revokedAt: inboxMessage.revokedAt, linkedCourseId: waGroup.linkedCourseId })
    .from(waFile)
    .innerJoin(inboxMessage, eq(inboxMessage.id, waFile.inboxMessageId))
    .innerJoin(waGroup, eq(waGroup.id, inboxMessage.waGroupId))
    .where(and(eq(waFile.studentId, studentId), inArray(waFile.status, ["pending", "no_space"]), or(isNull(waFile.nextAttemptAt), lte(waFile.nextAttemptAt, now))))
    .orderBy(asc(waFile.createdAt))
    .limit(1);
  if (!next) return null;
  const { f, revokedAt, linkedCourseId } = next;
  const skip = () => db.update(waFile).set({ status: "skipped", mediaEnc: null, nextAttemptAt: null }).where(eq(waFile.id, f.id));
  /** Not an attempt: the file waits as long as it takes. Told once, with the first file that has to wait. */
  const waitForSpace = () =>
    db.transaction(async (tx) => {
      const waiting = await tx.$count(waFile, and(eq(waFile.studentId, studentId), eq(waFile.status, "no_space")));
      const [row] = await tx.update(waFile).set({ status: "no_space", attempts: f.attempts, nextAttemptAt: new Date(+now + FULL_RECHECK_MIN * 60_000) }).where(eq(waFile.id, f.id)).returning({ id: waFile.id });
      if (row && !waiting) await tx.insert(activityEvent).values({ studentId, kind: "storage_full", payload: {} });
    });
  /** Given up: the Student is told, so they can get it from the group themselves. */
  const giveUp = () =>
    db.transaction(async (tx) => {
      const [row] = await tx.update(waFile).set({ status: "failed", mediaEnc: null, nextAttemptAt: null }).where(eq(waFile.id, f.id)).returning({ id: waFile.id });
      if (row) await tx.insert(activityEvent).values({ studentId, kind: "file_failed", payload: { fileName: f.fileName } }); // no row: its Course was deleted
      return "failed" as const;
    });
  // Deleted for everyone before it was downloaded (D6), or the group was unlinked or moved to another Course meanwhile.
  if (revokedAt || linkedCourseId !== f.courseId) {
    await skip();
    return "skipped";
  }
  // Counted before the attempt: if a file ever ends the worker, it waits its turn and is given up like any other.
  if (f.attempts > BACKOFF_MIN.length) return giveUp();
  const wait = BACKOFF_MIN[f.attempts];
  await db.update(waFile).set({ attempts: f.attempts + 1, nextAttemptAt: new Date(+now + (wait ?? 0) * 60_000) }).where(eq(waFile.id, f.id));
  try {
    const result = await save(f, deps);
    if (result === "skipped") await skip();
    if (result === "full") await waitForSpace();
    log.info("whatsapp file handled", { fileId: f.id, result, bytes: f.sizeBytes });
    return result;
  } catch (e) {
    const last = e instanceof BadFile || wait === undefined;
    log.warn("whatsapp file not saved", { fileId: f.id, attempts: f.attempts + 1, retryInMinutes: last ? null : wait, error: e });
    return last ? giveUp() : "retry";
  }
}

/** The loop: every 10 seconds while WhatsApp is connected, until nothing is waiting. `download` is null while it isn't. */
export function startFileSaver(studentId: string, o: { key: Buffer; storage: WorkerStorage; download: () => Download | null }) {
  let running = false;
  return setInterval(async () => {
    if (running) return;
    running = true;
    try {
      for (let d = o.download(); d; d = o.download()) if (!(await saveNext(studentId, { key: o.key, storage: o.storage, download: d }))) break;
    } catch (e) {
      log.error("file saver failed", { error: e });
    } finally {
      running = false;
    }
  }, EVERY_MS);
}
