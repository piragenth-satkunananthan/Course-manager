// Seam: Break Weeks and Holidays (#44) against a real Postgres: the off-day endpoints, the timetable that every screen
// reads, the manual Session Change check, and the AI's context (pgAdapter), which share one loader.
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as courses from "@/app/api/v1/courses/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
import * as offDay from "@/app/api/v1/off-days/[id]/route";
import * as offDays from "@/app/api/v1/semesters/[id]/off-days/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as change from "@/app/api/v1/session-changes/[id]/route";
import * as changes from "@/app/api/v1/session-changes/route";
import * as timetable from "@/app/api/v1/timetable/route";
import { db } from "@/server/db/client";
import { offDaysAround } from "@/server/data/off-days";
import { semester } from "@/server/db/schema";
import { pgAdapter } from "@/server/data/ai-context";
import { addDays, todayIn } from "@/server/domain/time";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let studentId: string;
let semesterId: string;
let lectureId: string; // Thursdays 10:00–12:00, Semester Mon 2 – Fri 27 Nov 2026

const add = (body: object) => a(offDays.POST, "POST", `/semesters/${semesterId}/off-days`, { params: { id: semesterId }, body });
const week = async (monday: string) => ((await a(timetable.GET, "GET", "/timetable", { query: { week: monday } })).json as { date: string; status: string }[]).map((o) => `${o.date} ${o.status}`);

beforeAll(async () => {
  await resetData();
  const s = await seedStudent("a@example.com");
  a = client(s.cookie);
  studentId = s.id;
  semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  const courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  lectureId = (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: 4, startTime: "10:00", endTime: "12:00" } })).json.id;
});

