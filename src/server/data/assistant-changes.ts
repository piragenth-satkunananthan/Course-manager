// Runs what the Assistant planned (M5, #145), through the same data functions as the screens, so every check is the same
// and a change counts as the Student's own. Keeps what Undo needs, and the proposals that wait for Apply.
import { and, desc, eq, gt, inArray, isNull, type SQL } from "drizzle-orm";
import { beforeApply, type Planned, type Step } from "@/server/assistant/plan";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db, type Tx } from "@/server/db/client";
import { assignment, assistantAction, assistantProposal, type AssistantUndo, attendance, classSession, course, courseNickname, entityVersion, exam, note, semester, semesterOffDay, sessionChange, sessionGroup, waGroup } from "@/server/db/schema";
import { canUndo } from "@/server/domain/auto-change";
import { AppError, notFound } from "@/server/http/errors";
import { log } from "@/server/log";
import type { AssistantAction, AssistantProposal } from "@/shared/schemas/assistant";
import type { AttendanceKey } from "@/shared/schemas/attendance";
import { createAssignment, createExam, deleteAssignment, deleteExam, setAssignmentStatus, updateAssignment, updateExam } from "./assessments";
import { addSteps, findSteps, removeSteps, tickStep } from "./assignment-steps";
import { listAttachments } from "./attachments";
import { clearAttendance, putAttendance } from "./attendance";
import { addNickname, archiveCourse, createCourse, deleteCourse, removeNickname, unarchiveCourse, updateCourse } from "./courses";
import { createNote, deleteNote, updateNote } from "./notes";
import { createOffDay, deleteOffDay } from "./off-days";
import { createSemester, deleteUnusedSemester, semesterInUse, setCurrentSemester, updateSemester } from "./semesters";
import { requestReread, rereadResult } from "./reread";
import { createSessionGroup, deleteSessionGroup } from "./session-groups";
import { getSettings, updateSettings } from "./settings";
import { undoWouldBreak } from "./activity";
import { createClassSession, createSessionChange, deleteSessionChange, endClassSession, updateSessionChange } from "./timetable";
import { iso } from "./util";
import { writeEntity } from "./write-entity";

const PROPOSAL_MINUTES = 15;
const TABLES = { assignment, exam, session_change: sessionChange, class_session: classSession } as const;
type Where = { studentId: string; semesterId: string | null; messageId: string };
type DbOrTx = typeof db | Tx;

const version = (entityType: keyof typeof TABLES, r: { id: string; version: number }): AssistantUndo => ({ kind: "version", entityType, entityId: r.id, version: r.version });
const opposite = (step: Step): AssistantUndo => ({ kind: "step", step });
const NEVER: AssistantUndo = { kind: "never" };

/** One step, and how to take it back. */
async function run(studentId: string, s: Step): Promise<AssistantUndo> {
  switch (s.do) {
    case "create_assignment": return version("assignment", await createAssignment(studentId, s.input));
    case "update_assignment": return version("assignment", await updateAssignment(studentId, s.id, { ...s.set, expectedVersion: s.version }));
    case "set_status": await setAssignmentStatus(studentId, s.id, s.to); return opposite({ ...s, from: s.to, to: s.from });
    case "add_steps": return opposite({ do: "remove_steps", ids: (await addSteps(studentId, s.assignmentId, s.steps)).slice(-s.steps.length).map((x) => x.id) });
    case "remove_steps": await removeSteps(studentId, s.ids); return NEVER;
    case "tick_step": await tickStep(studentId, s.id, s.to); return opposite({ ...s, from: s.to, to: s.from });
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
      return opposite({ ...s, from: s.to, to: s.from });

    case "create_course": {
      const c = await createCourse(studentId, s.input);
      return opposite({ do: "delete_course", id: c.id, code: c.code, unused: true });
    }
    case "update_course": await updateCourse(studentId, s.id, s.set); return opposite({ ...s, set: s.was, was: s.set });
    case "archive_course": await (s.archive ? archiveCourse : unarchiveCourse)(studentId, s.id); return opposite({ ...s, archive: !s.archive });
    case "delete_course": await deleteCourse(studentId, s.id, s.code); return NEVER;
    case "nickname":
      if (s.add) await addNickname(studentId, s.courseId, s.nickname);
      else await removeNickname(studentId, (await nicknameOf(studentId, s))!.id);
      return opposite({ ...s, add: !s.add });
    case "group":
      if (s.add) await createSessionGroup(studentId, s.courseId, { name: s.name });
      else await deleteSessionGroup(studentId, (await groupOf(studentId, s))!.id);
      return opposite({ ...s, add: !s.add });
    case "update_semester": {
      const r = await updateSemester(studentId, s.id, { ...s.set, expectedVersion: s.version });
      return opposite({ ...s, version: r.version, set: s.was, was: s.set });
    }
    case "create_semester": {
      const back = (await currentSemester(studentId))?.id ?? null;
      const made = await createSemester(studentId, s.input);
      if (s.current && !made.isCurrent) await setCurrentSemester(studentId, made.id);
      return opposite({ do: "remove_semester", id: made.id, current: s.current || made.isCurrent, back });
    }
    case "remove_semester":
      if (s.current && s.back) await setCurrentSemester(studentId, s.back); // the Class Group goes back first
      await deleteUnusedSemester(studentId, s.id);
      return NEVER;
    case "set_current": await setCurrentSemester(studentId, s.id); return s.from ? opposite({ ...s, id: s.from, from: s.id }) : NEVER;
    case "off_day":
      if (s.add) await createOffDay(studentId, s.semesterId, { kind: s.kind, date: s.date, name: s.name });
      else await deleteOffDay(studentId, (await offDayOf(studentId, s))!.id);
      return opposite({ ...s, add: !s.add });
    case "create_note": {
      const n = await createNote(studentId, s.courseId, { title: s.title });
      const { version } = s.body ? await updateNote(studentId, n.id, { expectedVersion: n.version, body: s.body }) : n;
      return opposite({ do: "delete_note", id: n.id, version, unused: true });
    }
    case "update_note": {
      const n = await updateNote(studentId, s.id, { ...s.set, expectedVersion: s.version });
      return opposite({ do: "update_note", id: s.id, version: n.version, set: s.was, was: {} });
    }
    case "delete_note": await deleteNote(studentId, s.id); return NEVER;
    case "read_again": await requestReread(studentId, s.messageId); return { kind: "reread", messageId: s.messageId };
    case "settings": await updateSettings(studentId, s.set); return opposite({ ...s, set: s.was, was: s.set });
  }
}

