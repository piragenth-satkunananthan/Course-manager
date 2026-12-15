// Seam: a weekly timetable read from a Class File (M4, #137), from the AI's answer to the Course's classes, Attendance
// and Undo all, against a real Postgres. The file's text is already stored and the AI is fake.
import { beforeEach, describe, expect, it } from "vitest";
import * as activity from "@/app/api/v1/activity/route";
import * as batchUndo from "@/app/api/v1/ai-batches/[id]/undo/route";
import * as attendance from "@/app/api/v1/attendance/route";
import * as classSession from "@/app/api/v1/class-sessions/[id]/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as sessionGroups from "@/app/api/v1/courses/[id]/session-groups/route";
import * as courses from "@/app/api/v1/courses/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
import * as semesters from "@/app/api/v1/semesters/route";
import type { AiContext } from "@/server/ai/context";
import { encrypt, loadKey } from "@/server/crypto";
import { courseAttendance } from "@/server/data/attendance";
import { getOccurrences, listClassSessions } from "@/server/data/timetable";
import { WEEKDAYS } from "@/lib/format";
import { pool } from "@/server/db/client";
import { addDays, todayIn, weekdayOf } from "@/server/domain/time";
import { runBatch } from "../../src/worker/ai/batcher";
import { client, resetData, seedStudent } from "./api";

const key = loadKey();
const today = todayIn();
const weekday = weekdayOf(today); // the old lecture's day; `other` is the next day's
const other = (weekday % 7) + 1;
const yesterday = addDays(today, -1);
const lastWeek = addDays(today, -7);
const [start, end] = [addDays(today, -60), addDays(today, 60)];
let a: ReturnType<typeof client>;
let studentId: string;
let courseId: string;
let groupId: string;
let oldId: string;
let n = 0;

const addClass = async (body: object = {}) => (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday, startTime: "08:00", endTime: "10:00", location: "Hall A", ...body } })).json.id as string;
/** The Student's classes were set long before any message here. */
const setLongAgo = () => pool.query(`update class_session set field_set_at = '{"weekday":"2020-01-01T00:00:00Z"}'`);
const classes = async (kind = "lecture") => (await listClassSessions(studentId, courseId)).filter((s) => s.kind === kind).map((s) => ({ id: s.id, weekday: s.weekday, startTime: s.startTime, effectiveFrom: s.effectiveFrom, effectiveUntil: s.effectiveUntil }));
const mark = (date: string) => a(attendance.PUT, "PUT", "/attendance", { body: { classSessionId: oldId, date, status: "present" } });
const monday = { weekday: other, start: "13:00", end: "15:00", location: "Hall B" };
const weekly = (o: object = {}) => ({ op: "set_weekly_classes", courseId, kind: "lecture", classes: [monday], ...o });

type Listed = { quote?: string[]; weekday: number; start: string; end: string };
const line = (c: Listed) => `${WEEKDAYS[c.weekday - 1]} | ${c.start} - ${c.end} | CS2010`;
const listed = (o: object) => (o as { classes: Listed[] }).classes;
/** A file that says what the operations say, a row for each class. */
const fileText = (operations: object[]) => operations.flatMap(listed).map(line).join("\n") || "CS2010";
const quoted = (o: object) => ({ ...o, classes: listed(o).map((c) => ({ quote: [line(c)], ...c })) });

/** The AI reads a file (or, without one, a message) posted `daysAgo` and answers with these operations. */
async function read(operations: object[], { daysAgo = 1, file = true } = {}) {
  const sentAt = new Date(Date.now() - daysAgo * 86_400_000);
  const batch = (await pool.query("insert into ai_batch (student_id, wa_group_id) values ($1, $2) returning id", [studentId, groupId])).rows[0].id as string;
  const message = (
    await pool.query("insert into inbox_message (student_id, wa_group_id, wa_message_id, kind, sent_at, text_enc, status, batch_id) values ($1, $2, $3, 'text', $4, $5, 'processing', $6) returning id", [studentId, groupId, `M${++n}`, sentAt, encrypt("New timetable", key), batch])
  ).rows[0].id as string;
  if (file)
    await pool.query("insert into wa_file (student_id, inbox_message_id, file_name, size_bytes, sha256, status, read_status, text_enc, batch_id) values ($1, $2, 'timetable.pdf', 1, $3, 'saved', 'read', $4, $5)", [studentId, message, `x${n}`, encrypt(fileText(operations), key), batch]);
  const ai = {
    model: "fake/model",
    complete: async (chat: { content: string }[]) => {
      const ctx = JSON.parse(chat[1]!.content) as AiContext;
      return { content: JSON.stringify({ messages: ctx.messages.map((m) => ({ id: m.id, decision: "applied", reason: "t" })), operations: operations.map((o) => ({ ...quoted(o), sourceMessageIds: [message] })), unknownCourses: [] }), inputTokens: 1, outputTokens: 1 };
    },
  };
  expect(await runBatch(batch, ai, key, new Date())).toBe("applied");
  const changes = (await pool.query("select summary, risk from auto_change where batch_id = $1", [batch])).rows as { summary: string; risk: string }[];
  const missed = (await pool.query("select possibly_missed from inbox_message where id = $1", [message])).rows[0].possibly_missed as boolean;
  return { batch, changes, missed };
}

