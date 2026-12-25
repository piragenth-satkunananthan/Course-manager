// Message intake (design file 63). Only linked groups; the Student's own messages are ignored; text is encrypted
// and never logged. Duplicates are skipped, so offline redelivery is harmless.
import { jidNormalizedUser, type WASocket } from "baileys";
import { attachmentKind } from "@/shared/attachment-kinds";
import { and, arrayOverlaps, eq, inArray, isNotNull, isNull, like, ne, or, sql } from "drizzle-orm";
import { FROM_PHOTO } from "@/server/domain/photo-found";
import { alias } from "drizzle-orm/pg-core";
import { encrypt, senderHash } from "@/server/crypto";
import { db, type Tx } from "@/server/db/client";
import { activityEvent, course, inboxMessage, semester, user, waFile, waGroup, waSession } from "@/server/db/schema";
import { log } from "@/server/log";
import { noteRefusedDelete, supersedeCaptions } from "../ai/edits";
import { classify, type WaRecord } from "./classify";

const CAPTION_WAIT_MS = 15 * 60_000;
// A saved file's tries are the AI's, and start again; a file still to be downloaded keeps its place in the saver's queue.
const RETRY_NOW = {
  attempts: sql`case when ${waFile.status} = 'saved' then 0 else ${waFile.attempts} end`,
  nextAttemptAt: sql`case when ${waFile.status} = 'saved' then null else ${waFile.nextAttemptAt} end`,
};

/** Why a row is empty: the same message, sent again and readable, takes its place. */
const UNDECRYPTABLE = "undecryptable";
const UNREAD_EDIT = "This message was edited, but the new text can't be read here. Check it in WhatsApp.";

const REFUSED_EDIT = "This came as an edit of someone else's message, so nothing was changed. Check it in WhatsApp.";
const ADMINS_MS = 10_000; // long enough that a burst of deletes asks once; short, because a new admin is not in an old list

/** What only the connection knows about people. `admins` asks WhatsApp; `otherId` finds a person's other id, private or phone number, without asking. */
export type People = { admins: (group: string) => Promise<string[]>; otherId: (id: string) => Promise<string | null> };

type MessageEvent = "messages.upsert" | "messages.update" | "messages.delete";
const isMessageEvent = (event: string): event is MessageEvent => event === "messages.upsert" || event === "messages.update" || event === "messages.delete";

type Linked = { groupId: string; semesterId: string | null; courseId: string | null };

/** A message stored before senders were kept (D4 of #156) has nothing to compare: its edits and deletes are accepted. */
const sameSender = (original: string[] | null, by: string[] | null) => !original || !!by?.some((h) => original.includes(h));

export class Ingest {
  private linked = new Map<string, Linked>();
  private own = new Set<string>();
  private saving: Promise<unknown> = Promise.resolve();
  private people: People | null = null;
  private admins = new Map<string, { at: number; ids: string[] | null }>(); // null: not known

  constructor(
    private readonly studentId: string,
    private readonly key: Buffer,
  ) {}

  /** The linked groups and the Semester each belongs to (directly, or through its Course). */
  async reloadGroups() {
    const rows = await db
      .select({ id: waGroup.id, jid: waGroup.waJid, semesterId: waGroup.linkedSemesterId, courseId: waGroup.linkedCourseId, courseSemesterId: course.semesterId })
      .from(waGroup)
      .leftJoin(course, eq(course.id, waGroup.linkedCourseId))
      .where(and(eq(waGroup.studentId, this.studentId), or(isNotNull(waGroup.linkedCourseId), isNotNull(waGroup.linkedSemesterId))));
    this.linked = new Map(rows.map((r) => [r.jid, { groupId: r.id, semesterId: r.semesterId ?? r.courseSemesterId, courseId: r.courseId }]));
  }

  /** The Student's own JIDs: kept for protocol messages between their devices (design §8). */
  setOwnJids(jids: string[]) {
    this.own = new Set(jids);
  }