type StepOf<K extends Step["do"]> = Extract<Step, { do: K }>;
const courseOf = async (studentId: string, id: string) => (await db.select().from(course).where(and(eq(course.studentId, studentId), eq(course.id, id))))[0];
const nicknameOf = async (studentId: string, s: StepOf<"nickname">) => (await db.select().from(courseNickname).where(and(eq(courseNickname.studentId, studentId), eq(courseNickname.courseId, s.courseId), eq(courseNickname.nickname, s.nickname))))[0];
const groupOf = async (studentId: string, s: StepOf<"group">) => (await db.select().from(sessionGroup).where(and(eq(sessionGroup.studentId, studentId), eq(sessionGroup.courseId, s.courseId), eq(sessionGroup.name, s.name))))[0];
const offDayOf = async (studentId: string, s: StepOf<"off_day">) =>
  (await db.select().from(semesterOffDay).where(and(eq(semesterOffDay.studentId, studentId), eq(semesterOffDay.semesterId, s.semesterId), eq(semesterOffDay.kind, s.kind), eq(semesterOffDay.date, s.date))))[0];

const currentSemester = async (studentId: string) => (await db.select().from(semester).where(and(eq(semester.studentId, studentId), eq(semester.isCurrent, true))))[0];
const semesterOf = async (studentId: string, id: string) => (await db.select().from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, id))))[0];

/** Is there anything in a Course? Undoing "add" must never delete work the Student did in it since. */
async function courseInUse(studentId: string, id: string) {
  for (const t of [classSession, sessionChange, assignment, exam, note, sessionGroup, courseNickname] as const)
    if ((await db.select({ id: t.id }).from(t).where(and(eq(t.studentId, studentId), eq(t.courseId, id))).limit(1)).length) return true;
  const [practical] = await db.select({ id: course.id }).from(course).where(and(eq(course.studentId, studentId), eq(course.practicalOfCourseId, id))).limit(1);
  const [group] = await db.select({ id: waGroup.id }).from(waGroup).where(and(eq(waGroup.studentId, studentId), eq(waGroup.linkedCourseId, id))).limit(1);
  return !!(practical || group);
}
/** Do these fields still hold what they did? Inside an object (a part of Settings), only the fields named. */
const still = (was: object, now: object): boolean =>
  Object.entries(was).every(([k, v]) => {
    const n = (now as Record<string, unknown>)[k];
    return v && n && typeof v === "object" && !Array.isArray(v) ? still(v, n) : JSON.stringify(v ?? null) === JSON.stringify(n ?? null);
  });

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

const markWhere = (studentId: string, key: AttendanceKey) =>
  "classSessionId" in key
    ? and(eq(attendance.studentId, studentId), eq(attendance.classSessionId, key.classSessionId), eq(attendance.occurrenceDate, key.date))
    : and(eq(attendance.studentId, studentId), eq(attendance.sessionChangeId, key.sessionChangeId));

