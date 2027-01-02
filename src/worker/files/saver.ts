// The file saver (M3, #119, #120; spec #117): PDF and Office files posted in a Course Group become Attachments on the Course's "From WhatsApp"
// Note, one at a time. A PDF, Word or Excel file from the Class Group (M4, #134, #135) is stored and its text read for the AI instead. It runs apart from Ingest, so a failed download never touches messages or reminders. Logs hold
// ids and sizes only, never names.
import { createHash } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or, sql, sum } from "drizzle-orm";
import { decrypt, encrypt } from "@/server/crypto";
import { storageUsed, withFilesLock } from "@/server/data/attachments";
import { db, type Tx } from "@/server/db/client";
import { activityEvent, aiBatch, attachment, course, inboxMessage, note, user, waFile, waGroup } from "@/server/db/schema";
import { type WorkerStorage, workerFirstBytes, workerPutBlob } from "@/server/files/blob";
import { extensionOf, kindOf, matchesMagic, MAX_TOTAL_BYTES } from "@/server/files/rules";
import { log } from "@/server/log";
import type { WaMedia } from "../whatsapp/classify";
import { readNextLectureFile } from "./lecture-files";
import { readFile } from "./read-file";
import { MAX_CHARS, PhotoRefused, photoReader, type PhotoText, type ReadPhoto } from "./read-photo";

export type Download = (media: WaMedia, size: number) => Promise<Uint8Array<ArrayBuffer>>;
type Deps = { key: Buffer; storage: WorkerStorage; download: Download; readPhoto?: ReadPhoto | null };
type Row = typeof waFile.$inferSelect;

const BACKOFF_MIN = [1, 10, 60, 360]; // then given up (spec #117)
const FULL_RECHECK_MIN = 10; // our own count only: WhatsApp isn't contacted
const EVERY_MS = 10_000;
const TRIES_FOR_PAGES = 2; // 11 minutes
/** The file isn't what WhatsApp or its name said: trying again can't help. */
class BadFile extends Error {}

/** The Course's one "From WhatsApp" Note, made on its first file (or again after the Student deleted it). */
async function fromWhatsAppNote(studentId: string, courseId: string) {
  await db.insert(note).values({ studentId, courseId, kind: "from_whatsapp", title: "From WhatsApp" }).onConflictDoNothing();
  const [n] = await db.select({ id: note.id }).from(note).where(and(eq(note.studentId, studentId), eq(note.courseId, courseId), eq(note.kind, "from_whatsapp")));
  return n!.id;
}

/** The file from WhatsApp, checked against what its message said it is. */
async function fetchFile(f: Row, { key, download }: Deps) {
  const bytes = await download(JSON.parse(decrypt(f.mediaEnc!, key)) as WaMedia, f.sizeBytes);
  if (bytes.length !== f.sizeBytes) throw new BadFile("size doesn't match");
  if (createHash("sha256").update(bytes).digest("hex") !== f.sha256) throw new BadFile("SHA-256 doesn't match");
  // With a password, a .docx or .xlsx is written in the old Office format: a Class File is then kept as one that can't be read.
  const locked = !f.courseId && matchesMagic(kindOf("locked.doc")!, bytes);
  if (!matchesMagic(kindOf(f.fileName)!, bytes) && !locked) throw new BadFile("not a real file of its kind");
  return bytes;
}
const isFull = async (f: Row) => (await storageUsed(f.studentId, { except: f.id })) + f.sizeBytes > MAX_TOTAL_BYTES;

const readsPhotos = async (f: Row) => {
  const [g] = await db.select({ on: waGroup.readPhotos }).from(waGroup).innerJoin(inboxMessage, eq(inboxMessage.waGroupId, waGroup.id)).where(eq(inboxMessage.id, f.inboxMessageId));
  return !!g?.on;
};

/** A caption held for its Class File goes to the AI by itself now. */
const releaseCaption = (tx: Tx | typeof db, f: Row) => tx.update(inboxMessage).set({ nextAttemptAt: null }).where(and(eq(inboxMessage.id, f.inboxMessageId), eq(inboxMessage.status, "pending")));

const PAGES_A_FILE = 2; // all that the free plan reads at a time
const PAGES_A_MONTH = 450; // of the 500 that are free (P5)
/** A picture's text, from Azure (#140). Null: it can't be read, or the month's free pages are used up. */
async function readPicture(f: Row, bytes: Uint8Array<ArrayBuffer>, readPhoto: Deps["readPhoto"], only?: number[]): Promise<PhotoText | null> {
  if (!readPhoto) return null;
  const [used] = await db.select({ pages: sum(waFile.ocrPages).mapWith(Number) }).from(waFile).where(gte(waFile.ocrAt, sql`date_trunc('month', now(), 'UTC')`));
  if ((used?.pages ?? 0) >= PAGES_A_MONTH) return null;
  try {
    const read = await (only ? readPhoto(bytes, only) : readPhoto(bytes));
    await db.update(waFile).set({ ocrAt: new Date(), ocrPages: read.pages }).where(eq(waFile.id, f.id)); // counted even if it is skipped below
    return read;
  } catch (e) {
    if (!(e instanceof PhotoRefused)) throw e; // tried again later
    log.warn("photo not read", { fileId: f.id, error: e });
    return null;
  }
}