  /** For Baileys' shouldIgnoreJid: every chat except linked groups and the Student's own JID is dropped before decryption. */
  shouldIgnoreJid = (jid: string) => !this.linked.has(jid) && !this.own.has(jid);

  /**
   * Takes each message event as Baileys sends it. `ev.on` is too late (#158): while catching up, Baileys' buffer merges
   * an edit or a delete into its message, and drops what it still holds when the connection ends.
   */
  listen(ev: WASocket["ev"], live: () => boolean, people: People) {
    this.people = people;
    this.admins.clear(); // an answer the last connection couldn't get may be had now
    const emit = ev.emit;
    ev.emit = (event, data) => {
      if (isMessageEvent(event) && live()) this.handle(event, data).catch((e) => log.error("ingest failed", { event, error: e }));
      return emit(event, data);
    };
  }

  /** Resolves when everything received so far is stored. */
  saved = () => this.saving;

  /** Reads the event at once, because Baileys changes these objects later, and stores one event after another, in order. */
  async handle(event: MessageEvent, payload: unknown) {
    const records = classify(event, payload, new Set(this.linked.keys()));
    const stored = this.saving.then(() => this.save(records));
    this.saving = stored.catch(() => undefined);
    await stored;
  }

  private async save(records: WaRecord[]) {
    for (const r of records) {
      const group = this.linked.get(r.group);
      if (!group || r.id === "*") continue; // "*": a whole chat cleared on the phone, not a revoke
      const base = { studentId: this.studentId, waGroupId: group.groupId, semesterId: group.semesterId, senderName: r.sender };
      const from = await this.idsOf(r.from);
      const hash = from.length ? from.map((id) => senderHash(id, r.group, this.key)) : null;
      // The sender's phone writes an edit's time. One in the future would win over every later correction.
      const sentAt = new Date(Math.min(r.sentAt ? r.sentAt * 1000 : Infinity, Date.now()));

      if (r.type === "notify" || r.type === "append") {
        await this.store({ ...base, waMessageId: r.id, senderHash: hash, kind: "text", sentAt, textEnc: encrypt(r.text ?? "", this.key) }, r, group);
      } else if (r.type === "other" || r.type === "undecryptable") {
        await this.store({ ...base, waMessageId: r.id, senderHash: hash, kind: "other", sentAt, status: "done", decision: "ignored", decisionReason: r.type === "undecryptable" ? UNDECRYPTABLE : r.contentType ? `no text: ${r.contentType}` : null }, r, group);
      } else if (r.type === "unread_edit") {
        if ((await this.find(group.groupId, r.target!))?.archived) continue;
        // Flagged until its text arrives, which is the next event when Baileys could read it.
        await db
          .insert(inboxMessage)
          .values({ ...base, senderHash: hash, waMessageId: `${r.target}:unread:${r.id}`, kind: "other", sentAt, status: "done", decision: "possibly_missed", decisionReason: UNREAD_EDIT, possiblyMissed: true, possiblyMissedAt: new Date() })
          .onConflictDoNothing();
      } else if (r.type === "edit") {
        const original = await this.find(group.groupId, r.id);
        if (original?.archived) continue;
        const seconds = r.sentAt ?? Math.floor(+sentAt / 1000);
        if (original && !sameSender(original.senderHash, hash)) {
          // Its text is shown, and goes no further: the AI reads only rows of kind text and edit.
          const [refused] = await db
            .insert(inboxMessage)
            .values({ ...base, senderName: null, waMessageId: `${r.id}:refused:${seconds}`, kind: "other", sentAt, textEnc: encrypt(r.text ?? "", this.key), status: "done", decision: "possibly_missed", decisionReason: REFUSED_EDIT, possiblyMissed: true, possiblyMissedAt: new Date() })
            .onConflictDoNothing()
            .returning({ id: inboxMessage.id });
          if (refused && hash) await this.settleUnreadEdits(db, group.groupId, r.id, hash); // listed once, with its text
          continue;
        }
        // An edit is its own row with the edit's time, so its correction wins over the original (§3). It brings no name.
        await db.transaction(async (tx) => {
          const [edit] = await tx
            .insert(inboxMessage)
            .values({ ...base, senderName: original?.senderName ?? null, senderHash: hash, waMessageId: `${r.id}:edit:${seconds}`, kind: "edit", editOf: original?.id ?? null, sentAt, textEnc: encrypt(r.text ?? "", this.key) })
            .onConflictDoNothing()
            .returning({ id: inboxMessage.id });
          if (!edit) return; // sent again: a newer edit may have come since
          if (original) await this.moveFile(tx, original.id, edit.id);
          await this.settleUnreadEdits(tx, group.groupId, r.id);
        });
      } else if (r.type === "revoke") {
        const original = await this.find(group.groupId, r.id);
        if (original?.archived || (!original && r.mine)) continue; // the Student's own messages were never stored
        if (original && !r.mine && !sameSender(original.senderHash, hash) && !(await this.isAdmin(r.group, from))) {
          // Kept apart from the sender's own delete, which may still come.
          await db.transaction(async (tx) => {
            await tx
              .insert(inboxMessage)
              .values({ ...base, senderName: null, waMessageId: `${r.id}:refused:delete`, kind: "other", sentAt, status: "done", decision: "ignored", decisionReason: "deleted by someone else" })
              .onConflictDoNothing();
            await noteRefusedDelete(tx, this.studentId, original.id);
          });
          continue;
        }
        if (original) {
          await db.update(inboxMessage).set({ revokedAt: new Date() }).where(and(eq(inboxMessage.studentId, this.studentId), eq(inboxMessage.id, original.id)));
          // A file not saved yet is dropped; a saved one is the Student's copy and stays (D6 of #117).
          await db.delete(waFile).where(and(inArray(waFile.inboxMessageId, this.versions(original.id)), ne(waFile.status, "saved"), isNotNull(waFile.courseId)));
          // A Class File's row is all that names its blob, which a crash may have left already: kept until that is erased.
          // A photo that isn't stored yet goes too, with its text (#140).
          await db.update(waFile).set({ status: "skipped", mediaEnc: null, nextAttemptAt: null, photoEnc: null, unsureEnc: null, textEnc: null }).where(and(inArray(waFile.inboxMessageId, this.versions(original.id)), or(ne(waFile.status, "saved"), isNotNull(waFile.photoEnc)), isNull(waFile.courseId)));
        }
        await db.insert(inboxMessage).values({ ...base, waMessageId: `${r.id}:revoke`, kind: "revoke", editOf: original?.id ?? null, sentAt }).onConflictDoNothing();
        await this.settleUnreadEdits(db, group.groupId, r.id);
      }
    }
    if (records.length) await db.update(waSession).set({ lastEventAt: new Date() }).where(eq(waSession.studentId, this.studentId));
  }

