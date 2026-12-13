// Seam: Session Groups (#47) against a real Postgres: the group endpoints, the pick and class fields, the group filter
// in the timetable every screen reads and in the AI's context, and deleting a Course or the account with groups.
import { beforeAll, describe, expect, it } from "vitest";
import * as deleteAccount from "@/app/api/v1/account/delete/route";
import * as classSession from "@/app/api/v1/class-sessions/[id]/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as courseRoute from "@/app/api/v1/courses/[id]/route";
import * as groups from "@/app/api/v1/courses/[id]/session-groups/route";
import * as courses from "@/app/api/v1/courses/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as group from "@/app/api/v1/session-groups/[id]/route";
import * as changes from "@/app/api/v1/session-changes/route";
import * as timetable from "@/app/api/v1/timetable/route";
import { db, pool } from "@/server/db/client";
import { pgAdapter } from "@/server/data/ai-context";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let studentId: string;
let semesterId: string;
let courseId: string;
let A: string, B: string;
let labA: string, labB: string, lecture: string;

const addGroup = (name: string, course = courseId) => a(groups.POST, "POST", `/courses/${course}/session-groups`, { params: { id: course }, body: { name } });
const addClass = (body: object, course = courseId) => a(classSessions.POST, "POST", `/courses/${course}/class-sessions`, { params: { id: course }, body });
const pick = (mySessionGroupId: string | null, course = courseId) => a(courseRoute.PATCH, "PATCH", `/courses/${course}`, { params: { id: course }, body: { mySessionGroupId } });
// Semester Mon 2 – Fri 27 Nov 2026: the week of 9 Nov.
const week = async () => ((await a(timetable.GET, "GET", "/timetable", { query: { week: "2026-11-09" } })).json as { classSessionId: string }[]).map((o) => o.classSessionId);

beforeAll(async () => {
  await resetData();
  const s = await seedStudent("a@example.com");
  a = client(s.cookie);
  studentId = s.id;
  semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
});

describe("Session Group endpoints", () => {
  it("add groups, refuse a name already used in the Course (ignoring case), and rename one", async () => {
    A = (await addGroup("Group A")).json.id;
    const b = await addGroup("Group X");
    expect(b).toMatchObject({ status: 201, json: { courseId, name: "Group X" } });
    B = b.json.id;
    expect((await addGroup("group a")).json.error.fieldErrors.name).toBe("This Course already has a Session Group with that name");
    expect((await a(group.PATCH, "PATCH", `/session-groups/${B}`, { params: { id: B }, body: { name: "Group B" } })).json).toMatchObject({ name: "Group B" });
    expect((await a(courseRoute.GET, "GET", `/courses/${courseId}`, { params: { id: courseId } })).json).toMatchObject({ sessionGroups: [{ name: "Group A" }, { name: "Group B" }], mySessionGroupId: null });
  });

  it("tie classes to a group of their own Course only", async () => {
    labA = (await addClass({ kind: "lab", weekday: 1, startTime: "14:00", endTime: "16:00", sessionGroupId: A })).json.id;
    labB = (await addClass({ kind: "lab", weekday: 2, startTime: "14:00", endTime: "16:00", sessionGroupId: B })).json.id;
    lecture = (await addClass({ kind: "lecture", weekday: 4, startTime: "10:00", endTime: "12:00" })).json.id;
    const other = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "MA2001", name: "Stats", colour: "pink" } })).json.id;
    const otherGroup = (await addGroup("Group A", other)).json.id;
    expect((await addClass({ kind: "lab", weekday: 3, startTime: "08:00", endTime: "10:00", sessionGroupId: otherGroup })).json.error.fieldErrors.sessionGroupId).toBe("Choose a Session Group of this Course");
    expect((await pick(otherGroup)).json.error.fieldErrors.mySessionGroupId).toBe("Choose a Session Group of this Course");
    const res = await a(classSession.PATCH, "PATCH", `/class-sessions/${lecture}`, { params: { id: lecture }, body: { sessionGroupId: otherGroup, expectedVersion: 1 } });
    expect(res.status).toBe(400);
  });

  it("show every group's classes until one is picked, then only that group's plus classes for everyone", async () => {
    expect((await week()).sort()).toEqual([labA, labB, lecture].sort());
    expect((await pick(B)).json).toMatchObject({ mySessionGroupId: B });
    expect((await week()).sort()).toEqual([labB, lecture].sort());
    const ctx = await db.transaction((tx) => pgAdapter(tx, studentId, "group", [], Buffer.alloc(32), new Date("2026-11-09T03:00:00Z")).getOccurrences());
    expect(ctx.map((o) => o.classSessionId)).not.toContain(labA);
    expect(ctx.map((o) => o.classSessionId)).toEqual(expect.arrayContaining([labB, lecture]));
  });

  it("name each tied class's Session Group on its Occurrences (#48)", async () => {
    const occ = (await a(timetable.GET, "GET", "/timetable", { query: { week: "2026-11-09" } })).json as { classSessionId: string; sessionGroupName: string | null }[];
    expect(occ.find((o) => o.classSessionId === labB)?.sessionGroupName).toBe("Group B");
    expect(occ.find((o) => o.classSessionId === lecture)?.sessionGroupName).toBeNull();
    const extra = await a(changes.POST, "POST", "/session-changes", { body: { kind: "extra", courseId, sessionKind: "lab", date: "2026-11-13", start: "08:00", end: "10:00" } });
    const withExtra = (await a(timetable.GET, "GET", "/timetable", { query: { week: "2026-11-09" } })).json as { sessionChangeId: string | null; sessionGroupName: string | null }[];
    expect(withExtra.find((o) => o.sessionChangeId === extra.json.id)?.sessionGroupName).toBeNull();
  });

  it("refuse to delete a group that still has classes; deleting your own group clears your pick", async () => {
    expect(await a(group.DELETE, "DELETE", `/session-groups/${B}`, { params: { id: B } })).toMatchObject({ status: 409, json: { error: { code: "CONFLICT", message: "Group B has 1 class. Change or delete it first." } } });
    const C = (await addGroup("Group C")).json.id;
    await pick(C);
    expect((await a(group.DELETE, "DELETE", `/session-groups/${C}`, { params: { id: C } })).status).toBe(204);
    expect((await a(courseRoute.GET, "GET", `/courses/${courseId}`, { params: { id: courseId } })).json.mySessionGroupId).toBeNull();
  });

  it("delete a Course with groups and tied classes, then the whole account", async () => {
    await pick(A);
    const res = await a(courseRoute.DELETE, "DELETE", `/courses/${courseId}`, { params: { id: courseId }, query: { confirmCode: "CS2010" } });
    expect(res.status).toBe(204);
    expect((await pool.query("select count(*)::int as n from session_group where course_id = $1", [courseId])).rows[0].n).toBe(0);
    // Another Course with a group, a tied class and a pick, then the account.
    const other = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "PH1001", name: "Physics", colour: "olive" } })).json.id;
    const g = (await addGroup("Group A", other)).json.id;
    await addClass({ kind: "lab", weekday: 5, startTime: "08:00", endTime: "10:00", sessionGroupId: g }, other);
    await pick(g, other);
    expect((await a(deleteAccount.POST, "POST", "/account/delete", { body: { password: "correct horse battery" } })).status).toBe(204);
    expect((await pool.query("select count(*)::int as n from session_group where student_id = $1", [studentId])).rows[0].n).toBe(0);
  });
});
