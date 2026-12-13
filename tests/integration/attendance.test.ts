// Seam: attendance marks (#50) against a real Postgres: PUT and DELETE /attendance, the marks on every Occurrence, each
// PUT error in the design's order, a moved class keeping its mark, an extra session, and the Class Session delete cascade.
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as bulk from "@/app/api/v1/attendance/bulk/route";
import * as attendance from "@/app/api/v1/attendance/route";
import * as classSession from "@/app/api/v1/class-sessions/[id]/route";
import * as courseArchive from "@/app/api/v1/courses/[id]/archive/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as courses from "@/app/api/v1/courses/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as changeRoute from "@/app/api/v1/session-changes/[id]/route";
import * as changes from "@/app/api/v1/session-changes/route";
import * as courseRoute from "@/app/api/v1/courses/[id]/route";
import * as timetable from "@/app/api/v1/timetable/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
import { courseAttendance } from "@/server/data/attendance";
import * as timetableData from "@/server/data/timetable";
import { pool } from "@/server/db/client";
import { addDays, todayIn, weekdayOf } from "@/server/domain/time";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let studentId: string;
let b: ReturnType<typeof client>;
let courseId: string;
let lecture: string; // meets on yesterday's weekday, so last week's and yesterday's have started
const today = todayIn();
const yesterday = addDays(today, -1);
const weekBefore = addDays(yesterday, -7);
const put = (body: object, who = a) => who(attendance.PUT, "PUT", "/attendance", { body });
const clear = (query: Record<string, string>) => a(attendance.DELETE, "DELETE", "/attendance", { query });
const monday = (d: string) => addDays(d, 1 - weekdayOf(d));
const occurrencesOn = async (d: string) => ((await a(timetable.GET, "GET", "/timetable", { query: { week: monday(d) } })).json as { classSessionId: string | null; sessionChangeId: string | null; date: string; attendance: string | null }[]).filter((o) => o.date === d);
const error = (res: { status: number; json: { error: { code: string; message: string; fieldErrors?: Record<string, string> } } }) => [res.status, res.json.error.code, res.json.error.fieldErrors ? Object.entries(res.json.error.fieldErrors)[0] : res.json.error.message];

beforeAll(async () => {
  await resetData();
  const me = await seedStudent("a@example.com");
  a = client(me.cookie);
  studentId = me.id;
  b = client((await seedStudent("b@example.com")).cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: addDays(today, -60), endDate: addDays(today, 60) } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  lecture = (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: weekdayOf(yesterday), startTime: "00:00", endTime: "00:01" } })).json.id;
});

