// Stored WhatsApp messages and Class Files, for the Assistant to find and read again (M5, #147). Only what the app kept:
// messages of linked groups since they were linked, until their Semester is archived. Text is decrypted in memory only.
import { and, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { formatDate, plural } from "@/lib/format";
import { decrypt, loadKey } from "@/server/crypto";
import { db, type Tx } from "@/server/db/client";
import { activityEvent, inboxMessage, user, waFile, waGroup } from "@/server/db/schema";
import { instantToLocal } from "@/server/domain/time";
import { AppError } from "@/server/http/errors";
import type { RereadResult } from "@/shared/schemas/activity";

const NEWEST = 5000; // shortcut: older messages of one Semester aren't searched; a class group sends a few thousand
const when = (at: Date) => {
  const l = instantToLocal(at);
  return `${formatDate(l.date)} ${l.time}`;
};
const label = (r: { sentAt: Date; group: string; fileName: string | null }) => `${r.fileName ? `the file "${r.fileName.slice(0, 60)}"` : "the message"} of ${when(r.sentAt)} in ${r.group}`;

const original = alias(inboxMessage, "original");
export type Stored = { messageId: string; what: string; isFile: boolean; group: string; courseId: string | null; date: string; time: string; sender: string | null; text: string; fileName: string | null; fileText: string; decision: string | null };

/**
 * This Semester's stored messages and Class Files, newest first. An edited message is there once, as it reads now; a
 * deleted one isn't. While "Read files from the Class Group" is off, a file has its name but no text: that goes to the AI.
 */
export async function storedMessages(studentId: string, semesterId: string): Promise<Stored[]> {
  const rows = await db
    .select({ m: inboxMessage, f: waFile, group: waGroup.subject, courseId: waGroup.linkedCourseId, reads: user.readClassFiles })
    .from(inboxMessage)
    .innerJoin(user, eq(user.id, inboxMessage.studentId))
    .leftJoin(original, eq(original.id, inboxMessage.editOf))
    .innerJoin(waGroup, eq(waGroup.id, inboxMessage.waGroupId))
    .leftJoin(waFile, and(eq(waFile.inboxMessageId, inboxMessage.id), isNull(waFile.courseId), eq(waFile.status, "saved"), isNotNull(waFile.textEnc)))
    .where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.semesterId, semesterId), or(eq(inboxMessage.kind, "text"), eq(inboxMessage.kind, "edit"), isNotNull(waFile.id)), or(isNotNull(inboxMessage.textEnc), isNotNull(waFile.id)), isNull(inboxMessage.revokedAt), isNull(original.revokedAt)))
    .orderBy(desc(inboxMessage.sentAt))
    .limit(NEWEST);
  const key = loadKey();
  const edited = new Set<string>(); // originals whose newer wording was already seen
  return rows.flatMap(({ m, f, group, courseId, reads }) => {
    const first = m.editOf ?? m.id;
    if (edited.has(first)) return [];
    if (m.editOf) edited.add(first);
    const at = instantToLocal(m.sentAt);
    return [{
      messageId: m.id, what: label({ sentAt: m.sentAt, group, fileName: f?.fileName ?? null }), isFile: !!f, group, courseId, date: at.date, time: at.time, sender: m.senderName,
      text: m.textEnc ? decrypt(m.textEnc, key) : "", fileName: f?.fileName ?? null, fileText: f?.textEnc && reads ? decrypt(f.textEnc, key) : "", decision: m.decision,
    }];
  });
}