describe("off-day endpoints", () => {
  it("store a Break Week by its Monday, whatever day of it is sent, and list them by date", async () => {
    const res = await add({ kind: "break_week", date: "2026-11-18", name: "Mid-semester break" });
    expect(res).toMatchObject({ status: 201, json: { kind: "break_week", date: "2026-11-16", endDate: "2026-11-22", name: "Mid-semester break" } });
    expect((await add({ kind: "holiday", date: "2026-11-12", name: " Medin Poya " })).json).toMatchObject({ kind: "holiday", date: "2026-11-12", endDate: "2026-11-12", name: "Medin Poya" });
    const list = (await a(offDays.GET, "GET", `/semesters/${semesterId}/off-days`, { params: { id: semesterId } })).json;
    expect(list.map((o: { date: string }) => o.date)).toEqual(["2026-11-12", "2026-11-16"]);
  });

  it("reject a date outside the Semester, a duplicate, and a Holiday inside a Break Week, each on the date field", async () => {
    const field = async (body: object) => {
      const res = await add(body);
      expect(res.status).toBe(400);
      return res.json.error.fieldErrors.date;
    };
    expect(await field({ kind: "holiday", date: "2026-12-01" })).toBe("Choose a date inside the Semester");
    expect(await field({ kind: "break_week", date: "2026-12-09" })).toBe("Choose a date inside the Semester");
    expect(await field({ kind: "holiday", date: "2026-11-12" })).toBe("That day is already a Holiday");
    expect(await field({ kind: "break_week", date: "2026-11-20" })).toBe("That week is already a Break Week");
    expect(await field({ kind: "holiday", date: "2026-11-19" })).toBe("That day is already in a Break Week");
  });

  it("hide weekly classes on every screen's timetable, and carry on after the break", async () => {
    expect(await week("2026-11-09")).toEqual([]); // Thu 12 Nov is a Holiday
    expect(await week("2026-11-16")).toEqual([]); // the Break Week
    expect(await week("2026-11-23")).toEqual(["2026-11-26 normal"]);
  });

  it("reject a manual cancel on a Holiday, but still allow moving a class onto one", async () => {
    const cancel = await a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: lectureId, date: "2026-11-12" } });
    expect(cancel).toMatchObject({ status: 400, json: { error: { fieldErrors: { date: "That isn't a day this class meets in its Semester" } } } });
    const move = await a(changes.POST, "POST", "/session-changes", {
      body: { kind: "reschedule", classSessionId: lectureId, date: "2026-11-05", newDate: "2026-11-12", newStart: "14:00", newEnd: "16:00" },
    });
    expect(move.status).toBe(201);
    expect(await week("2026-11-09")).toEqual(["2026-11-12 rescheduled"]);
  });

  it("leave no class on an off-day in the AI's context", async () => {
    // In a transaction, as the worker's batches read it. Mon 9 Nov, 08:30 in Colombo: the next 21 days.
    const occ = await db.transaction((tx) => pgAdapter(tx, studentId, "group", [], Buffer.alloc(32), new Date("2026-11-09T03:00:00Z")).getOccurrences());
    expect(occ.map((o) => `${o.date} ${o.status}`)).toEqual(["2026-11-12 rescheduled", "2026-11-26 normal"]);
  });

  it("delete one, and its classes come back", async () => {
    const list = (await a(offDays.GET, "GET", `/semesters/${semesterId}/off-days`, { params: { id: semesterId } })).json as { id: string; kind: string }[];
    const week16 = list.find((o) => o.kind === "break_week")!;
    expect((await a(offDay.DELETE, "DELETE", `/off-days/${week16.id}`, { params: { id: week16.id } })).status).toBe(204);
    expect(await week("2026-11-16")).toEqual(["2026-11-19 normal"]);
  });

  it("refuse to turn a move into a cancel once its original day became a Holiday", async () => {
    const move = await a(changes.POST, "POST", "/session-changes", {
      body: { kind: "reschedule", classSessionId: lectureId, date: "2026-11-26", newDate: "2026-11-25", newStart: "14:00", newEnd: "16:00" },
    });
    expect(move.status).toBe(201);
    const holiday = (await add({ kind: "holiday", date: "2026-11-26" })).json;
    const res = await a(change.PATCH, "PATCH", `/session-changes/${move.json.id}`, { params: { id: move.json.id }, body: { expectedVersion: 1, kind: "cancel" } });
    expect(res).toMatchObject({ status: 400, json: { error: { fieldErrors: { date: "That isn't a day this class meets in its Semester" } } } });
    expect(await week("2026-11-23")).toEqual(["2026-11-25 rescheduled"]); // still moved, not cancelled
    await a(offDay.DELETE, "DELETE", `/off-days/${holiday.id}`, { params: { id: holiday.id } });
  });
  it("name today's Holiday in the dashboard's Today block (#45)", async () => {
    const today = todayIn();
    const now = (await a(semesters.POST, "POST", "/semesters", { body: { name: "Now", startDate: addDays(today, -30), endDate: addDays(today, 30) } })).json.id;
    expect((await a(dashboard.GET, "GET", "/dashboard")).json.todayOffDay).toBeNull();
    await a(offDays.POST, "POST", `/semesters/${now}/off-days`, { params: { id: now }, body: { kind: "holiday", date: today, name: "Medin Poya" } });
    expect((await a(dashboard.GET, "GET", "/dashboard")).json.todayOffDay).toEqual({ kind: "holiday", name: "Medin Poya" });
    // and tomorrow's, in its own block (#247)
    await a(offDays.POST, "POST", `/semesters/${now}/off-days`, { params: { id: now }, body: { kind: "holiday", date: addDays(today, 1) } });
    expect((await a(dashboard.GET, "GET", "/dashboard")).json).toMatchObject({ todayOffDay: { name: "Medin Poya" }, tomorrowOffDay: { kind: "holiday", name: null } });
  });

  it("the Timetable's Add holiday goes into the day's own Semester, the current one first (#249)", async () => {
    const s = await seedStudent("around@example.com");
    const empty = client(s.cookie);
    const around = async (date: string) => (await offDaysAround(s.id, date))?.semester.name ?? null;
    expect(await around("2030-03-01")).toBeNull();
    const add = async (name: string, startDate: string, endDate: string) => (await empty(semesters.POST, "POST", "/semesters", { body: { name, startDate, endDate } })).json.id as string;
    await add("Current", "2030-01-01", "2030-04-30");
    const next = await add("Next", "2030-04-01", "2030-08-31");
    expect([await around("2030-03-01"), await around("2030-04-15"), await around("2030-06-01"), await around("2031-01-01")]).toEqual(["Current", "Current", "Next", "Current"]);
    await db.update(semester).set({ archivedAt: new Date() }).where(eq(semester.id, next));
    expect(await around("2030-06-01")).toBe("Current");
  });
});