describe("marking a class", () => {
  it("saves a mark, replaces it with a later tap, shows it on the Occurrence, and clears it (204, even twice)", async () => {
    expect((await put({ classSessionId: lecture, date: yesterday, status: "present" })).json).toEqual({ status: "present", classSessionId: lecture, date: yesterday, sessionChangeId: null });
    expect((await put({ classSessionId: lecture, date: yesterday, status: "absent" })).json.status).toBe("absent");
    expect((await occurrencesOn(yesterday))[0]!.attendance).toBe("absent");
    expect((await clear({ classSessionId: lecture, date: yesterday })).status).toBe(204);
    expect((await clear({ classSessionId: lecture, date: yesterday })).status).toBe(204);
    expect((await occurrencesOn(yesterday))[0]!.attendance).toBeNull();
  });

  it("refuses, in order: another Student's or an archived class, a cancel or reschedule as an extra, a day it doesn't meet, a cancelled class, one not started", async () => {
    expect(error(await put({ classSessionId: lecture, date: yesterday, status: "present" }, b))).toEqual([404, "NOT_FOUND", "Class not found"]);
    const cancel = (await a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: lecture, date: weekBefore } })).json.id;
    expect(error(await put({ sessionChangeId: cancel, status: "present" }))).toEqual([400, "VALIDATION", ["sessionChangeId", "Mark the weekly class instead"]]);
    expect(error(await put({ classSessionId: lecture, date: today, status: "present" }))).toEqual([400, "VALIDATION", ["date", "That isn't a day this class meets in its Semester"]]);
    expect(error(await put({ classSessionId: lecture, date: weekBefore, status: "present" }))).toEqual([400, "VALIDATION", ["date", "A cancelled class can't be marked"]]);
    expect(error(await put({ classSessionId: lecture, date: addDays(yesterday, 7), status: "present" }))).toEqual([400, "VALIDATION", ["date", "This class hasn't started yet"]]);
    // An archived Course's classes are read-only.
    const other = (await a(courses.POST, "POST", "/courses", { body: { semesterId: (await pool.query("select semester_id from course where id = $1", [courseId])).rows[0].semester_id, code: "MA2001", name: "Stats", colour: "pink" } })).json.id;
    const lab = (await a(classSessions.POST, "POST", `/courses/${other}/class-sessions`, { params: { id: other }, body: { kind: "lab", weekday: weekdayOf(yesterday), startTime: "00:00", endTime: "00:01" } })).json.id;
    await a(courseArchive.POST, "POST", `/courses/${other}/archive`, { params: { id: other } });
    expect(error(await put({ classSessionId: lab, date: yesterday, status: "present" }))).toEqual([404, "NOT_FOUND", "Class not found"]);
  });

  it("keeps a moved class's mark, and marks an extra session", async () => {
    await put({ classSessionId: lecture, date: yesterday, status: "present" });
    await a(changes.POST, "POST", "/session-changes", { body: { kind: "reschedule", classSessionId: lecture, date: yesterday, newDate: addDays(today, -2), newStart: "00:00", newEnd: "00:01" } });
    expect((await occurrencesOn(addDays(today, -2))).find((o) => o.classSessionId === lecture)?.attendance).toBe("present");
    const extra = (await a(changes.POST, "POST", "/session-changes", { body: { kind: "extra", courseId, sessionKind: "lab", date: yesterday, start: "00:00", end: "00:01" } })).json.id;
    expect((await put({ sessionChangeId: extra, status: "excused" })).json).toMatchObject({ status: "excused", sessionChangeId: extra, classSessionId: null });
    expect((await occurrencesOn(yesterday)).find((o) => o.sessionChangeId === extra)?.attendance).toBe("excused");
  });

  it("refuses a reschedule named as an extra and an extra not started, and marks a moved class from its new day", async () => {
    const twoWeeksAgo = addDays(yesterday, -14);
    const move = (await a(changes.POST, "POST", "/session-changes", { body: { kind: "reschedule", classSessionId: lecture, date: twoWeeksAgo, newDate: addDays(twoWeeksAgo, 1), newStart: "00:00", newEnd: "00:01" } })).json.id;
    expect(error(await put({ sessionChangeId: move, status: "present" }))).toEqual([400, "VALIDATION", ["sessionChangeId", "Mark the weekly class instead"]]);
    // Marked after the move, from its new day: the key is still its original date.
    const moved = (await occurrencesOn(addDays(twoWeeksAgo, 1))).find((o) => o.classSessionId === lecture)!;
    expect((await put({ classSessionId: lecture, date: twoWeeksAgo, status: "absent" })).status).toBe(200);
    expect((await occurrencesOn(moved.date)).find((o) => o.classSessionId === lecture)?.attendance).toBe("absent");
    const later = (await a(changes.POST, "POST", "/session-changes", { body: { kind: "extra", courseId, sessionKind: "tutorial", date: addDays(today, 3), start: "00:00", end: "00:01" } })).json.id;
    expect(error(await put({ sessionChangeId: later, status: "present" }))).toEqual([400, "VALIDATION", ["date", "This class hasn't started yet"]]);
  });

  it("deletes a weekly class's marks with it", async () => {
    expect((await pool.query("select count(*)::int as n from attendance where class_session_id = $1", [lecture])).rows[0].n).toBeGreaterThan(0);
    await a(classSession.DELETE, "DELETE", `/class-sessions/${lecture}`, { params: { id: lecture }, query: { expectedVersion: "1" } });
    expect((await pool.query("select count(*)::int as n from attendance where class_session_id = $1", [lecture])).rows[0].n).toBe(0);
  });
});

describe("the Course's attendance numbers (#51)", () => {
  it("validate the minimum, and stop counting a marked class while it's cancelled", async () => {
    const semesterId = (await pool.query("select semester_id from course where id = $1", [courseId])).rows[0].semester_id;
    expect((await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "PH1001", name: "Physics", colour: "olive", attendanceMinPercent: 0 } })).json.error.fieldErrors.attendanceMinPercent).toBe("Use at least 1%");
    const c = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "PH1001", name: "Physics", colour: "olive" } })).json;
    expect(c.attendanceMinPercent).toBe(80);
    expect((await a(courseRoute.PATCH, "PATCH", `/courses/${c.id}`, { params: { id: c.id }, body: { attendanceMinPercent: 101 } })).json.error.fieldErrors.attendanceMinPercent).toBe("Use at most 100%");
    expect((await a(courseRoute.PATCH, "PATCH", `/courses/${c.id}`, { params: { id: c.id }, body: { attendanceMinPercent: 75 } })).json.attendanceMinPercent).toBe(75);
    const lab = (await a(classSessions.POST, "POST", `/courses/${c.id}/class-sessions`, { params: { id: c.id }, body: { kind: "lab", weekday: weekdayOf(yesterday), startTime: "00:00", endTime: "00:01" } })).json.id;
    await put({ classSessionId: lab, date: yesterday, status: "present" });
    const present = async () => (await courseAttendance(studentId, c.id))!.present;
    expect(await present()).toBe(1);
    const cancel = (await a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: lab, date: yesterday } })).json;
    expect(await present()).toBe(0); // kept, not counted
    await a(changeRoute.DELETE, "DELETE", `/session-changes/${cancel.id}`, { params: { id: cancel.id }, query: { expectedVersion: String(cancel.version) } });
    expect(await present()).toBe(1); // the cancel undone: it counts again
  });
});

