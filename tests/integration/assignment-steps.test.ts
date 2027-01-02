// Seam: the steps of an Assignment (#265): the endpoints, moving with the due date, the Daily Digest and Export.
import { beforeEach, describe, expect, it } from "vitest";
import * as step from "@/app/api/v1/assignment-steps/[id]/route";
import * as assignment from "@/app/api/v1/assignments/[id]/route";
import * as steps from "@/app/api/v1/assignments/[id]/steps/route";
import * as order from "@/app/api/v1/assignments/[id]/steps/order/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as courses from "@/app/api/v1/courses/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { addSteps, loadDueSteps } from "@/server/data/assignment-steps";
import { writeEntity } from "@/server/data/write-entity";
import { db, pool } from "@/server/db/client";
import type { Step } from "@/shared/schemas/assignment-step";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>, b: ReturnType<typeof client>;
let me: string, id: string;

beforeEach(async () => {
  await resetData();
  const student = await seedStudent("a@example.com");
  me = student.id;
  a = client(student.cookie);
  b = client((await seedStudent("b@example.com")).cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  const courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  id = (await a(assignments.POST, "POST", "/assignments", { body: { courseId, title: "Lab report", dueDate: "2026-11-20" } })).json.id;
});

const list = async (who = a) => who(steps.GET, "GET", `/assignments/${id}/steps`, { params: { id } });
const add = (body: object, who = a) => who(steps.POST, "POST", `/assignments/${id}/steps`, { params: { id }, body });
const patch = (s: Step, body: object, who = a) => who(step.PATCH, "PATCH", `/assignment-steps/${s.id}`, { params: { id: s.id }, body: { expectedVersion: s.version, ...body } });
const remove = (s: Step, who = a) => who(step.DELETE, "DELETE", `/assignment-steps/${s.id}`, { params: { id: s.id }, query: { expectedVersion: String(s.version) } });
const reorder = (ids: string[], who = a) => who(order.PUT, "PUT", `/assignments/${id}/steps/order`, { params: { id }, body: { ids } });
const dates = async () => (await list()).json.map((s: Step) => s.date);
/** Three steps: the 10th, the 14th and one without a date. */
const three = async (): Promise<Step[]> => {
  await add({ text: "Read the sheet", date: "2026-11-10" });
  await add({ text: "Write the method", date: "2026-11-14" });
  return (await add({ text: "Ask about the format", date: "" })).json;
};

describe("the list", () => {
  it("adds, ticks, unticks, changes, orders and deletes steps", async () => {
    expect((await list()).json).toEqual([]);
    const [read, write, ask] = await three();
    expect((await list()).json).toMatchObject([{ text: "Read the sheet", date: "2026-11-10", doneAt: null, version: 1 }, { text: "Write the method" }, { text: "Ask about the format", date: null }]);

    const done = (await patch(read!, { done: true })).json;
    expect(done).toMatchObject({ doneAt: expect.any(String), version: 2 });
    expect((await patch(done, { done: false })).json).toMatchObject({ doneAt: null, version: 3 });
    expect((await patch(write!, { text: " Write it ", date: "" })).json).toMatchObject({ text: "Write it", date: null, doneAt: null });

    expect((await reorder([ask!.id, read!.id, write!.id])).json.map((s: Step) => s.text)).toEqual(["Ask about the format", "Read the sheet", "Write it"]);
    expect((await remove(ask!)).status).toBe(204);
    expect((await add({ text: "Last" })).json.map((s: Step) => s.text)).toEqual(["Read the sheet", "Write it", "Last"]);
  });

  it("refuses an old version, an order that misses a step, a date after the due date, and a 21st step", async () => {
    const [read, write] = await three();
    await patch(read!, { done: true });
    expect((await patch(read!, { text: "Old" })).json.error.code).toBe("CONFLICT");
    expect((await remove(read!)).status).toBe(409);
    expect((await reorder([read!.id, write!.id])).status).toBe(409);
    expect((await add({ text: "Late", date: "2026-11-21" })).json.error.fieldErrors).toEqual({ date: "Choose a date on or before the due date" });
    expect((await patch(write!, { date: "2026-11-21" })).status).toBe(400);
    expect((await add({ text: " " })).status).toBe(400);
    for (let i = 4; i <= 20; i++) expect((await add({ text: `Step ${i}` })).status).toBe(201);
    expect((await add({ text: "Step 21" })).json.error.fieldErrors.text).toMatch(/at most 20/);
  });

  it("two steps added at once both stay, in places of their own", async () => {
    await Promise.all(["One", "Two", "Three", "Four"].map((text) => add({ text })));
    expect((await list()).json).toHaveLength(4);
    expect((await pool.query("select count(distinct position)::int as n from assignment_step")).rows[0].n).toBe(4);
  });

  it("is 404 for another Student, and for a deleted Assignment", async () => {
    const all = await three();
    const ids = all.map((s) => s.id);
    for (const res of [await list(b), await add({ text: "x" }, b), await patch(all[0]!, { done: true }, b), await remove(all[0]!, b), await reorder(ids, b)]) expect(res.status).toBe(404);
    expect((await list()).json).toEqual(all);
    await a(assignment.DELETE, "DELETE", `/assignments/${id}`, { params: { id }, query: { expectedVersion: "1" } });
    for (const res of [await list(), await add({ text: "x" }), await patch(all[0]!, { done: true })]) expect(res.status).toBe(404);
  });
});

describe("when the due date moves", () => {
  it("steps not done move as many days; done ones and ones without a date stay", async () => {
    const [read] = await three();
    await patch(read!, { done: true });
    await a(assignment.PATCH, "PATCH", `/assignments/${id}`, { params: { id }, body: { expectedVersion: 1, dueDate: "2026-11-27" } });
    expect(await dates()).toEqual(["2026-11-10", "2026-11-21", null]);
    await a(assignment.PATCH, "PATCH", `/assignments/${id}`, { params: { id }, body: { expectedVersion: 2, title: "Lab report 4" } });
    expect(await dates()).toEqual(["2026-11-10", "2026-11-21", null]);
  });

  it("also when the AI moves it from WhatsApp, and Undo brings them back", async () => {
    await three();
    const setAt = new Date(Date.now() + 1000).toISOString();
    await db.transaction((tx) => writeEntity(tx, { studentId: me, entityType: "assignment", actor: "ai", op: "update", entityId: id, proposed: { dueDate: "2026-11-18" }, setAt, toDto: async () => null }));
    expect(await dates()).toEqual(["2026-11-08", "2026-11-12", null]);
    await db.transaction((tx) => writeEntity(tx, { studentId: me, entityType: "assignment", actor: "student", op: "undo", entityId: id, restore: { dueDate: "2026-11-20" }, restoreFieldSetAt: null, setAt }));
    expect(await dates()).toEqual(["2026-11-10", "2026-11-14", null]);
  });
});

it("the digest's list: for today or earlier, not done, oldest first", async () => {
  const [, write] = await three();
  await addSteps(me, id, [{ text: "Early", date: "2026-11-09" }]);
  expect(await loadDueSteps(me, [id], "2026-11-13")).toEqual([{ assignmentId: id, text: "Early", date: "2026-11-09" }, { assignmentId: id, text: "Read the sheet", date: "2026-11-10" }]);
  expect((await loadDueSteps(me, [id], "2026-11-14")).map((s) => s.text)).toContain("Write the method");
  await patch(write!, { done: true });
  expect((await loadDueSteps(me, [id], "2026-11-14")).map((s) => s.text)).not.toContain("Write the method");
});
