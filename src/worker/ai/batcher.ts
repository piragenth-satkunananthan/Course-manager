// The AI processor (design §8, file 64): picks batches per group, builds the context, calls the AI, validates, and
// applies everything in one transaction. Message text is decrypted only in memory and never logged.
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { extensionOf } from "@/shared/attachment-kinds";
import { applyOperations } from "@/server/ai/apply-operations";
import { type AiContext, buildContext } from "@/server/ai/context";
import { pgAdapter } from "@/server/data/ai-context";
import { rereadName } from "@/server/data/reread";
import { isHandled, SUPERSEDED, type Validated, validateOutput } from "@/server/ai/validate";
import { decrypt } from "@/server/crypto";
import { db, type Tx } from "@/server/db/client";
import { activityEvent, aiBatch, inboxMessage, unknownCourseMention, user, waFile, waGroup } from "@/server/db/schema";
import { coursesInText, otherCourseRows } from "@/server/domain/class-files";
import { FROM_PHOTO, photoFound } from "@/server/domain/photo-found";
import { looksLikeDeadline } from "@/server/domain/possibly-missed";
import { todayIn } from "@/server/domain/time";
import { log, safeMessage } from "@/server/log";
import type { FileRead, RereadResult } from "@/shared/schemas/activity";
import { raiseAlert } from "@/server/data/alerts";
import { madeFrom, processDeletes, type Reread, supersedeCaptions, undoEditedOriginals, undoForReread } from "./edits";
import { type AiClient, AiFatalError, AiRetryableError, STALE_MS } from "./nim-client";
import { PROMPT_VERSION, repairPrompt, SYSTEM_PROMPT, userPrompt } from "./prompt";

const QUIET_MS = 2 * 60_000;
const OLDEST_MS = 5 * 60_000;
const MAX_BATCH = 10; // a smaller batch keeps the model's thinking, and its answer, well inside MAX_TOKENS (U48)
const BACKOFF_MIN = [1, 5, 15, 60]; // then hourly
const OUTAGE_ALERT_MS = 60 * 60_000;
const PREVIEW = new Error("preview only: rolled back");
// Deletes (revoke rows) never go to the AI: processDeletes handles them.
/** A picture with this many Courses the Student doesn't have is a list of them (#256): kept, where a photo with nothing in it is erased. */
const COURSE_LIST = 3;
const BATCHABLE = inArray(inboxMessage.kind, ["text", "edit"]);

/** Rows stuck in processing (a crash before commit) go back to pending; the rerun creates nothing twice. */
export async function resetStale(now: Date) {
  const stale = db.select({ id: aiBatch.id }).from(aiBatch).where(and(eq(aiBatch.status, "running"), lte(aiBatch.startedAt, new Date(+now - STALE_MS))));
  await db.update(waFile).set({ batchId: null }).where(inArray(waFile.batchId, stale));
  await db
    .update(inboxMessage)
    .set({ status: "pending", processingStartedAt: null })
    .where(and(eq(inboxMessage.status, "processing"), lte(inboxMessage.processingStartedAt, new Date(+now - STALE_MS))));
}

/** At startup, with the lock held, no other worker is mid-batch: what a restart cut off goes back now, not after STALE_MS, as
 * a failed try with its backoff, so a batch that crashes the worker can't run again on every restart (U56). The batch row stays
 * 'running', as after resetStale: marked failed, it would show as the AI's last error and start a run of failures. */
export async function resetAfterRestart(now: Date) {
  const after = (attempts: typeof inboxMessage.attempts | typeof waFile.attempts) =>
    sql`${now.toISOString()}::timestamptz + make_interval(mins => (array[${sql.raw(BACKOFF_MIN.join(","))}])[least(${attempts}, ${BACKOFF_MIN.length - 1}) + 1])`;
  const cut = db.select({ id: aiBatch.id }).from(aiBatch).where(eq(aiBatch.status, "running"));
  await db.update(waFile).set({ batchId: null, attempts: sql`${waFile.attempts} + 1`, nextAttemptAt: after(waFile.attempts) }).where(inArray(waFile.batchId, cut));
  await db
    .update(inboxMessage)
    .set({ status: "pending", processingStartedAt: null, attempts: sql`${inboxMessage.attempts} + 1`, nextAttemptAt: after(inboxMessage.attempts) })
    .where(eq(inboxMessage.status, "processing"));
}

