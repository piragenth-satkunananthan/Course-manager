// Runs what the Assistant planned (M5, #145), through the same data functions as the screens, so every check is the same
// and a change counts as the Student's own. Keeps what Undo needs, and the proposals that wait for Apply.
import { and, desc, eq, gt, inArray, isNull, type SQL } from "drizzle-orm";
import { beforeApply, type Planned, type Step } from "@/server/assistant/changes";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db, type Tx } from "@/server/db/client";
import { assignment, assistantAction, assistantProposal, type AssistantUndo, attendance, classSession, entityVersion, exam, sessionChange } from "@/server/db/schema";
import { canUndo } from "@/server/domain/auto-change";
import { AppError, notFound } from "@/server/http/errors";
import { log } from "@/server/log";
import type { AssistantAction, AssistantProposal } from "@/shared/schemas/assistant";
import { createAssignment, createExam, deleteAssignment, deleteExam, setAssignmentStatus, updateAssignment, updateExam } from "./assessments";
import { clearAttendance, putAttendance } from "./attendance";
import { undoWouldBreak } from "./activity";
import { createClassSession, createSessionChange, deleteSessionChange, endClassSession, updateSessionChange } from "./timetable";
import { iso } from "./util";
import { writeEntity } from "./write-entity";

const PROPOSAL_MINUTES = 15;
const TABLES = { assignment, exam, session_change: sessionChange, class_session: classSession } as const;
type Where = { studentId: string; semesterId: string | null; messageId: string };
type DbOrTx = typeof db | Tx;

const version = (entityType: keyof typeof TABLES, r: { id: string; version: number }): AssistantUndo => ({ kind: "version", entityType, entityId: r.id, version: r.version });

/** One step, and how to take it back. */
async function run(studentId: string, s: Step): Promise<AssistantUndo> {
  switch (s.do) {
    case "create_assignment": return version("assignment", await createAssignment(studentId, s.input));
    case "update_assignment": return version("assignment", await updateAssignment(studentId, s.id, { ...s.set, expectedVersion: s.version }));
    case "set_status": await setAssignmentStatus(studentId, s.id, s.to); return { kind: "status", id: s.id, from: s.from, to: s.to };
    case "create_exam": return version("exam", await createExam(studentId, s.input));
    case "update_exam": return version("exam", await updateExam(studentId, s.id, { ...s.set, expectedVersion: s.version }));
    case "delete":
      await { assignment: deleteAssignment, exam: deleteExam, session_change: deleteSessionChange }[s.type](studentId, s.id, s.version);
      return version(s.type, { id: s.id, version: s.version + 1 });
    case "change_class": return version("session_change", await createSessionChange(studentId, s.input));
    case "update_change": return version("session_change", await updateSessionChange(studentId, s.id, { ...s.set, expectedVersion: s.version }));
    case "add_weekly": return version("class_session", await createClassSession(studentId, s.courseId, s.input, s.effectiveFrom));
    case "end_weekly": return version("class_session", await endClassSession(studentId, s.id, s.version, s.until));
    case "mark":
      if (s.to) await putAttendance(studentId, { ...s.key, status: s.to });
      else await clearAttendance(studentId, s.key);
      return { kind: "mark", key: s.key, from: s.from, to: s.to };
  }
}

/**
 * Runs the changes in order and records each. Stops at the first that fails, and says what was done before it.
 * shortcut: the write and its record are two transactions, so a crash between them leaves a change without an Undo here; its own screen still has it.
 */
export async function runChanges(where: Where, changes: Planned[]): Promise<{ done: string[]; problem: string | null }> {
  const done: string[] = [];
  for (const { step, says } of changes) {
    try {
      const undo = await run(where.studentId, step);
      await db.insert(assistantAction).values({ ...where, summary: says, undo });
      done.push(says);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return { done, problem: `${says}: not done. ${e.message}` };
    }
  }
  return { done, problem: null };
}

// ---- Undo ----------------------------------------------------------------------------------

const markWhere = (studentId: string, key: Extract<AssistantUndo, { kind: "mark" }>["key"]) =>
  "classSessionId" in key
    ? and(eq(attendance.studentId, studentId), eq(attendance.classSessionId, key.classSessionId), eq(attendance.occurrenceDate, key.date))
    : and(eq(attendance.studentId, studentId), eq(attendance.sessionChangeId, key.sessionChangeId));