/** The Undo rule, as for Auto Changes: only while nothing has changed the item since. */
async function undoState(x: DbOrTx, a: typeof assistantAction.$inferSelect, lock = false): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (a.undoneAt) return { ok: false, reason: "Already undone" };
  const u = a.undo;
  if (u.kind === "reread") return { ok: false, reason: "Undo what it changed in the Activity Log" };
  if (u.kind === "never") return { ok: false, reason: "This can't be undone" };
  if (u.kind === "version") {
    const table = TABLES[u.entityType];
    const q = x.select({ version: table.version }).from(table).where(and(eq(table.studentId, a.studentId), eq(table.id, u.entityId)));
    const [row] = await (lock ? q.for("update") : q);
    const [next] = await x.select({ actor: entityVersion.actor }).from(entityVersion).where(and(eq(entityVersion.studentId, a.studentId), eq(entityVersion.entityType, u.entityType), eq(entityVersion.entityId, u.entityId), gt(entityVersion.version, u.version))).orderBy(entityVersion.version).limit(1);
    return canUndo({ undoneAt: null, afterVersion: u.version }, row?.version ?? -1, next?.actor ?? null);
  }
  return (await changedSince(a.studentId, u.step)) ? { ok: false, reason: "You edited this after the change" } : { ok: true };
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
    // A step opens its own transaction: it touches no row locked here, and a second press waits on the lock above.
    if (u.kind === "step") await run(studentId, u.step);
    const [row] = await tx.update(assistantAction).set({ undoneAt: new Date() }).where(mine).returning();
    return row!;
  });
  return (await toActions([after]))[0]!;
}

async function toActions(rows: (typeof assistantAction.$inferSelect)[]): Promise<AssistantAction[]> {
  const out: AssistantAction[] = [];
  for (const a of rows) {
    const state = await undoState(db, a);
    const reread = a.undo.kind === "reread" ? await rereadResult(a.studentId, a.undo.messageId, a.createdAt) : { result: null, waiting: false };
    out.push({ ...reread, id: a.id, summary: a.summary, undoneAt: iso(a.undoneAt), canUndo: state.ok, undoBlockedReason: state.ok ? null : state.reason, createdAt: a.createdAt.toISOString() });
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
  switch (s.do) {
    case "remove_steps": {
      const there = await findSteps(studentId, s.ids);
      return there.length !== s.ids.length || there.some((x) => x.version !== 1);
    }
    case "tick_step": {
      const [x] = await findSteps(studentId, [s.id]);
      return !x || !!x.doneAt !== s.from;
    }
    case "create_assignment": case "add_steps": case "create_exam": case "change_class": case "add_weekly": case "create_course": case "create_semester": case "create_note": case "read_again": return false;
    case "update_course": {
      const c = await courseOf(studentId, s.id);
      return !c || !still(s.was, { ...c, mySessionGroupId: c.sessionGroupId });
    }
    case "archive_course": {
      const c = await courseOf(studentId, s.id);
      return !c || !!c.archivedAt === s.archive;
    }
    case "delete_course": return (await courseOf(studentId, s.id))?.code !== s.code || (!!s.unused && (await courseInUse(studentId, s.id)));
    case "nickname": return !!(await nicknameOf(studentId, s)) === s.add;
    case "group": {
      const g = await groupOf(studentId, s);
      return !!g === s.add || (!!g && (await courseOf(studentId, s.courseId))?.sessionGroupId === g.id);
    }
    case "off_day": {
      const o = await offDayOf(studentId, s);
      return !!o === s.add || (!!o && o.name !== s.name);
    }
    case "update_semester": {
      const [r] = await db.select({ version: semester.version, archivedAt: semester.archivedAt }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, s.id)));
      return r?.version !== s.version || !!r.archivedAt;
    }
    case "remove_semester": {
      const r = await semesterOf(studentId, s.id);
      if (!r || r.version !== 1 || r.archivedAt || r.isCurrent !== s.current || (await semesterInUse(db, studentId, s.id, s.current))) return true;
      return !!s.back && !!(await semesterOf(studentId, s.back))?.archivedAt;
    }
    case "set_current": {
      const to = await semesterOf(studentId, s.id);
      return !to || !!to.archivedAt || ((await currentSemester(studentId))?.id ?? null) !== s.from;
    }
    case "update_note": case "delete_note": {
      const [n] = await db.select({ version: note.version }).from(note).where(and(eq(note.studentId, studentId), eq(note.id, s.id)));
      return n?.version !== s.version || (s.do === "delete_note" && !!s.unused && (await listAttachments(studentId, s.id)).length > 0);
    }
    case "settings": return !still(s.was, await getSettings(studentId));
  }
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