/** Groups ready for a batch: quiet for 2 minutes, or their oldest pending message is 5 minutes old. */
export async function readyGroups(now: Date) {
  const due = or(isNull(inboxMessage.nextAttemptAt), lte(inboxMessage.nextAttemptAt, now));
  const rows = await db
    .select({ groupId: inboxMessage.waGroupId, studentId: inboxMessage.studentId, newest: sql<string>`max(${inboxMessage.receivedAt})`, oldest: sql<string>`min(${inboxMessage.receivedAt})` })
    .from(inboxMessage)
    .innerJoin(user, eq(user.id, inboxMessage.studentId))
    .where(and(eq(inboxMessage.status, "pending"), BATCHABLE, due, eq(user.autoChangesPaused, false)))
    .groupBy(inboxMessage.waGroupId, inboxMessage.studentId);
  return rows.filter((r) => +now - +new Date(r.newest) >= QUIET_MS || +now - +new Date(r.oldest) >= OLDEST_MS);
}

/** Claims up to 30 pending messages of a group (oldest first) with SKIP LOCKED, so two workers never share a row. */
export async function claimBatch(studentId: string, groupId: string, now: Date) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: inboxMessage.id })
      .from(inboxMessage)
      .where(and(eq(inboxMessage.waGroupId, groupId), eq(inboxMessage.status, "pending"), BATCHABLE, or(isNull(inboxMessage.nextAttemptAt), lte(inboxMessage.nextAttemptAt, now))))
      .orderBy(asc(inboxMessage.sentAt))
      .limit(MAX_BATCH)
      .for("update", { skipLocked: true });
    if (!rows.length) return null;
    const [batch] = await tx.insert(aiBatch).values({ studentId, waGroupId: groupId, promptVersion: PROMPT_VERSION, startedAt: now }).returning({ id: aiBatch.id });
    await tx
      .update(inboxMessage)
      .set({ status: "processing", processingStartedAt: now, batchId: batch!.id })
      .where(inArray(inboxMessage.id, rows.map((r) => r.id)));
    return batch!.id;
  });
}

/** The oldest Class File whose text waits for the AI (M4, #134): no quiet wait, it is complete as posted. */
async function claimFile(now: Date) {
  return db.transaction(async (tx) => {
    const [f] = await tx
      .select({ id: waFile.id, studentId: waFile.studentId, messageId: inboxMessage.id, editOf: inboxMessage.editOf, groupId: inboxMessage.waGroupId })
      .from(waFile)
      .innerJoin(inboxMessage, eq(inboxMessage.id, waFile.inboxMessageId))
      .innerJoin(waGroup, eq(waGroup.id, inboxMessage.waGroupId))
      .innerJoin(user, eq(user.id, waFile.studentId))
      .where(and(
        eq(waFile.status, "saved"), eq(waFile.readStatus, "read"), isNull(waFile.batchId), or(isNull(waFile.nextAttemptAt), lte(waFile.nextAttemptAt, now)),
        isNull(inboxMessage.revokedAt), eq(user.readClassFiles, true), eq(user.autoChangesPaused, false),
        // Read from a picture (#140), which `unsure_enc` marks, all of it or some pages: only while its group is switched on, and after its caption.
        or(isNull(waFile.unsureEnc), and(eq(waGroup.readPhotos, true), or(notInArray(inboxMessage.kind, ["text", "edit"]), notInArray(inboxMessage.status, ["pending", "processing"])))),
      ))
      .orderBy(asc(inboxMessage.sentAt))
      .limit(1)
      .for("update", { of: waFile, skipLocked: true });
    if (!f) return null;
    const [batch] = await tx.insert(aiBatch).values({ studentId: f.studentId, waGroupId: f.groupId, promptVersion: PROMPT_VERSION, startedAt: now }).returning({ id: aiBatch.id });
    await tx.update(waFile).set({ batchId: batch!.id }).where(eq(waFile.id, f.id));
    await tx.update(inboxMessage).set({ batchId: batch!.id }).where(eq(inboxMessage.id, f.messageId));
    // Only a caption still to be read is waiting: the message of a file alone is done from the start.
    await tx.update(inboxMessage).set({ status: "processing", processingStartedAt: now }).where(and(eq(inboxMessage.id, f.messageId), eq(inboxMessage.status, "pending")));
    if (f.editOf) await supersedeCaptions(tx, f.studentId, f.editOf, f.messageId);
    return batch!.id;
  });
}