/** The Undo rule, as for Auto Changes: only while nothing has changed the item since. */
async function undoState(x: DbOrTx, a: typeof assistantAction.$inferSelect, lock = false): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (a.undoneAt) return { ok: false, reason: "Already undone" };
  const u = a.undo;
  if (u.kind === "version") {
    const table = TABLES[u.entityType];
    const q = x.select({ version: table.version }).from(table).where(and(eq(table.studentId, a.studentId), eq(table.id, u.entityId)));
    const [row] = await (lock ? q.for("update") : q);
    const [next] = await x.select({ actor: entityVersion.actor }).from(entityVersion).where(and(eq(entityVersion.studentId, a.studentId), eq(entityVersion.entityType, u.entityType), eq(entityVersion.entityId, u.entityId), gt(entityVersion.version, u.version))).orderBy(entityVersion.version).limit(1);
    return canUndo({ undoneAt: null, afterVersion: u.version }, row?.version ?? -1, next?.actor ?? null);
  }
  const [row] = u.kind === "status"
    ? await x.select({ now: assignment.status }).from(assignment).where(and(eq(assignment.studentId, a.studentId), eq(assignment.id, u.id), isNull(assignment.deletedAt)))
    : await x.select({ now: attendance.status }).from(attendance).where(markWhere(a.studentId, u.key));
  return (row?.now ?? null) === u.to ? { ok: true } : { ok: false, reason: "You edited this after the change" };
}

export async function undoAction(studentId: string, id: string): Promise<AssistantAction> {
  const mine = and(eq(assistantAction.studentId, studentId), eq(assistantAction.id, id));
  const after = await db.transaction(async (tx) => {
    const [a] = await tx.select().from(assistantAction).where(mine).for("update");
    if (!a) throw notFound("Change");
    const state = await undoState(tx, a, true);
    if (!state.ok) throw new AppError("UNDO_BLOCKED", state.reason);
    const u = a.undo;
    if (u.kind === "version") {
      const [v] = await tx.select().from(entityVersion).where(and(eq(entityVersion.studentId, studentId), eq(entityVersion.entityType, u.entityType), eq(entityVersion.entityId, u.entityId), eq(entityVersion.version, u.version), inArray(entityVersion.op, ["create", "update", "delete"])));
      if (!v) throw new AppError("UNDO_BLOCKED", "This change can't be undone");
      const op = v.op as "create" | "update" | "delete";
      const blocked = await undoWouldBreak(tx, { studentId, entityType: u.entityType, entityId: u.entityId, op }, v.before);
      if (blocked) throw new AppError("UNDO_BLOCKED", blocked);
      const restore = op === "create" ? { deletedAt: new Date() } : op === "delete" ? { deletedAt: null } : { ...v.before };
      await writeEntity(tx, { studentId, entityType: u.entityType, op: "undo", entityId: u.entityId, restore, restoreFieldSetAt: v.beforeFieldSetAt, actor: "student", setAt: new Date().toISOString() });
    }
    // These two open their own transaction: they touch no row locked here, and a second press waits on the lock above.
    if (u.kind === "status") await setAssignmentStatus(studentId, u.id, u.from as "todo" | "in_progress" | "submitted");
    if (u.kind === "mark") await (u.from ? putAttendance(studentId, { ...u.key, status: u.from as "present" | "absent" | "excused" }) : clearAttendance(studentId, u.key));
    const [row] = await tx.update(assistantAction).set({ undoneAt: new Date() }).where(mine).returning();
    return row!;
  });
  return (await toActions([after]))[0]!;
}

async function toActions(rows: (typeof assistantAction.$inferSelect)[]): Promise<AssistantAction[]> {
  const out: AssistantAction[] = [];
  for (const a of rows) {
    const state = await undoState(db, a);
    out.push({ id: a.id, summary: a.summary, undoneAt: iso(a.undoneAt), canUndo: state.ok, undoBlockedReason: state.ok ? null : state.reason, createdAt: a.createdAt.toISOString() });
  }
  return out;
}
/** For the Activity Log. */
export const listActions = async (where: SQL | undefined, order: SQL[], limit: number) => toActions(await db.select().from(assistantAction).where(where).orderBy(...order).limit(limit));

// ---- Proposals -----------------------------------------------------------------------------

