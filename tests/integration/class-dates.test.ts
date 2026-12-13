// Seam: weekly classes that start and end on a date, with history and Undo (#136), against a real Postgres: every
// screen and reader that works out which days a class meets.
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as feedRoute from "@/app/api/feed/[token]/route";
import * as attendance from "@/app/api/v1/attendance/route";
import * as undo from "@/app/api/v1/auto-changes/[id]/undo/route";
import * as calendarFeed from "@/app/api/v1/calendar-feed/route";
import * as calendar from "@/app/api/v1/calendar/route";
import * as classSession from "@/app/api/v1/class-sessions/[id]/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as sessionGroups from "@/app/api/v1/courses/[id]/session-groups/route";
import * as courses from "@/app/api/v1/courses/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as changes from "@/app/api/v1/session-changes/route";
import * as sessionGroup from "@/app/api/v1/session-groups/[id]/route";
import * as timetable from "@/app/api/v1/timetable/route";
import { applyOperations } from "@/server/ai/apply-operations";
import { loadKey } from "@/server/crypto";
import { pgAdapter } from "@/server/data/ai-context";
import { courseAttendance } from "@/server/data/attendance";
import { exportData } from "@/server/data/export";
import { listClassSessions } from "@/server/data/timetable";
import { writeEntity } from "@/server/data/write-entity";
import { db, pool } from "@/server/db/client";
import { autoChange, entityVersion } from "@/server/db/schema";
import { addDays, todayIn, weekdayOf } from "@/server/domain/time";
import { client, resetData, seedStudent } from "./api";

// The old class meets on today's weekday until yesterday; the new one, an hour later, from today.
const today = todayIn();
const weekday = weekdayOf(today);
const lastWeek = addDays(today, -7);
const nextWeek = addDays(today, 7);
let a: ReturnType<typeof client>;
let b: ReturnType<typeof client>;
let studentId: string;
let semesterId: string;
let courseId: string;
let oldId: string;

type Occ = { date: string; startTime: string; classSessionId: string | null; status: string };
const add = (body: object) => a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday, startTime: "08:00", endTime: "09:00", ...body } });
const patch = (id: string, expectedVersion: number, body: object, who = a) => who(classSession.PATCH, "PATCH", `/class-sessions/${id}`, { params: { id }, body: { ...body, expectedVersion } });
const remove = (id: string, version: number, who = a) => who(classSession.DELETE, "DELETE", `/class-sessions/${id}`, { params: { id }, query: { expectedVersion: String(version) } });
const day = async (d: string) => ((await a(timetable.GET, "GET", "/timetable", { query: { week: addDays(d, 1 - weekdayOf(d)) } })).json as Occ[]).filter((o) => o.date === d).map((o) => o.startTime);
const history = async (id: string) => (await pool.query("select op, actor, before, after from entity_version where entity_type = 'class_session' and entity_id = $1 order by version", [id])).rows;

type AiWrite = { op: "create"; proposed: Record<string, unknown> } | { op: "update"; entityId: string; proposed: Record<string, unknown> };
/** One write by the AI, recorded as an Auto Change the way applyOperations does: no operation sets the dates yet (#137). */
async function aiWrite(w: AiWrite, entityType: "class_session" | "semester" = "class_session") {
  const batch = (await pool.query("insert into ai_batch (student_id, wa_group_id) select $1, id from wa_group where student_id = $1 returning id", [studentId])).rows[0].id;
  return db.transaction(async (tx) => {
    const { row } = await writeEntity(tx, { studentId, entityType, actor: "ai", setAt: new Date().toISOString(), ...(w.op === "create" ? w : { ...w, toDto: async () => null }) });
    const [c] = await tx.insert(autoChange).values({ studentId, batchId: batch, entityType, entityId: row.id, op: w.op, afterVersion: row.version, summary: "s" }).returning({ id: autoChange.id });
    await tx.update(entityVersion).set({ autoChangeId: c!.id }).where(and(eq(entityVersion.entityId, row.id), eq(entityVersion.version, row.version)));
    return { changeId: c!.id, classId: row.id };
  });
}
const pressUndo = (id: string) => a(undo.POST, "POST", `/auto-changes/${id}/undo`, { params: { id } });
const endOld = (until: string, more: object = {}) => aiWrite({ op: "update", entityId: oldId, proposed: { effectiveUntil: until, ...more } });
const addNew = () => aiWrite({ op: "create", proposed: { courseId, kind: "lecture", weekday, startTime: "10:00", endTime: "11:00", effectiveFrom: today } });
/** Ends the old class yesterday and starts a new one today; the new one's id. */
async function replace() {
  await endOld(addDays(today, -1));
  return (await addNew()).classId;
}

beforeEach(async () => {
  await resetData();
  const me = await seedStudent("a@example.com");
  studentId = me.id;
  a = client(me.cookie);
  b = client((await seedStudent("b@example.com")).cookie);
  semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: addDays(today, -60), endDate: addDays(today, 60) } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  oldId = (await add({})).json.id;
  await pool.query("insert into wa_group (student_id, wa_jid, subject) values ($1, 'g@g.us', 'G')", [studentId]);
});

