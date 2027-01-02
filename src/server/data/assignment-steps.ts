// The steps of an Assignment (#264), scoped to the Student. Every change locks the Assignment first, so two tabs can't give
// two steps the same place, and a step can't get a date after a due date that is just moving.
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db, type Tx } from "@/server/db/client";
import { assignment, assignmentStep } from "@/server/db/schema";
import { AppError, invalid, notFound } from "@/server/http/errors";
import { MAX_STEPS, type Step, type StepCreate, type StepUpdate } from "@/shared/schemas/assignment-step";
import { iso } from "./util";

const CHANGED = "These steps just changed. They have been reloaded.";
const dto = (r: typeof assignmentStep.$inferSelect): Step => ({ id: r.id, assignmentId: r.assignmentId, text: r.text, date: r.date, doneAt: iso(r.doneAt), version: r.version });

async function load(dbOrTx: Tx | typeof db, studentId: string, assignmentId: string) {
  const rows = await dbOrTx
    .select()
    .from(assignmentStep)
    .where(and(eq(assignmentStep.studentId, studentId), eq(assignmentStep.assignmentId, assignmentId)))
    .orderBy(asc(assignmentStep.position), asc(assignmentStep.createdAt));
  return rows.map(dto);
}

async function lock(tx: Tx, studentId: string, assignmentId: string) {
  const [a] = await tx
    .select({ dueDate: assignment.dueDate })
    .from(assignment)
    .where(and(eq(assignment.id, assignmentId), eq(assignment.studentId, studentId), isNull(assignment.deletedAt)))
    .for("update");
  if (!a) throw notFound("Assignment");
  return a;
}

function checkDate(date: string | null | undefined, dueDate: string) {
  if (date && date > dueDate) throw invalid("date", "Choose a date on or before the due date");
}

/** A step of this Student whose Assignment isn't deleted, with that Assignment locked. */
async function oneStep(tx: Tx, studentId: string, id: string) {
  const mine = and(eq(assignmentStep.id, id), eq(assignmentStep.studentId, studentId));
  const [found] = await tx.select({ assignmentId: assignmentStep.assignmentId }).from(assignmentStep).where(mine);
  if (!found) throw notFound("Step");
  const { dueDate } = await lock(tx, studentId, found.assignmentId);
  const [step] = await tx.select().from(assignmentStep).where(mine); // again, now that nothing else can change it
  if (!step) throw notFound("Step");
  return { step, dueDate };
}

export async function listSteps(studentId: string, assignmentId: string) {
  const [a] = await db.select({ id: assignment.id }).from(assignment).where(and(eq(assignment.id, assignmentId), eq(assignment.studentId, studentId), isNull(assignment.deletedAt)));
  if (!a) throw notFound("Assignment");
  return load(db, studentId, assignmentId);
}

/** Adds steps after the ones that are there. Returns them all. */
export async function addSteps(studentId: string, assignmentId: string, steps: StepCreate[]) {
  return db.transaction(async (tx) => {
    const { dueDate } = await lock(tx, studentId, assignmentId);
    for (const s of steps) checkDate(s.date, dueDate);
    const [there] = await tx
      .select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${assignmentStep.position}), 0)::int` })
      .from(assignmentStep)
      .where(eq(assignmentStep.assignmentId, assignmentId));
    if (there!.n + steps.length > MAX_STEPS) throw invalid("text", `An Assignment can have at most ${MAX_STEPS} steps`);
    await tx.insert(assignmentStep).values(steps.map((s, i) => ({ studentId, assignmentId, text: s.text, date: s.date, position: there!.last + 1 + i })));
    return load(tx, studentId, assignmentId);
  });
}

export async function updateStep(studentId: string, id: string, { expectedVersion, done, ...set }: StepUpdate) {
  return db.transaction(async (tx) => {
    const { step, dueDate } = await oneStep(tx, studentId, id);
    if (step.version !== expectedVersion) throw new AppError("CONFLICT", CHANGED);
    if (set.date !== step.date) checkDate(set.date, dueDate);
    const [row] = await tx
      .update(assignmentStep)
      .set({ ...set, ...(done !== undefined && { doneAt: done ? (step.doneAt ?? new Date()) : null }), version: step.version + 1 })
      .where(eq(assignmentStep.id, step.id))
      .returning();
    return dto(row!);
  });
}

export async function deleteStep(studentId: string, id: string, expectedVersion: number) {
  await db.transaction(async (tx) => {
    const { step } = await oneStep(tx, studentId, id);
    if (step.version !== expectedVersion) throw new AppError("CONFLICT", CHANGED);
    await tx.delete(assignmentStep).where(eq(assignmentStep.id, step.id));
  });
  return null;
}

export async function orderSteps(studentId: string, assignmentId: string, ids: string[]) {
  return db.transaction(async (tx) => {
    await lock(tx, studentId, assignmentId);
    const there = new Set((await load(tx, studentId, assignmentId)).map((s) => s.id));
    if (ids.length !== there.size || new Set(ids).size !== ids.length || ids.some((id) => !there.has(id))) throw new AppError("CONFLICT", CHANGED);
    for (const [i, id] of ids.entries()) await tx.update(assignmentStep).set({ position: i + 1 }).where(eq(assignmentStep.id, id));
    return load(tx, studentId, assignmentId);
  });
}

/** Steps of these Assignments that aren't done and are for today or earlier, oldest first (the Daily Digest). */
export async function loadDueSteps(studentId: string, assignmentIds: string[], today: string) {
  if (!assignmentIds.length) return [];
  return db
    .select({ assignmentId: assignmentStep.assignmentId, text: assignmentStep.text, date: sql<string>`${assignmentStep.date}` })
    .from(assignmentStep)
    .where(and(eq(assignmentStep.studentId, studentId), inArray(assignmentStep.assignmentId, assignmentIds), isNull(assignmentStep.doneAt), isNotNull(assignmentStep.date), lte(assignmentStep.date, today)))
    .orderBy(asc(assignmentStep.date), asc(assignmentStep.position));
}

/** The steps of these Assignments, by Assignment, in order (the chat). */
export async function stepsOf(studentId: string, assignmentIds: string[]) {
  if (!assignmentIds.length) return new Map<string, Step[]>();
  const rows = await db.select().from(assignmentStep).where(and(eq(assignmentStep.studentId, studentId), inArray(assignmentStep.assignmentId, assignmentIds))).orderBy(asc(assignmentStep.position), asc(assignmentStep.createdAt));
  return Map.groupBy(rows.map(dto), (s) => s.assignmentId);
}

/** These steps of Assignments that aren't deleted. */
export async function findSteps(studentId: string, ids: string[]) {
  const rows = await db
    .select({ s: assignmentStep })
    .from(assignmentStep)
    .innerJoin(assignment, eq(assignment.id, assignmentStep.assignmentId))
    .where(and(eq(assignmentStep.studentId, studentId), inArray(assignmentStep.id, ids), isNull(assignment.deletedAt)));
  return rows.map((r) => dto(r.s));
}

export async function tickStep(studentId: string, id: string, done: boolean) {
  const [s] = await findSteps(studentId, [id]);
  if (!s) throw notFound("Step");
  return updateStep(studentId, id, { expectedVersion: s.version, done });
}

export async function removeSteps(studentId: string, ids: string[]) {
  await db.delete(assignmentStep).where(and(eq(assignmentStep.studentId, studentId), inArray(assignmentStep.id, ids)));
}