type ProposalRow = typeof assistantProposal.$inferSelect;
const changesOf = (p: ProposalRow) => JSON.parse(decrypt(p.changesEnc, loadKey())) as Planned[];
const tooOld = (p: ProposalRow, now: Date) => +now - +p.createdAt > PROPOSAL_MINUTES * 60_000;

export async function saveProposal(where: Where, changes: Planned[]) {
  await db.insert(assistantProposal).values({ ...where, changesEnc: encrypt(JSON.stringify(changes), loadKey()) });
}

/** Has something changed an item since the step was planned? Creates have nothing to compare. */
async function changedSince(studentId: string, s: Step) {
  if (s.do === "set_status") {
    const [a] = await db.select({ status: assignment.status }).from(assignment).where(and(eq(assignment.studentId, studentId), eq(assignment.id, s.id), isNull(assignment.deletedAt)));
    return a?.status !== s.from;
  }
  if (s.do === "mark") {
    const [m] = await db.select({ status: attendance.status }).from(attendance).where(markWhere(studentId, s.key));
    return (m?.status ?? null) !== s.from;
  }
  if (!("version" in s)) return false;
  const table = TABLES[s.do === "delete" ? s.type : s.do === "update_assignment" ? "assignment" : s.do === "update_exam" ? "exam" : s.do === "update_change" ? "session_change" : "class_session"];
  const [row] = await db.select({ version: table.version }).from(table).where(and(eq(table.studentId, studentId), eq(table.id, s.id), isNull(table.deletedAt)));
  return row?.version !== s.version;
}

/** Apply, pressed by the Student: the saved steps run as they are; the AI isn't asked again. */
export async function applyProposal(studentId: string, id: string, now = new Date()): Promise<{ messageId: string; problem: string | null }> {
  const mine = and(eq(assistantProposal.studentId, studentId), eq(assistantProposal.id, id));
  const [p] = await db.select().from(assistantProposal).where(mine);
  if (!p) throw notFound("Proposal");
  const close = async (status: "applied" | "expired") => (await db.update(assistantProposal).set({ status }).where(and(mine, eq(assistantProposal.status, "open"))).returning({ id: assistantProposal.id })).length > 0;
  if (p.status !== "open") throw new AppError("CONFLICT", p.status === "applied" ? "This was already applied." : "This can't be applied any more. Ask again.");
  if (tooOld(p, now)) {
    await close("expired");
    throw new AppError("CONFLICT", "This is more than 15 minutes old. Ask again.");
  }
  const changes = changesOf(p);
  for (const c of changes)
    if (await changedSince(studentId, c.step)) {
      await close("expired");
      throw new AppError("CONFLICT", "Something in it changed meanwhile, so nothing was done. Ask again.");
    }
  if (!(await close("applied"))) throw new AppError("CONFLICT", "This was already applied."); // two presses at once
  const r = await runChanges({ studentId, semesterId: p.semesterId, messageId: p.messageId }, changes);
  log.info("assistant proposal applied", { changes: changes.length, done: r.done.length });
  return { messageId: p.messageId, problem: r.problem };
}

export async function cancelProposal(studentId: string, id: string) {
  const done = await db.update(assistantProposal).set({ status: "cancelled" }).where(and(eq(assistantProposal.studentId, studentId), eq(assistantProposal.id, id), eq(assistantProposal.status, "open"))).returning({ messageId: assistantProposal.messageId });
  if (!done.length) throw notFound("Proposal");
  return done[0]!.messageId;
}

/** What each of these answers did and still proposes, as it stands now. */
export async function cardsFor(studentId: string, messageIds: string[], now = new Date()) {
  const actions = new Map<string, AssistantAction[]>(), proposals = new Map<string, AssistantProposal>();
  if (messageIds.length) {
    const done = await db.select().from(assistantAction).where(and(eq(assistantAction.studentId, studentId), inArray(assistantAction.messageId, messageIds))).orderBy(assistantAction.createdAt);
    const shown = await toActions(done);
    done.forEach((a, i) => actions.set(a.messageId, [...(actions.get(a.messageId) ?? []), shown[i]!]));
    for (const p of await db.select().from(assistantProposal).where(and(eq(assistantProposal.studentId, studentId), inArray(assistantProposal.messageId, messageIds))).orderBy(desc(assistantProposal.createdAt)))
      proposals.set(p.messageId, { id: p.id, status: p.status === "open" && tooOld(p, now) ? "expired" : p.status, changes: changesOf(p).map(beforeApply) });
  }
  return { actions, proposals };
}