describe("a weekly class with dates", () => {
  it("keeps today's behaviour without dates, and shows them in the Course's list with the ended class first", async () => {
    expect((await listClassSessions(studentId, courseId))[0]).toMatchObject({ effectiveFrom: null, effectiveUntil: null, version: 1 });
    expect([await day(lastWeek), await day(today), await day(nextWeek)]).toEqual([["08:00"], ["08:00"], ["08:00"]]);
    const newId = await replace();
    expect((await listClassSessions(studentId, courseId)).map((s) => [s.id, s.effectiveFrom, s.effectiveUntil])).toEqual([[oldId, null, addDays(today, -1)], [newId, today, null]]);
  });

  it("can be replaced before it starts: it then never meets", async () => {
    const { classId } = await addNew();
    await aiWrite({ op: "update", entityId: classId, proposed: { effectiveUntil: addDays(today, -1) } });
    expect([await day(lastWeek), await day(today), await day(nextWeek)]).toEqual([["08:00"], ["08:00"], ["08:00"]]);
  });

  it("keeps its dates when the Student edits something else", async () => {
    await endOld(addDays(today, -1));
    expect((await patch(oldId, 2, { location: "B2" })).json).toMatchObject({ location: "B2", effectiveUntil: addDays(today, -1), version: 3 });
  });

  it("is respected by the timetable, the calendar, the dashboard and the Calendar Feed", async () => {
    await replace();
    expect([await day(lastWeek), await day(today), await day(nextWeek)]).toEqual([["08:00"], ["10:00"], ["10:00"]]);

    const month = async (d: string) => (await a(calendar.GET, "GET", "/calendar", { query: { month: d.slice(0, 7) } })).json.days.find((x: { date: string }) => x.date === d).occurrences.map((o: Occ) => o.startTime);
    expect([await month(lastWeek), await month(nextWeek)]).toEqual([["08:00"], ["10:00"]]);

    expect((await a(dashboard.GET, "GET", "/dashboard")).json.todaySessions.map((o: Occ) => o.startTime)).toEqual(["10:00"]);

    const { url } = (await a(calendarFeed.POST, "POST", "/calendar-feed")).json;
    const ics = await (await feedRoute.GET(new Request(url), { params: Promise.resolve({ token: url.split("/api/feed/")[1] }) })).text();
    const starts = [...ics.matchAll(/DTSTART[^:]*:(\d{8}T\d{6}Z?)/g)].map((m) => m[1]!);
    const utc = (d: string, t: string) => new Date(`${d}T${t}:00+05:30`).toISOString().replace(/[-:]|\.\d+/g, "");
    expect(starts).toContain(utc(today, "10:00"));
    expect(starts).not.toContain(utc(today, "08:00"));
    expect(starts).not.toContain(utc(nextWeek, "08:00"));
  });

  it("is respected by what the AI sees, and is in Export", async () => {
    const newId = await replace();
    const seen = await db.transaction((tx) => pgAdapter(tx, studentId, crypto.randomUUID(), [], loadKey(), new Date()).getOccurrences());
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((o) => o.classSessionId))).toEqual(new Set([newId]));
    const { tables } = await exportData(studentId);
    expect((tables.class_session as { id: string; effective_from: string | null; effective_until: string | null }[]).map((s) => [s.id, s.effective_from, s.effective_until]).sort()).toEqual([[oldId, null, addDays(today, -1)], [newId, today, null]].sort());
  });

  it("still counts Attendance marked before the change, and can't be marked or cancelled after its last date", async () => {
    const put = (classSessionId: string, date: string) => a(attendance.PUT, "PUT", "/attendance", { body: { classSessionId, date, status: "present" } });
    expect((await put(oldId, lastWeek)).status).toBe(200);
    const tonight = new Date(`${today}T23:00:00+05:30`); // after both the old and the new time
    const before = await courseAttendance(studentId, courseId, tonight);
    await replace();
    const after = await courseAttendance(studentId, courseId, tonight);
    expect(after).toEqual(before); // one class a week, as before
    expect(after).toMatchObject({ present: 1 });

    const message = { status: 400, json: { error: { fieldErrors: { date: "That isn't a day this class meets in its Semester" } } } };
    expect(await put(oldId, today)).toMatchObject(message);
    expect(await a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: oldId, date: nextWeek } })).toMatchObject(message);
  });
});