beforeEach(async () => {
  await resetData();
  const me = await seedStudent("a@example.com");
  studentId = me.id;
  a = client(me.cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: start, endDate: end } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  oldId = await addClass();
  await setLongAgo();
  groupId = (await pool.query("insert into wa_group (student_id, wa_jid, subject, linked_semester_id) values ($1, 'g@g.us', 'Batch', $2) returning id", [studentId, semesterId])).rows[0].id;
});

describe("a weekly timetable from a Class File", () => {
  const resetClasses = async () => {
    await pool.query("delete from class_session");
    oldId = await addClass();
    await setLongAgo();
  };

  it("ends the old classes and adds the new ones from the day after it was posted, and leaves other kinds alone", async () => {
    const lab = await addClass({ kind: "lab", startTime: "11:00", endTime: "12:00" });
    await setLongAgo();
    const r = await read([weekly()]);
    expect(await classes()).toEqual(
      expect.arrayContaining([
        { id: oldId, weekday, startTime: "08:00", effectiveFrom: null, effectiveUntil: yesterday },
        { id: expect.any(String), weekday: other, startTime: "13:00", effectiveFrom: today, effectiveUntil: null },
      ]),
    );
    expect(await classes("lab")).toEqual([{ id: lab, weekday, startTime: "11:00", effectiveFrom: null, effectiveUntil: null }]);
    expect(r.missed).toBe(false);
    expect(r.changes.map((c) => c.risk)).toEqual(["timetable", "timetable"]);
    // Not sorted: the weekday names, and so their order, change with today's date.
    expect(r.changes.map((c) => c.summary)).toEqual(expect.arrayContaining([expect.stringMatching(/^CS2010 lecture \w{3} 08:00–10:00 ends /), expect.stringMatching(/^CS2010 lecture \w{3} 13:00–15:00, Hall B, from /)]));
  });

  it("counts from the file's own date, and for the whole Semester when that is its first day", async () => {
    await read([weekly({ effectiveFrom: addDays(today, 10) })]);
    expect((await classes()).map((c) => [c.effectiveFrom, c.effectiveUntil]).sort()).toEqual([[addDays(today, 10), null], [null, addDays(today, 9)]].sort());
    await resetClasses();
    const r = await read([weekly({ effectiveFrom: start })]);
    expect((await classes()).map((c) => [c.effectiveFrom, c.effectiveUntil]).sort()).toEqual([[null, addDays(start, -1)], [null, null]].sort());
    expect(r.changes.some((c) => / replaced$/.test(c.summary))).toBe(true);
  });
  it("never takes a class the Student marked, even when the file's date is earlier", async () => {
    expect((await mark(lastWeek)).status).toBe(200);
    await read([weekly({ effectiveFrom: start })]);
    expect((await classes()).find((c) => c.id === oldId)!.effectiveUntil).toBe(lastWeek);
    expect(await courseAttendance(studentId, courseId)).toMatchObject({ present: 1 });
  });

  it("Undo all puts the old timetable back exactly, Attendance included", async () => {
    await addClass({ weekday: other, startTime: "16:00", endTime: "17:00" });
    await setLongAgo();
    await mark(lastWeek);
    const before = { classes: await listClassSessions(studentId, courseId), attendance: await courseAttendance(studentId, courseId) };
    const r = await read([weekly({ classes: [monday, { weekday, start: "10:00", end: "12:00" }] })]);
    expect(r.changes).toHaveLength(4);
    const undone = await a(batchUndo.POST, "POST", `/ai-batches/${r.batch}/undo`, { params: { id: r.batch } });
    expect(undone.json).toMatchObject({ skipped: [], undone: [{}, {}, {}, {}] });
    const unversioned = (cs: { version: number }[]) => cs.map((c) => ({ ...c, version: 0 })); // an Undo is a new version
    expect(unversioned(await listClassSessions(studentId, courseId))).toEqual(unversioned(before.classes));
    expect(await courseAttendance(studentId, courseId)).toEqual(before.attendance);
  });

  it("the same timetable again changes nothing, and a class that stays keeps its row", async () => {
    await read([weekly({ classes: [monday, { weekday, start: "08:00", end: "10:00" }] })], { daysAgo: 2 });
    const first = await classes();
    expect(first.find((c) => c.id === oldId)).toMatchObject({ effectiveUntil: null });
    expect(first).toHaveLength(2);
    const r = await read([weekly({ classes: [{ weekday, start: "08:00", end: "10:00", location: "HALL A" }, monday] })]);
    expect(r).toMatchObject({ changes: [], missed: false });
    expect(await classes()).toEqual(first);
  });

  it("an older file never replaces a newer one, nor what the Student set since", async () => {
    await read([weekly()]);
    const newer = await classes();
    expect((await read([weekly({ classes: [{ ...monday, start: "14:00" }] })], { daysAgo: 3 })).changes).toEqual([]);
    expect(await classes()).toEqual(newer);

    await resetClasses();
    await a(classSession.PATCH, "PATCH", `/class-sessions/${oldId}`, { params: { id: oldId }, body: { startTime: "09:00", expectedVersion: 1 } });
    expect((await read([weekly()])).changes).toEqual([]);
  });

  it("stores each Session Group's classes under its group, however the file writes it", async () => {
    for (const name of ["A", "B"]) await a(sessionGroups.POST, "POST", `/courses/${courseId}/session-groups`, { params: { id: courseId }, body: { name } });
    const r = await read([weekly({ kind: "lab", classes: [{ ...monday, sessionGroup: "Group A" }, { ...monday, sessionGroup: "b" }] })]);
    const names = (await pool.query("select g.name from class_session s join session_group g on g.id = s.session_group_id order by 1")).rows;
    expect(names).toEqual([{ name: "A" }, { name: "B" }]);
    expect(r.changes.map((c) => c.summary)).toContainEqual(expect.stringMatching(/^CS2010 lab \(A\) /));
  });

  it("a class every 2 weeks starts in its first week", async () => {
    await read([weekly({ classes: [{ ...monday, everyWeeks: 2 }] })]);
    const days = (await getOccurrences(studentId, today, addDays(today, 27))).map((o) => o.date);
    const first = addDays(today, 1);
    expect(days).toEqual([first, addDays(first, 14)]);
  });

  it.each([
    ["no classes", () => weekly({ classes: [] })],
    ["an unknown Course", () => weekly({ courseId: "c9" })],
    ["an unknown Session Group", () => weekly({ classes: [{ ...monday, sessionGroup: "Z" }] })],
    ["a class the file doesn't have", () => weekly({ classes: [{ ...monday, quote: ["Friday | 08:00 - 09:00 | CS2010"] }] })],
    ["an end before its start", () => weekly({ classes: [{ ...monday, end: "12:00" }] })],
    ["two classes at the same time", () => weekly({ classes: [monday, { ...monday, start: "14:00", end: "16:00" }] })],
    ["a date outside the Semester", () => weekly({ effectiveFrom: addDays(end, 1) })],
  ])("refuses %s: nothing changes, and the file is Possibly Missed", async (_, op) => {
    const before = await classes();
    expect(await read([op()])).toMatchObject({ changes: [], missed: true });
    expect(await classes()).toEqual(before);
  });

  it("refuses two timetables for one Course, and one that didn't come from a file", async () => {
    const before = await classes();
    expect(await read([weekly(), weekly({ classes: [{ weekday, start: "16:00", end: "17:00" }] }), weekly({ kind: "lab" })])).toMatchObject({ changes: [], missed: true });
    expect(await read([weekly()], { file: false })).toMatchObject({ changes: [], missed: true });
    expect(await classes()).toEqual(before);
  });

  it("is highlighted on the dashboard and shown with its badge's risk in the Activity Log", async () => {
    const { batch } = await read([weekly()]);
    expect((await a(dashboard.GET, "GET", "/dashboard")).json.highlightedChanges).toMatchObject([{ risk: "timetable", batchId: batch }, { risk: "timetable", batchId: batch }]);
    expect((await a(activity.GET, "GET", "/activity")).json.items).toMatchObject([{ type: "class_file", changes: [{ risk: "timetable", canUndo: true }, { canUndo: true }] }]);
  });
});