/** Photos the AI found something in are stored; until then they are only in the database, encrypted. */
export async function storePhotos(studentId: string, { key, storage }: Pick<Deps, "key" | "storage">) {
  // Its group was switched off before the AI read it: it isn't kept at all. (One deleted for everyone is erased in ingest.ts.)
  const off = db.select({ id: inboxMessage.id }).from(inboxMessage).innerJoin(waGroup, eq(waGroup.id, inboxMessage.waGroupId)).where(and(eq(inboxMessage.studentId, studentId), eq(waGroup.readPhotos, false)));
  await db.update(waFile).set({ status: "skipped", photoEnc: null, unsureEnc: null, textEnc: null }).where(and(eq(waFile.studentId, studentId), isNotNull(waFile.photoEnc), isNull(waFile.batchId), inArray(waFile.inboxMessageId, off)));
  const due = await db.select({ f: waFile }).from(waFile).innerJoin(aiBatch, eq(aiBatch.id, waFile.batchId)).where(and(eq(waFile.studentId, studentId), isNotNull(waFile.photoEnc), isNotNull(aiBatch.finishedAt))).limit(5);
  for (const { f } of due)
    await withFilesLock(studentId, async (tx) => {
      const [still] = await tx.select({ photo: waFile.photoEnc }).from(waFile).where(and(eq(waFile.id, f.id), isNotNull(waFile.photoEnc))).for("update");
      if (!still) return; // erased meanwhile
      const blobName = `${studentId}/${f.id}`;
      if (!(await workerFirstBytes(storage, blobName))) await workerPutBlob(storage, blobName, new Uint8Array(Buffer.from(decrypt(still.photo!, key), "base64")), kindOf(f.fileName)!.contentType);
      await tx.update(waFile).set({ photoEnc: null }).where(eq(waFile.id, f.id));
    });
}

/** A Class File (M4, #134): stored, and its text kept encrypted for the AI's next round. */
async function saveClassFile(f: Row, deps: Deps): Promise<"saved" | "skipped" | "full"> {
  if (await isFull(f)) return "full";
  const bytes = await fetchFile(f, deps);
  const isPhoto = kindOf(f.fileName)!.label === "Photo";
  const own = isPhoto ? { problem: "no_text" as const } : await readFile(bytes, extensionOf(f.fileName));
  const pictures = ("text" in own && own.pictures) || []; // pages of a PDF that also has text (#234)
  const only = pictures.length ? pictures.slice(0, PAGES_A_FILE) : undefined;
  const scan = (only || ("problem" in own && own.problem === "no_text")) && (await readsPhotos(f)); // asked right before it leaves for Azure (P2)
  const seen = scan
    ? await readPicture(f, bytes, deps.readPhoto, only).catch((e) => {
        if (!only || f.attempts < TRIES_FOR_PAGES) throw e;
        return null; // its own text doesn't wait any longer
      })
    : null;
  const nothing = isPhoto && !!seen && !seen.text.trim(); // a picture of no words
  return withFilesLock(f.studentId, async (tx) => {
    // During the download: deleted for everyone, the Semester archived, the group unlinked, or reading switched off.
    const [still] = await tx
      .select({ id: waFile.id, photos: waGroup.readPhotos })
      .from(waFile)
      .innerJoin(inboxMessage, eq(inboxMessage.id, waFile.inboxMessageId))
      .innerJoin(waGroup, and(eq(waGroup.id, inboxMessage.waGroupId), eq(waGroup.linkedSemesterId, inboxMessage.semesterId)))
      .innerJoin(user, and(eq(user.id, waFile.studentId), eq(user.readClassFiles, true)))
      .where(and(eq(waFile.id, f.id), inArray(waFile.status, ["pending", "no_space"]), isNull(inboxMessage.revokedAt)))
      .for("update", { of: waFile });
    if (!still || (isPhoto && !still.photos)) return "skipped";
    const fromPicture = still.photos && seen?.text.trim() ? seen : null;
    const read = !fromPicture ? own
      : "text" in own ? { text: `${own.text.slice(0, MAX_CHARS - fromPicture.text.length)}\n\n${fromPicture.text}`, truncated: own.truncated || fromPicture.truncated }
      : { text: fromPicture.text, truncated: fromPicture.truncated || ("pages" in own && (own.pages ?? 0) > fromPicture.pages) };
    const unread = still.photos && seen ? pictures.slice(PAGES_A_FILE) : pictures;
    if (isPhoto && !("text" in read)) {
      // Not kept: it is still in the group. One without words isn't mentioned either (P4).
      await tx.update(waFile).set({ status: "skipped", mediaEnc: null, nextAttemptAt: null, readStatus: "no_text" }).where(eq(waFile.id, f.id));
      if (!nothing) await tx.insert(activityEvent).values({ studentId: f.studentId, kind: "file_unread", payload: { fileName: f.fileName } });
      await releaseCaption(tx, f);
      return "saved";
    }
    const blobName = `${f.studentId}/${f.id}`;
    // The worker's link can't overwrite: after a crash the checked file may be there already.
    if (!isPhoto && !(await workerFirstBytes(deps.storage, blobName))) await workerPutBlob(deps.storage, blobName, bytes, kindOf(f.fileName)!.contentType);
    const picture = fromPicture && { unsureEnc: encrypt(JSON.stringify(fromPicture.unsure), deps.key), ...(isPhoto && { photoEnc: encrypt(Buffer.from(bytes).toString("base64"), deps.key) }) };
    const result = "text" in read ? { readStatus: "read" as const, textEnc: encrypt(read.text, deps.key), truncated: read.truncated } : { readStatus: read.problem };
    await tx.update(waFile).set({ status: "saved", mediaEnc: null, attempts: 0, nextAttemptAt: null, ...result, ...picture }).where(eq(waFile.id, f.id));
    if (fromPicture || !("text" in read)) await releaseCaption(tx, f); // a picture's caption is read by itself
    if (!("text" in read) || unread.length) {
      await tx.insert(activityEvent).values({ studentId: f.studentId, kind: "file_unread", payload: { fileId: f.id, fileName: f.fileName, ...("text" in read && { pages: unread }) } });
    }
    return "saved";
  });
}