describe("history and Undo", () => {
  it("records every write, and skips an edit that changes nothing", async () => {
    await patch(oldId, 1, { location: "B2" });
    expect((await patch(oldId, 2, { location: "B2" })).json.version).toBe(2);
    expect((await remove(oldId, 2)).status).toBe(204);
    expect((await history(oldId)).map((h) => [h.op, h.actor])).toEqual([["create", "student"], ["update", "student"], ["delete", "student"]]);
    expect((await history(oldId))[1]).toMatchObject({ before: { location: null }, after: { location: "B2" } });
  });

  it("refuses an edit or delete made from an older copy", async () => {
    await patch(oldId, 1, { location: "B2" });
    const stale = { status: 409, json: { error: { code: "CONFLICT", current: { id: oldId, location: "B2", version: 2 } } } };
    expect(await patch(oldId, 1, { location: "C3" })).toMatchObject(stale);
    expect(await remove(oldId, 1)).toMatchObject(stale);
  });

  it("lets the AI end a class and add one, but never move one in place; Undo puts both back", async () => {
    const ended = await endOld(addDays(today, -1), { weekday: (weekday % 7) + 1, startTime: "08:30" });
    const added = await addNew();
    expect([await day(lastWeek), await day(today)]).toEqual([["08:00"], ["10:00"]]);
    expect((await pool.query("select source from class_session where id = $1", [added.classId])).rows).toEqual([{ source: "ai" }]);

    expect((await pressUndo(added.changeId)).status).toBe(200);
    expect(await day(today)).toEqual([]);
    expect((await pressUndo(ended.changeId)).status).toBe(200);
    expect([await day(lastWeek), await day(today)]).toEqual([["08:00"], ["08:00"]]);
    expect((await history(oldId)).map((h) => h.op)).toEqual(["create", "update", "undo"]);
  });

  it("blocks Undo after the Student edited the class", async () => {
    const ended = await endOld(today);
    await patch(oldId, 2, { location: "B2" });
    expect(await pressUndo(ended.changeId)).toMatchObject({ status: 409, json: { error: { code: "UNDO_BLOCKED", message: "You edited this after the change" } } });
  });
});

describe("a class that is gone", () => {
  it.each([["deleted while it was being read", () => remove(oldId, 1)], ["for a day after it ended", () => endOld(today)]])("isn't cancelled by an announcement %s", async (_, gone) => {
    await gone();
    const op = { op: "cancel_occurrence" as const, classSessionId: oldId, date: nextWeek, sourceMessageIds: ["m1"] };
    const done = await db.transaction((tx) => applyOperations(tx, { studentId, batchId: crypto.randomUUID(), operations: [op], sentAt: new Map([["m1", new Date()]]), modelId: "m", promptVersion: "p" }));
    expect(done).toEqual({ applied: 0, failed: ["m1"] }); // flagged Possibly Missed
  });

  it.each(["undone", "ended"])("doesn't block undoing a longer Semester with a change on an %s class, which the Student can't see", async (how) => {
    const extended = await aiWrite({ op: "update", entityId: semesterId, proposed: { endDate: addDays(today, 90) } }, "semester");
    const added = await addNew();
    const late = addDays(today, 70); // a multiple of 7, in the added weeks
    expect((await a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: added.classId, date: late } })).status).toBe(201);
    expect((await pressUndo(extended.changeId)).status).toBe(409);
    if (how === "undone") expect((await pressUndo(added.changeId)).status).toBe(200);
    else await aiWrite({ op: "update", entityId: added.classId, proposed: { effectiveUntil: nextWeek } });
    expect((await pressUndo(extended.changeId)).status).toBe(200);
  });
});

describe("deleting a weekly class", () => {
  it("hides it and everything on it everywhere, and nobody can edit or mark it", async () => {
    await a(attendance.PUT, "PUT", "/attendance", { body: { classSessionId: oldId, date: lastWeek, status: "present" } });
    await a(changes.POST, "POST", "/session-changes", { body: { kind: "reschedule", classSessionId: oldId, date: nextWeek, newDate: addDays(nextWeek, 1), newStart: "14:00", newEnd: "15:00" } });
    expect((await remove(oldId, 1)).status).toBe(204);
    expect([await day(lastWeek), await day(today), await day(addDays(nextWeek, 1))]).toEqual([[], [], []]);
    expect(await listClassSessions(studentId, courseId)).toEqual([]);
    expect(await courseAttendance(studentId, courseId)).toMatchObject({ present: 0 });
    expect((await remove(oldId, 2)).status).toBe(404);
    expect((await patch(oldId, 2, { location: "X" })).status).toBe(404);
    expect((await a(attendance.PUT, "PUT", "/attendance", { body: { classSessionId: oldId, date: lastWeek, status: "absent" } })).status).toBe(404);
    expect((await a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: oldId, date: today } })).status).toBe(404);
  });

  it("lets its Session Group be deleted afterwards", async () => {
    const groupId = (await a(sessionGroups.POST, "POST", `/courses/${courseId}/session-groups`, { params: { id: courseId }, body: { name: "Group A" } })).json.id;
    const id = (await add({ sessionGroupId: groupId })).json.id;
    const del = () => a(sessionGroup.DELETE, "DELETE", `/session-groups/${groupId}`, { params: { id: groupId } });
    expect((await del()).status).toBe(409);
    await remove(id, 1);
    expect((await del()).status).toBe(204);
  });

  it("is refused for another Student's class", async () => {
    expect((await remove(oldId, 1, b)).status).toBe(404);
    expect((await patch(oldId, 1, { location: "X" }, b)).status).toBe(404);
    expect(await day(today)).toEqual(["08:00"]);
  });
});