/** Possibly Missed by decision (design §9): the AI said so, or it set aside a message that reads like a deadline. */
const isPossiblyMissed = (decision: string, text: string) => decision === "possibly_missed" || ((decision === "ignored" || decision === "question") && looksLikeDeadline(text));

/** A name without case, spaces and signs: "Machine-Learning" and "Machine Learning" are the same. */
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** One entry per name: a repeat while open appends; a resolved name opens again with the new operations; ignored stays quiet. */
async function recordUnknownCourses(tx: Tx, studentId: string, batchId: string, unknown: Extract<Validated, { ok: true }>["unknownCourses"], batchIds: Set<string>) {
  for (const u of unknown) {
    const key = nameKey(u.name);
    if (!key) continue;
    const ops = u.proposedOperations.map((op) => ({ batchId, op }));
    const first = u.messageIds.find((id) => batchIds.has(id)) ?? null;
    const t = unknownCourseMention; // short, for the case expressions below
    await tx
      .insert(t)
      .values({ studentId, name: u.name.trim(), nameKey: key, firstMessageId: first, pendingOps: ops })
      .onConflictDoUpdate({
        target: [t.studentId, t.nameKey],
        set: {
          pendingOps: sql`case ${t.status} when 'ignored' then ${t.pendingOps} when 'open' then ${t.pendingOps} || excluded.pending_ops else excluded.pending_ops end`,
          firstMessageId: sql`case when ${t.status} in ('added', 'mapped') then excluded.first_message_id else ${t.firstMessageId} end`,
          courseId: sql`case when ${t.status} in ('added', 'mapped') then null else ${t.courseId} end`,
          resolvedAt: sql`case when ${t.status} in ('added', 'mapped') then null else ${t.resolvedAt} end`,
          createdAt: sql`case when ${t.status} in ('added', 'mapped') then now() else ${t.createdAt} end`, // reopened: shown as new
          status: sql`case when ${t.status} = 'ignored' then 'ignored'::unknown_course_status else 'open'::unknown_course_status end`,
        },
      });
  }
}

/** When the group's current run of AI failures began: its first failed batch after the last applied or rejected one,
 * and not before `waitingSince`, so failures of messages that stopped waiting (say, deleted) don't count. */
async function firstFailureSince(groupId: string, waitingSince: Date) {
  const [answered] = await db.select({ at: sql<string | null>`max(${aiBatch.startedAt})` }).from(aiBatch).where(and(eq(aiBatch.waGroupId, groupId), inArray(aiBatch.status, ["applied", "rejected"])));
  const [failed] = await db
    .select({ at: sql<string | null>`min(${aiBatch.startedAt})` })
    .from(aiBatch)
    .where(and(eq(aiBatch.waGroupId, groupId), eq(aiBatch.status, "failed"), gte(aiBatch.startedAt, waitingSince), answered?.at ? sql`${aiBatch.startedAt} > ${answered.at}` : undefined));
  return failed?.at ? new Date(failed.at) : null;
}