describe("the Attendance page (#52)", () => {
  it("lists started, not-cancelled classes of the current Semester, newest first, and drops a class from To mark once marked", async () => {
    const page = async (query: Record<string, string> = {}) => (await a(attendance.GET, "GET", "/attendance", { query })).json as { courses: { courseCode: string; unmarked: number }[]; occurrences: { date: string; attendance: string | null; status: string }[] };
    const before = await page();
    expect(before.occurrences.length).toBeGreaterThan(0);
    expect(before.occurrences.every((o) => o.attendance === null && o.status !== "cancelled")).toBe(true);
    const dates = before.occurrences.map((o) => o.date);
    expect(dates).toEqual([...dates].sort().reverse()); // newest first
    const all = await page({ show: "all" });
    expect(all.occurrences.length).toBeGreaterThan(before.occurrences.length); // the marked ones too
    expect(before.courses.map((c) => c.courseCode)).toContain("PH1001");
  });
});

describe("the dashboard's Attendance (#53)", () => {
  it("reads Occurrences once, and lists red Courses and the classes to mark", async () => {
    const spy = vi.spyOn(timetableData, "getOccurrences");
    let res: { attendance: { unmarked: number; red: { courseCode: string }[] } };
    try {
      res = (await a(dashboard.GET, "GET", "/dashboard")).json;
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect(res.attendance.unmarked).toBeGreaterThan(0);
    const c = (await a(courses.GET, "GET", "/courses")).json.find((x: { code: string }) => x.code === "PH1001");
    await a(courseRoute.PATCH, "PATCH", `/courses/${c.id}`, { params: { id: c.id }, body: { attendanceMinPercent: 100 } });
    const lab = (await pool.query("select id from class_session where course_id = $1", [c.id])).rows[0].id;
    await put({ classSessionId: lab, date: yesterday, status: "absent" });
    const red = (await a(dashboard.GET, "GET", "/dashboard")).json.attendance.red as { courseCode: string; state: string }[];
    expect(red).toMatchObject([{ courseCode: "PH1001", state: "red" }]);
  });
});

describe("Mark all shown as Present (#54)", () => {
  it("marks only unmarked, started, not-cancelled classes, never overwriting a mark", async () => {
    const c = client((await seedStudent("c@example.com")).cookie);
    const sem = (await c(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: addDays(today, -20), endDate: addDays(today, 20) } })).json.id;
    const course = (await c(courses.POST, "POST", "/courses", { body: { semesterId: sem, code: "BK1001", name: "Bulk", colour: "blue" } })).json.id;
    const extra = async (date: string) => (await c(changes.POST, "POST", "/session-changes", { body: { kind: "extra", courseId: course, sessionKind: "lab", date, start: "00:00", end: "00:01" } })).json.id;
    const [marked, open1, open2, cancelledDay, future] = [await extra(addDays(today, -3)), await extra(addDays(today, -2)), await extra(yesterday), addDays(today, -4), await extra(addDays(today, 2))];
    const weekly = (await c(classSessions.POST, "POST", `/courses/${course}/class-sessions`, { params: { id: course }, body: { kind: "lecture", weekday: weekdayOf(cancelledDay), startTime: "00:00", endTime: "00:01" } })).json.id;
    await c(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: weekly, date: cancelledDay } });
    await c(attendance.PUT, "PUT", "/attendance", { body: { sessionChangeId: marked, status: "absent" } });
    const toMark = (await c(attendance.GET, "GET", "/attendance", { query: {} })).json.occurrences.length;
    const res = await c(bulk.POST, "POST", "/attendance/bulk", { body: {} });
    expect(res.json).toEqual({ marked: toMark });
    const status = async (where: string, id: string) => (await pool.query(`select status from attendance where ${where} = $1`, [id])).rows.map((r) => r.status);
    expect(await status("session_change_id", marked)).toEqual(["absent"]); // kept
    expect([...(await status("session_change_id", open1)), ...(await status("session_change_id", open2))]).toEqual(["present", "present"]);
    expect(await status("session_change_id", future)).toEqual([]); // not started
    expect((await pool.query("select 1 from attendance where class_session_id = $1 and occurrence_date = $2", [weekly, cancelledDay])).rowCount).toBe(0); // cancelled
    expect((await c(bulk.POST, "POST", "/attendance/bulk", { body: {} })).json).toEqual({ marked: 0 });
  });
});
