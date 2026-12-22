// Edited and deleted messages (design §9, file 64): both undo the changes a message made, with the system as actor
// and the Undo rule applied. An edit is then processed as a new message; a delete needs no AI call.
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { undoChange } from "@/server/data/activity";
import { db, type Tx } from "@/server/db/client";
import { log } from "@/server/log";
import { activityEvent, assignment, autoChange, autoChangeSource, inboxMessage, onlineClass, sessionChange, user } from "@/server/db/schema";

const STILL_ANNOUNCED = "Another message still announces it";

/** A message and its edits: every row a change from that message can name as a source. */
async function family(tx: Tx, studentId: string, originalId: string) {
  const rows = await tx
    .select({ id: inboxMessage.id })
    .from(inboxMessage)
    .where(and(eq(inboxMessage.studentId, studentId), or(eq(inboxMessage.id, originalId), eq(inboxMessage.editOf, originalId))));
  return new Set(rows.map((r) => r.id));
}

/** Auto Changes not yet undone that name any of `ids` as a source, each with all its sources. */
async function changesFrom(tx: Tx, studentId: string, ids: Set<string>) {
  if (!ids.size) return [];
  // auto_change_source has no student_id: the ids are the Student's own messages, and changes are filtered by Student below.
  const touched = await tx.selectDistinct({ id: autoChangeSource.autoChangeId }).from(autoChangeSource).where(inArray(autoChangeSource.inboxMessageId, [...ids]));
  if (!touched.length) return [];
  const changes = await tx
    .select()
    .from(autoChange)
    .where(and(eq(autoChange.studentId, studentId), inArray(autoChange.id, touched.map((t) => t.id)), isNull(autoChange.undoneAt)))
    .orderBy(autoChange.createdAt)
    .for("update");
  const sources = changes.length ? await tx.select().from(autoChangeSource).where(inArray(autoChangeSource.autoChangeId, changes.map((c) => c.id))) : [];
  return changes.map((c) => ({ change: c, sources: sources.filter((s) => s.autoChangeId === c.id).map((s) => s.inboxMessageId) }));
}

/** Did this batch read a Class File? */
const fromFile = async (tx: Tx, studentId: string, batchId: string) =>
  (await tx.$count(activityEvent, and(eq(activityEvent.studentId, studentId), eq(activityEvent.kind, "file_read"), sql`${activityEvent.payload}->>'batchId' = ${batchId}`))) > 0;

/**
 * Before an edit is processed: undo the changes that came only from its original (or the original's earlier edits),
 * restoring the earlier values and set times. A blocked Undo keeps the change; the edit then applies over it. What a
 * Class File said stays unless the edit is read `withFile` again (#134): the caption alone can't bring it back.
 */
export async function undoEditedOriginals(tx: Tx, studentId: string, edits: { id: string; editOf: string | null }[], { withFile = false } = {}) {
  const batch = new Set(edits.map((e) => e.id));
  for (const originalId of new Set(edits.flatMap((e) => (e.editOf ? [e.editOf] : [])))) {
    const earlier = new Set([...(await family(tx, studentId, originalId))].filter((id) => !batch.has(id)));
    for (const { change, sources } of await changesFrom(tx, studentId, earlier)) {
      if (!sources.every((s) => earlier.has(s))) continue;
      if (!withFile && (await fromFile(tx, studentId, change.batchId))) continue;
      await undoChange(tx, change, "system");
    }
  }
}

export type Reread = { undone: number; kept: number };
/**
 * Before a message or a Class File is read again (#147): undo what it changed, newest first, as for an edit. Left alone:
 * what another message says too, what the Undo rule blocks (the Student changed it since), an Assignment they started or submitted, what its file said when only the
 * message is read, and a class whose day has passed, because the AI only sees classes from today.
 */
export async function undoForReread(tx: Tx, studentId: string, r: { id: string; editOf: string | null }, { withFile, today }: { withFile: boolean; today: string }): Promise<Reread> {
  const own = await family(tx, studentId, r.editOf ?? r.id);
  const found = (await changesFrom(tx, studentId, own)).sort((x, y) => +y.change.createdAt - +x.change.createdAt || y.change.afterVersion - x.change.afterVersion);
  const undone = new Set<string>();
  for (const { change, sources } of found) {
    if (!sources.every((s) => own.has(s)) || (!withFile && (await fromFile(tx, studentId, change.batchId)))) continue;
    if (change.entityType === "assignment" && change.op === "create" && (await tx.$count(assignment, and(eq(assignment.studentId, studentId), eq(assignment.id, change.entityId), ne(assignment.status, "todo"))))) continue;
    if (change.entityType === "session_change") {
      const [c] = await tx.select({ was: sessionChange.originalDate, now: sessionChange.newDate }).from(sessionChange).where(and(eq(sessionChange.studentId, studentId), eq(sessionChange.id, change.entityId)));
      if (c && [c.was, c.now].every((d) => !d || d < today)) continue;
    }
    if (change.entityType === "online_link") {
      const [c] = await tx.select({ date: onlineClass.date }).from(onlineClass).where(and(eq(onlineClass.studentId, studentId), eq(onlineClass.id, change.entityId))); // none for every class's link
      if (c && c.date < today) continue;
    }
    if ((await undoChange(tx, change, "system", undone)).ok) undone.add(change.id);
  }
  return { undone: undone.size, kept: found.length - undone.size };
}