/** What came of reading these again (#147), for the chat and the Activity Log. `done` null: it couldn't be read. */
async function reportRereads(tx: Tx, rows: (typeof inboxMessage.$inferSelect)[], done: { batchId: string; undone: Map<string, Reread> } | null) {
  for (const r of rows.filter((x) => x.rereadRequestedAt)) {
    const payload: RereadResult = { messageId: r.id, what: await rereadName(tx, r), ...(done ? { failed: false, made: await madeFrom(tx, r.studentId, r.id, done.batchId), ...done.undone.get(r.id)! } : { failed: true, made: 0, undone: 0, kept: 0 }) };
    await tx.insert(activityEvent).values({ studentId: r.studentId, kind: "message_reread", payload });
    await tx.update(inboxMessage).set({ rereadRequestedAt: null }).where(eq(inboxMessage.id, r.id));
  }
}

/** Runs one claimed batch end to end. Returns what happened, for logs and tests. `startedMs`: the real time `now` was taken,
 * so a backoff counts from the failure, after this and earlier batches of the tick took up to 10 minutes a call (U56). */
export async function runBatch(batchId: string, ai: AiClient, key: Buffer, now: Date, startedMs = Date.now()): Promise<"applied" | "rejected" | "retry"> {
  const [batch] = await db.select().from(aiBatch).where(eq(aiBatch.id, batchId));
  const [file] = await db.select().from(waFile).where(eq(waFile.batchId, batchId)); // a Class File's batch holds only its own message
  const claimed = await db.select().from(inboxMessage).where(eq(inboxMessage.batchId, batchId)).orderBy(asc(inboxMessage.sentAt));
  // A message deleted after it was claimed (say, before a crash) never reaches the AI, nor do edits of it.
  const revokedIds = new Set(claimed.filter((r) => r.revokedAt).map((r) => r.id));
  const editOfIds = claimed.flatMap((r) => (r.editOf ? [r.editOf] : []));
  if (editOfIds.length)
    for (const o of await db.select({ id: inboxMessage.id }).from(inboxMessage).where(and(inArray(inboxMessage.id, editOfIds), isNotNull(inboxMessage.revokedAt)))) revokedIds.add(o.id);
  const skipped = claimed.filter((r) => revokedIds.has(r.id) || (r.editOf && revokedIds.has(r.editOf)));
  if (skipped.length)
    await db.transaction(async (tx) => {
      await reportRereads(tx, skipped, null);
      await tx.update(inboxMessage).set({ status: "done", decision: "ignored", decisionReason: "deleted before it was read", processingStartedAt: null }).where(inArray(inboxMessage.id, skipped.map((r) => r.id)));
    });
  const rows = claimed.filter((r) => !skipped.includes(r));
  if (!rows.length) {
    await db.update(aiBatch).set({ status: "applied", finishedAt: new Date() }).where(eq(aiBatch.id, batchId));
    return "applied";
  }
  const edits = rows.filter((r) => r.kind === "edit");
  const again = rows.filter((r) => r.rereadRequestedAt); // #147
  const undoAgain = async (tx: Tx) => {
    const done = new Map<string, Reread>();
    for (const r of again) done.set(r.id, await undoForReread(tx, r.studentId, r, { withFile: !!file, today: todayIn(now) }));
    return done;
  };
  const originals = rows.filter((r) => r.editOf).map((r) => r.editOf!);
  const originalText = new Map(
    originals.length ? (await db.select().from(inboxMessage).where(inArray(inboxMessage.id, originals))).map((o) => [o.id, o.textEnc ? decrypt(o.textEnc, key) : ""]) : [],
  );
  const [group] = await db.select().from(waGroup).where(eq(waGroup.id, batch!.waGroupId));
  // Beside a file, a caption that was already read alone isn't read twice.
  const isRead = (r: (typeof rows)[number]) => !!file && !file.unsureEnc && !!r.decision;
  const messages: AiContext["messages"] = rows.map((r) => ({
    id: r.id,
    sender: r.senderName,
    sentAt: r.sentAt.toISOString(),
    kind: r.kind === "edit" ? "edit" : "text",
    text: r.textEnc && !isRead(r) ? decrypt(r.textEnc, key) : "",
    editOf: r.editOf && !isRead(r) ? { id: r.editOf, text: originalText.get(r.editOf) ?? "" } : null,
    ...(file ? { file: { name: file.fileName, text: file.textEnc ? decrypt(file.textEnc, key) : "", truncated: file.truncated } } : {}),
  }));
  /** The batch came to nothing for good: the Student is told to check its messages, or its file. */
  const flagUnread = async (tx: Tx) => {
    const ids = rows.map((r) => r.id);
    await reportRereads(tx, rows, null);
    await tx.update(inboxMessage).set({ status: "done", decision: "rejected", possiblyMissed: true, possiblyMissedAt: new Date(), processingStartedAt: null }).where(inArray(inboxMessage.id, ids));
    await tx.insert(activityEvent).values({ studentId: batch!.studentId, kind: "ai_output_rejected", payload: { batchId, messageIds: ids } });
  };
  // An edit first withdraws what its original did, so the AI reads it against the earlier state (design §9). That
  // Undo is only previewed here and rolled back; it commits with the batch's apply, so a rejected batch loses nothing.
  let ctx!: AiContext;
  await db
    .transaction(async (tx) => {
      await undoEditedOriginals(tx, batch!.studentId, edits, { withFile: !!file });
      await undoAgain(tx);
      ctx = await buildContext(pgAdapter(tx, batch!.studentId, batch!.waGroupId, rows.map((r) => r.id), key, now), {
        now,
        linkedTo: group?.linkedCourseId ? { courseId: group.linkedCourseId } : { semester: true },
        messages,
      });
      throw PREVIEW;
    })
    .catch((e) => {
      if (e !== PREVIEW) throw e;
    });

  let tokens = { input: 0, output: 0 };
  const call = async (chat: Parameters<AiClient["complete"]>[0]) => {
    const r = await ai.complete(chat);
    tokens = { input: tokens.input + r.inputTokens, output: tokens.output + r.outputTokens };
    return r.content;
  };
  const ids = rows.map((r) => r.id);
  try {
    const chat = [{ role: "system" as const, content: SYSTEM_PROMPT }, { role: "user" as const, content: userPrompt(ctx) }];
    const first = await call(chat);
    let result = validateOutput(first, ctx);
    // One retry with the validation errors added (design §8), then the batch is rejected.
    if (!result.ok) result = validateOutput(await call([...chat, { role: "assistant", content: first }, { role: "user", content: repairPrompt(result.error) }]), ctx);
    const finished = { finishedAt: new Date(), modelId: ai.model, inputTokens: tokens.input, outputTokens: tokens.output };

    if (!result.ok) {
      const error = result.error;
      await db.transaction(async (tx) => {
        // The validation error can quote the AI output, and so message text: it isn't stored (design §10).
        await flagUnread(tx);
        log.warn("ai output rejected", { batchId, errorLength: error.length });
        await tx.update(aiBatch).set({ ...finished, status: "rejected", error: "output failed validation twice" }).where(eq(aiBatch.id, batchId));
      });
      return "rejected";
    }

    const { decisions, valid, dropped, overflow } = result;
    // A faculty timetable lists dozens of Courses the Student doesn't have: one named only there doesn't count (F6).
    const onlyInFile = (name: string) => letters(messages[0]!.file!.text).includes(letters(name)) && !letters(messages[0]!.text).includes(letters(name));
    const myCodes = ctx.courses.map((c) => c.code);
    const newCourses = file ? coursesInText(messages[0]!.file!.text, myCodes).length : 0;
    const unknownCourses = file ? result.unknownCourses.filter((u) => !onlyInFile(u.name)) : result.unknownCourses;
    // Possibly Missed: operations that couldn't be applied. A repeat or a dismissed item was handled, not missed.
    const superseded = new Set(dropped.filter((d) => d.reason === SUPERSEDED).flatMap((d) => d.messageIds));
    const flagged = new Set([...dropped.filter((d) => !isHandled(d.reason)).flatMap((d) => d.messageIds), ...overflow.flatMap((o) => o.sourceMessageIds)]);
    const textOf = new Map(messages.map((m) => [m.id, m.text]));
    if (file?.unsureEnc) {
      // From a picture (#140): nothing is applied by itself. What was found is listed to check; a photo with nothing in it goes at once (P3, P4).
      const r = rows[0]!;
      const missed = [...valid, ...overflow];
      const decided = decisions.get(r.id);
      const reason = missed.length ? photoFound(missed, ctx) + (file.truncated ? " Only its first part was read." : "") : decided?.decision === "possibly_missed" || flagged.size ? `${FROM_PHOTO}: ${decided?.reason ?? "something could not be read"}` : null;
      await db.transaction(async (tx) => {
        const [kept] = await tx.select({ id: waFile.id }).from(waFile).where(and(eq(waFile.id, file.id), eq(waFile.status, "saved"))).for("update");
        if (reason && kept) await tx.update(inboxMessage).set({ status: "done", decision: "possibly_missed", decisionReason: reason.slice(0, 1_000), possiblyMissed: true, possiblyMissedAt: new Date(), processingStartedAt: null }).where(eq(inboxMessage.id, r.id));
        else {
          // A list of Courses is something found too (#256): kept, so the Student can add theirs from it.
          // Read again, the ones just added count too: one that was forgotten can still be added.
          const list = (r.rereadRequestedAt ? coursesInText(messages[0]!.file!.text, []).length : newCourses) >= COURSE_LIST;
          await tx.update(inboxMessage).set({ status: "done", processingStartedAt: null }).where(eq(inboxMessage.id, r.id));
          if (kept && file.photoEnc && !list) await tx.update(waFile).set({ status: "skipped", textEnc: null, photoEnc: null, unsureEnc: null }).where(eq(waFile.id, file.id));
          // A scanned PDF with nothing in it is listed like any file that changed nothing.
          if (kept && (list || extensionOf(file.fileName) === "pdf"))
            await tx.insert(activityEvent).values({ studentId: batch!.studentId, kind: "file_read", payload: { fileId: file.id, fileName: file.fileName, batchId, otherRows: otherCourseRows(messages[0]!.file!.text, myCodes), newCourses, truncated: file.truncated } satisfies FileRead });
        }
        await reportRereads(tx, rows, null);
        await tx.update(aiBatch).set({ ...finished, status: "applied" }).where(eq(aiBatch.id, batchId));
      });
      return "applied";
    }
    await db.transaction(async (tx) => {
      await undoEditedOriginals(tx, batch!.studentId, edits, { withFile: !!file });
      const undone = await undoAgain(tx);
      await recordUnknownCourses(tx, batch!.studentId, batchId, unknownCourses, new Set(ids));
      const { failed } = await applyOperations(tx, { studentId: batch!.studentId, batchId, operations: valid, sentAt: new Map(rows.map((r) => [r.id, r.sentAt])), modelId: ai.model, promptVersion: PROMPT_VERSION });
      for (const id of failed) flagged.add(id);
      await reportRereads(tx, rows, { batchId, undone });
      for (const r of rows) {
        const d = superseded.has(r.id)
          ? { decision: "superseded" as const, reason: SUPERSEDED }
          : (decisions.get(r.id) ?? { decision: "ignored" as const, reason: "no decision returned" });
        const text = textOf.get(r.id) ?? "";
        const flag = flagged.has(r.id) || isPossiblyMissed(d.decision, text) || (!!file && d.decision === "unknown_course" && !unknownCourses.length && looksLikeDeadline(text));
        // A late file doesn't take back what its caption was flagged for when it was read alone.
        if (file && r.possiblyMissed && !flag) continue;
        await tx
          .update(inboxMessage)
          .set({ status: "done", decision: d.decision, decisionReason: d.reason.slice(0, 300), possiblyMissed: flag, possiblyMissedAt: flag ? new Date() : null, processingStartedAt: null })
          .where(eq(inboxMessage.id, r.id));
      }
      if (file)
        await tx.insert(activityEvent).values({
          studentId: batch!.studentId, kind: "file_read",
          payload: { fileId: file.id, fileName: file.fileName, batchId, otherRows: otherCourseRows(messages[0]!.file!.text, myCodes), newCourses, truncated: file.truncated } satisfies FileRead,
        });
      if (overflow.length) await tx.insert(activityEvent).values({ studentId: batch!.studentId, kind: "ai_overflow", payload: { batchId, applied: valid.length, notApplied: overflow.length } });
      await tx.update(aiBatch).set({ ...finished, status: "applied" }).where(eq(aiBatch.id, batchId));
    });
    if (overflow.length) await raiseAlert(batch!.studentId, "ai_overflow", { batchId, notApplied: overflow.length }, now);
    return "applied";
  } catch (e) {
    if (!(e instanceof AiFatalError || e instanceof AiRetryableError)) {
      // Not the AI: applying failed and rolled back. Retrying would fail the same way, so flag the messages.
      await db.transaction(flagUnread);
      await db.update(aiBatch).set({ status: "failed", finishedAt: new Date(), error: safeMessage(e).slice(0, 300) }).where(eq(aiBatch.id, batchId));
      log.error("applying ai output failed", { batchId, error: e });
      return "rejected";
    }
    // An AI outage never marks messages dead: back to pending, retried later (design §8). A fatal error also stops the loop.
    const attempts = (file ?? rows[0])?.attempts ?? 0;
    const waitMin = e instanceof AiFatalError ? 0 : (BACKOFF_MIN[attempts] ?? 60);
    const retry = { attempts: e instanceof AiFatalError ? attempts : attempts + 1, nextAttemptAt: new Date(+now + (Date.now() - startedMs) + waitMin * 60_000) };
    if (file) await db.update(waFile).set({ batchId: null, ...retry }).where(eq(waFile.id, file.id));
    // A file's message with no caption left to read isn't waiting for anything itself.
    await db.update(inboxMessage).set({ status: file && !messages[0]!.text ? "done" : "pending", processingStartedAt: null, ...retry }).where(inArray(inboxMessage.id, ids));
    await db.update(aiBatch).set({ status: "failed", finishedAt: new Date(), error: (e as Error).message.slice(0, 300) }).where(eq(aiBatch.id, batchId));
    if (e instanceof AiFatalError) throw e;
    log.warn("ai call failed; will retry", { batchId, attempts: attempts + 1, error: (e as Error).message });
    // Failing for over an hour (design §8): since this group's first failed batch after its last one that got an answer,
    // while the group's oldest message still waiting was (a file alone's message is done, so its own rows count too).
    const [oldest] = await db.select({ at: sql<string | null>`min(${inboxMessage.receivedAt})` }).from(inboxMessage).where(and(eq(inboxMessage.waGroupId, batch!.waGroupId), inArray(inboxMessage.status, ["pending", "processing"])));
    const failingSince = await firstFailureSince(batch!.waGroupId, new Date(Math.min(...rows.map((r) => +r.receivedAt), ...(oldest?.at ? [+new Date(oldest.at)] : []))));
    if (failingSince && +now - +failingSince > OUTAGE_ALERT_MS) await raiseAlert(batch!.studentId, "ai_outage", { attempts: attempts + 1 }, now);
    return "retry";
  }
}

/** One AI tick (every 60 s): reset stale rows, handle deletes, then run every ready group. */
export async function aiTick(ai: AiClient, key: Buffer, now = new Date()) {
  const startedMs = Date.now();
  await resetStale(now);
  await processDeletes();
  // Files first, so one that is ready takes its caption along.
  for (let batchId = await claimFile(now); batchId; batchId = await claimFile(now)) await runBatch(batchId, ai, key, now, startedMs);
  for (const g of await readyGroups(now)) {
    const batchId = await claimBatch(g.studentId, g.groupId, now);
    if (batchId) await runBatch(batchId, ai, key, now, startedMs);
  }
}