  /** Both of a person's ids where they can be known, so a message and its edit that name them differently still match. */
  private async idsOf(from: string[]) {
    const other = from.length === 1 && (await this.people?.otherId(from[0]!).catch(() => null));
    return other ? [...from, jidNormalizedUser(other)] : from;
  }

  /** Not known counts as no: the delete is then refused, and the Activity Log says it couldn't be confirmed. */
  private async isAdmin(group: string, from: string[]) {
    let known = this.admins.get(group);
    if (!known || Date.now() - known.at > ADMINS_MS) {
      const ids = await this.people?.admins(group).catch((e) => void log.warn("group admins not known", { error: e }));
      this.admins.set(group, (known = { at: Date.now(), ids: ids?.map((id) => jidNormalizedUser(id)) ?? null }));
    }
    return from.some((id) => known.ids?.includes(id));
  }

  /** The message's newest text is known, or it is deleted: its edits that couldn't be read need no checking any more. With `by`, only that person's. */
  private settleUnreadEdits = (on: typeof db | Tx, groupId: string, waMessageId: string, by?: string[]) =>
    on
      .update(inboxMessage)
      .set({ possiblyMissed: false })
      .where(and(eq(inboxMessage.studentId, this.studentId), eq(inboxMessage.waGroupId, groupId), sql`starts_with(${inboxMessage.waMessageId}, ${`${waMessageId}:unread:`})`, eq(inboxMessage.possiblyMissed, true), by && arrayOverlaps(inboxMessage.senderHash, by)));