/** How many changes this batch made from this message. */
export const madeFrom = async (tx: Tx, studentId: string, messageId: string, batchId: string) =>
  (await changesFrom(tx, studentId, new Set([messageId]))).filter((c) => c.change.batchId === batchId).length;

/** A delete that was refused (#156): for each change its message made, the Activity Log says once that it was kept, and why. */
export async function noteRefusedDelete(tx: Tx, studentId: string, originalId: string) {
  for (const { change } of await changesFrom(tx, studentId, await family(tx, studentId, originalId))) {
    const said = and(eq(activityEvent.studentId, studentId), eq(activityEvent.kind, "change_kept"), sql`${activityEvent.payload}->>'autoChangeId' = ${change.id}`);
    if ((await tx.select({ id: activityEvent.id }).from(activityEvent).where(said).limit(1)).length) continue;
    await tx.insert(activityEvent).values({ studentId, kind: "change_kept", payload: { autoChangeId: change.id, summary: change.summary, reason: "It couldn't be confirmed that the sender or a group admin deleted it", messageId: originalId } });
  }
}

/** An edited caption takes its Class File over (#134): the captions before it that weren't read yet never will be. */
export const supersedeCaptions = (tx: Tx, studentId: string, originalId: string, editId: string) =>
  tx
    .update(inboxMessage)
    .set({ status: "done", decision: "superseded", decisionReason: "edited before it was read" })
    .where(and(eq(inboxMessage.studentId, studentId), or(eq(inboxMessage.id, originalId), eq(inboxMessage.editOf, originalId)), ne(inboxMessage.id, editId), eq(inboxMessage.status, "pending"), inArray(inboxMessage.kind, ["text", "edit"])));

/** Which of these source messages are deleted: the message itself, or the original an edit belongs to. */
async function deletedOf(tx: Tx, studentId: string, ids: string[]) {
  const mine = (cond: ReturnType<typeof inArray>) => and(eq(inboxMessage.studentId, studentId), cond);
  const rows = await tx.select({ id: inboxMessage.id, revokedAt: inboxMessage.revokedAt, editOf: inboxMessage.editOf }).from(inboxMessage).where(mine(inArray(inboxMessage.id, ids)));
  const originals = rows.flatMap((r) => (r.editOf ? [r.editOf] : []));
  const revokedOriginals = new Set(
    originals.length ? (await tx.select({ id: inboxMessage.id, revokedAt: inboxMessage.revokedAt }).from(inboxMessage).where(mine(inArray(inboxMessage.id, originals)))).filter((o) => o.revokedAt).map((o) => o.id) : [],
  );
  return new Set(rows.filter((r) => r.revokedAt || (r.editOf && revokedOriginals.has(r.editOf))).map((r) => r.id));
}

/**
 * Deletes (pending revoke rows), handled before any batch so a repost that follows is read against the result.
 * A change is undone only when every one of its source messages is deleted and the Undo rule allows it; otherwise an
 * Activity event says why it was kept. A message deleted before the AI read it is skipped.
 */
export async function processDeletes() {
  const revokes = await db
    .select({ id: inboxMessage.id, studentId: inboxMessage.studentId, editOf: inboxMessage.editOf })
    .from(inboxMessage)
    .innerJoin(user, eq(user.id, inboxMessage.studentId))
    .where(and(eq(inboxMessage.kind, "revoke"), eq(inboxMessage.status, "pending"), eq(user.autoChangesPaused, false)))
    .orderBy(inboxMessage.receivedAt);
  for (const r of revokes) {
    // One failing delete is flagged for the Student and can't block the others.
    await withdraw(r).catch(async (e) => {
      log.error("handling a deleted message failed", { messageId: r.id, error: e });
      await db.update(inboxMessage).set({ status: "done", decision: "rejected", possiblyMissed: true, possiblyMissedAt: new Date() }).where(and(eq(inboxMessage.studentId, r.studentId), eq(inboxMessage.id, r.id)));
    });
  }
}

function withdraw(r: { id: string; studentId: string; editOf: string | null }) {
  return db.transaction(async (tx) => {
      let undone = 0;
      if (r.editOf) {
        await tx
          .update(inboxMessage)
          .set({ status: "done", decision: "ignored", decisionReason: "deleted before it was read" })
          .where(and(eq(inboxMessage.studentId, r.studentId), or(eq(inboxMessage.id, r.editOf), eq(inboxMessage.editOf, r.editOf)), eq(inboxMessage.status, "pending"), inArray(inboxMessage.kind, ["text", "edit"])));
        for (const { change, sources } of await changesFrom(tx, r.studentId, await family(tx, r.studentId, r.editOf))) {
          const deleted = await deletedOf(tx, r.studentId, sources);
          const result = sources.every((s) => deleted.has(s)) ? await undoChange(tx, change, "system") : { ok: false as const, reason: STILL_ANNOUNCED };
          if (result.ok) undone++;
          else
            await tx.insert(activityEvent).values({ studentId: r.studentId, kind: "change_kept", payload: { autoChangeId: change.id, summary: change.summary, reason: result.reason, messageId: r.editOf } });
        }
      }
      await tx
        .update(inboxMessage)
        .set({ status: "done", decision: undone ? "applied" : "ignored", decisionReason: undone ? `withdrew ${undone} change(s)` : "nothing to withdraw" })
        .where(and(eq(inboxMessage.studentId, r.studentId), eq(inboxMessage.id, r.id)));
  });
}