async function save(f: Row & { courseId: string }, deps: Deps): Promise<"saved" | "skipped" | "full"> {
  const { storage } = deps;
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
    if (await isFull(f)) return "full";
    bytes = await fetchFile(f, deps);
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
    .select({ f: waFile, revokedAt: inboxMessage.revokedAt, linkedCourseId: waGroup.linkedCourseId, linkedSemesterId: waGroup.linkedSemesterId, semesterId: inboxMessage.semesterId, reading: user.readClassFiles, photos: waGroup.readPhotos })
    .from(waFile)
    .innerJoin(inboxMessage, eq(inboxMessage.id, waFile.inboxMessageId))
    .innerJoin(waGroup, eq(waGroup.id, inboxMessage.waGroupId))
    .innerJoin(user, eq(user.id, waFile.studentId))
    .where(and(eq(waFile.studentId, studentId), inArray(waFile.status, ["pending", "no_space"]), or(isNull(waFile.nextAttemptAt), lte(waFile.nextAttemptAt, now))))
    .orderBy(asc(waFile.createdAt))
    .limit(1);
  if (!next) return null;
  const { f, revokedAt } = next;
  const courseId = f.courseId;
  const skip = async () => {
    await db.update(waFile).set({ status: "skipped", mediaEnc: null, nextAttemptAt: null }).where(eq(waFile.id, f.id));
    await releaseCaption(db, f);
  };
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
      await releaseCaption(tx, f);
      return "failed" as const;
    });
  // Deleted for everyone before it was downloaded (D6), or the group was unlinked or moved to another Course meanwhile,
  // or reading Class Files, or that group's photos, was switched off.
  const photoOff = kindOf(f.fileName)?.label === "Photo" && !next.photos;
  const wanted = courseId ? next.linkedCourseId === courseId : next.reading && !photoOff && !!next.linkedSemesterId && next.linkedSemesterId === next.semesterId;
  if (revokedAt || !wanted) {
    await skip();
    return "skipped";
  }
  // Counted before the attempt: if a file ever ends the worker, it waits its turn and is given up like any other.
  if (f.attempts > BACKOFF_MIN.length) return giveUp();
  const wait = BACKOFF_MIN[f.attempts];
  await db.update(waFile).set({ attempts: f.attempts + 1, nextAttemptAt: new Date(+now + (wait ?? 0) * 60_000) }).where(eq(waFile.id, f.id));
  try {
    const result = courseId ? await save({ ...f, courseId }, deps) : await saveClassFile(f, deps);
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
  const readPhoto = photoReader();
  return setInterval(async () => {
    if (running) return;
    running = true;
    try {
      for (let d = o.download(); d; d = o.download()) if (!(await saveNext(studentId, { key: o.key, storage: o.storage, download: d, readPhoto }))) break;
      await storePhotos(studentId, o);
      await readNextLectureFile(studentId, o.storage); // one a turn, so a new file from a group never waits long
    } catch (e) {
      log.error("file saver failed", { error: e });
    } finally {
      running = false;
    }
  }, EVERY_MS);
}