/** Sends a stored message, or a Class File with its caption, back to the AI. Its earlier changes are undone only when the new reading applies (src/worker/ai/edits.ts). */
export async function requestReread(studentId: string, messageId: string, now = new Date()) {
  await db.transaction(async (tx) => {
    const mine = and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.id, messageId));
    const [m] = await tx.select().from(inboxMessage).where(mine).for("update");
    const [f] = await tx.select().from(waFile).where(and(eq(waFile.studentId, studentId), eq(waFile.inboxMessageId, messageId), isNull(waFile.courseId), eq(waFile.status, "saved"), isNotNull(waFile.textEnc)));
    if (!m || (!m.textEnc && !f)) throw new AppError("NOT_FOUND", "The app doesn't have it any more, so it can't be read again.");
    const [first] = m.editOf ? await tx.select({ revokedAt: inboxMessage.revokedAt }).from(inboxMessage).where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.id, m.editOf))) : [];
    if (m.revokedAt || first?.revokedAt) throw new AppError("CONFLICT", "It was deleted in the group, so it can't be read again.");
    if (m.status !== "done" || (f && f.batchId === null && f.readStatus === "read")) throw new AppError("CONFLICT", "It is still waiting to be read.");
    const [group] = await tx.select().from(waGroup).where(and(eq(waGroup.studentId, studentId), eq(waGroup.id, m.waGroupId)));
    if (!group?.linkedCourseId && !group?.linkedSemesterId) throw new AppError("CONFLICT", "Its group isn't linked any more. Link it in Settings → WhatsApp first.");
    const [u] = await tx.select({ reads: user.readClassFiles }).from(user).where(eq(user.id, studentId));
    if (f && !u!.reads) throw new AppError("CONFLICT", "Reading files from the Class Group is off. It is switched on in Settings → WhatsApp.");
    await tx.update(inboxMessage).set({ status: "pending", decision: null, decisionReason: null, possiblyMissed: false, attempts: 0, nextAttemptAt: null, rereadRequestedAt: now }).where(mine);
    if (f) await tx.update(waFile).set({ batchId: null, attempts: 0, nextAttemptAt: null }).where(and(eq(waFile.studentId, studentId), eq(waFile.id, f.id)));
  });
}

/** What to call it in the Activity Log and the chat. */
export async function rereadName(tx: Tx, m: typeof inboxMessage.$inferSelect) {
  const [g] = await tx.select({ subject: waGroup.subject }).from(waGroup).where(and(eq(waGroup.studentId, m.studentId), eq(waGroup.id, m.waGroupId)));
  const [f] = await tx.select({ fileName: waFile.fileName }).from(waFile).where(and(eq(waFile.studentId, m.studentId), eq(waFile.inboxMessageId, m.id), isNull(waFile.courseId), isNotNull(waFile.textEnc)));
  return label({ sentAt: m.sentAt, group: g!.subject, fileName: f?.fileName ?? null });
}

/** One sentence on what came of it; the same in the chat and the Activity Log. */
export function rereadSays(r: RereadResult) {
  if (r.failed) return "It couldn't be read. Check it yourself.";
  const kept = r.kept ? ` ${plural(r.kept, "earlier change was", "earlier changes were")} left alone.` : "";
  if (!r.undone && !r.made) return `Read again: nothing to change.${kept}`;
  return `Read again: ${plural(r.undone, "earlier change", "earlier changes")} undone, ${plural(r.made, "change", "changes")} made.${kept}`;
}

/** How a requested re-reading stands: null while it waits. */
export async function rereadResult(studentId: string, messageId: string, since: Date): Promise<{ result: string; waiting: boolean }> {
  // The message first: if the reading ends between the two, its event is there.
  const [m] = await db.select({ asked: inboxMessage.rereadRequestedAt, status: inboxMessage.status, paused: user.autoChangesPaused }).from(inboxMessage).innerJoin(user, eq(user.id, inboxMessage.studentId)).where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.id, messageId)));
  const events = await db.select().from(activityEvent).where(and(eq(activityEvent.studentId, studentId), eq(activityEvent.kind, "message_reread"))).orderBy(activityEvent.createdAt);
  const done = events.find((e) => e.createdAt >= since && (e.payload as RereadResult).messageId === messageId);
  if (done) return { result: rereadSays(done.payload as RereadResult), waiting: false };
  if (!m?.asked || m.status === "done") return { result: "It wasn't read: it isn't there any more.", waiting: false };
  return m.paused ? { result: "Waiting: Auto Changes are paused.", waiting: false } : { result: "Waiting for the AI to read it. This usually takes a minute or two.", waiting: true };
}