  /**
   * A new message and its file, together: a redelivered message adds neither, unless it couldn't be decrypted before
   * and now can. A Course Group's file is saved (M3, #119);
   * a PDF, Word or Excel file in the Class Group is read by the AI (M4, #134, #135), and its caption waits for it, at most 15 minutes.
   */
  private async store(message: typeof inboxMessage.$inferInsert, r: WaRecord, group: Linked) {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(inboxMessage)
        .values(message)
        .onConflictDoUpdate({
          target: [inboxMessage.studentId, inboxMessage.waGroupId, inboxMessage.waMessageId],
          set: { semesterId: sql`excluded.semester_id`, senderHash: sql`coalesce(excluded.sender_hash, ${inboxMessage.senderHash})`, senderName: sql`excluded.sender_name`, kind: sql`excluded.kind`, status: sql`excluded.status`, decision: sql`excluded.decision`, decisionReason: sql`excluded.decision_reason`, textEnc: sql`excluded.text_enc`, receivedAt: sql`excluded.received_at` },
          setWhere: and(eq(inboxMessage.kind, "other"), eq(inboxMessage.decisionReason, UNDECRYPTABLE), isNull(inboxMessage.revokedAt), 
            // Only a copy from the Student's own phone can come without a sender: WhatsApp names one on everything members send.
            sql`(${inboxMessage.senderHash} is null or excluded.sender_hash is null or ${inboxMessage.senderHash} && excluded.sender_hash)`),
        })
        .returning({ id: inboxMessage.id });
      if (!row) return;
      if (!group.courseId) {
        const name = r.file?.name ?? r.tooLarge;
        if (!r.photo && !(name && ["PDF", "Word", "Excel"].includes(attachmentKind(name)!.label))) return;
        const [me] = await tx.select({ on: user.readClassFiles }).from(user).where(eq(user.id, this.studentId));
        if (!me?.on) return;
        // Only from a Class Group the Student switched photos on for (P2). Else only one sent as a file is mentioned, as before.
        const [g] = r.photo ? await tx.select({ on: waGroup.readPhotos }).from(waGroup).where(eq(waGroup.id, group.groupId)) : [];
        const file = r.file ?? (g?.on ? r.photo?.file : undefined);
        if (r.photo && !file && (r.photo.asFile || g?.on)) await tx.insert(activityEvent).values({ studentId: this.studentId, kind: "file_unread", payload: { fileName: r.photo.name } });
        if (r.tooLarge) await tx.insert(activityEvent).values({ studentId: this.studentId, kind: "file_too_large", payload: { fileName: r.tooLarge } });
        if (!file || (await this.isRepeat(tx, file.sha256, group.semesterId))) return;
        await tx.insert(waFile).values({ ...this.fileRow(row.id, file), readStatus: "waiting" });
        // A photo's caption is read by itself, as before: it may be applied, and what is in the photo may not.
        if (message.kind === "text" && !r.photo) await tx.update(inboxMessage).set({ nextAttemptAt: new Date(Date.now() + CAPTION_WAIT_MS) }).where(eq(inboxMessage.id, row.id));
        return;
      }
      if (r.tooLarge) await tx.insert(activityEvent).values({ studentId: this.studentId, kind: "file_too_large", payload: { fileName: r.tooLarge } });
      if (r.file) await tx.insert(waFile).values({ ...this.fileRow(row.id, r.file), courseId: group.courseId });
    });
  }

  /**
   * The same file as one posted before in a Class Group of the Semester (#138): its caption is read, the file isn't.
   * One that never got here (failed, switched off) or whose message was deleted for everyone doesn't count; one the
   * Student erased after it was read does.
   */
  private async isRepeat(tx: Tx, sha256: string, semesterId: string | null) {
    const original = alias(inboxMessage, "original"); // an edited caption takes its file over
    const [same] = await tx
      .select({ id: waFile.id })
      .from(waFile)
      .innerJoin(inboxMessage, eq(inboxMessage.id, waFile.inboxMessageId))
      .leftJoin(original, eq(original.id, inboxMessage.editOf))
      .where(and(
        eq(waFile.studentId, this.studentId), isNull(waFile.courseId), eq(waFile.sha256, sha256), semesterId ? eq(inboxMessage.semesterId, semesterId) : undefined,
        or(inArray(waFile.status, ["pending", "no_space", "saved"]), isNotNull(waFile.batchId)), isNull(inboxMessage.revokedAt), isNull(original.revokedAt),
      ))
      .limit(1);
    return !!same;
  }

  /** A message and its edits. */
  private versions = (originalId: string) =>
    db.select({ id: inboxMessage.id }).from(inboxMessage).where(and(eq(inboxMessage.studentId, this.studentId), or(eq(inboxMessage.id, originalId), eq(inboxMessage.editOf, originalId))));

  /**
   * An edited caption and its Class File are read together, like a new message (#134): the edit takes the file over, and
   * waits for it as the first caption did. What the file changed before is withdrawn when it is read again.
   */
  private async moveFile(tx: Tx, originalId: string, editId: string) {
    const [me] = await tx.select({ on: user.readClassFiles }).from(user).where(eq(user.id, this.studentId));
    if (!me?.on) return;
    const [moved] = await tx
      .update(waFile)
      .set({ inboxMessageId: editId, batchId: null, ...RETRY_NOW })
      .where(and(inArray(waFile.inboxMessageId, this.versions(originalId)), isNull(waFile.courseId), inArray(waFile.readStatus, ["waiting", "read"]), inArray(waFile.status, ["pending", "no_space", "saved"])))
      .returning({ id: waFile.id, ocrAt: waFile.ocrAt });
    if (!moved) return;
    // What a photo was listed for is listed again with the edit, once it is read again (#140).
    if (moved.ocrAt) await tx.update(inboxMessage).set({ possiblyMissed: false }).where(and(inArray(inboxMessage.id, this.versions(originalId)), like(inboxMessage.decisionReason, `${FROM_PHOTO}%`)));
    await tx.update(inboxMessage).set({ nextAttemptAt: new Date(Date.now() + CAPTION_WAIT_MS) }).where(eq(inboxMessage.id, editId));
    await supersedeCaptions(tx, this.studentId, originalId, editId);
  }

  private fileRow(inboxMessageId: string, { name, size, sha256, media }: NonNullable<WaRecord["file"]>) {
    return { studentId: this.studentId, inboxMessageId, fileName: name, sizeBytes: size, sha256, mediaEnc: encrypt(JSON.stringify(media), this.key) };
  }

  private async find(groupId: string, waMessageId: string) {
    const [row] = await db
      .select({ id: inboxMessage.id, senderName: inboxMessage.senderName, senderHash: inboxMessage.senderHash, archived: isNotNull(semester.archivedAt).mapWith(Boolean) })
      .from(inboxMessage)
      .leftJoin(semester, eq(semester.id, inboxMessage.semesterId))
      .where(and(eq(inboxMessage.studentId, this.studentId), eq(inboxMessage.waGroupId, groupId), eq(inboxMessage.waMessageId, waMessageId)));
    return row;
  }
}
