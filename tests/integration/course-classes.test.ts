// Seam: GET /courses/:id/class-sessions against a real Postgres (#208): a Course's weekly classes as its page on the website lists them.
import { beforeAll, expect, it } from "vitest";
import * as z from "zod";
import * as classSession from "@/app/api/v1/class-sessions/[id]/route";
import * as archive from "@/app/api/v1/courses/[id]/archive/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as courseRoute from "@/app/api/v1/courses/[id]/route";
import * as groups from "@/app/api/v1/courses/[id]/session-groups/route";
import * as courses from "@/app/api/v1/courses/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { createClassSession } from "@/server/data/timetable";
import { ClassSessionCreate, CourseClassSession } from "@/shared/schemas/timetable";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let b: ReturnType<typeof client>;
let studentId: string;
let semesterId: string;
let courseId: string;

const read = (id = courseId, who = a, opts = {}) => who(classSessions.GET, "GET", `/courses/${id}/class-sessions`, { params: { id }, ...opts });
const add = async (body: object, id = courseId) => (await a(classSessions.POST, "POST", `/courses/${id}/class-sessions`, { params: { id }, body })).json.id as string;
const addCourse = async (code: string) => (await a(courses.POST, "POST", "/courses", { body: { semesterId, code, name: "Example Course", colour: "blue" } })).json.id as string;
const NOT_FOUND = { status: 404, json: { error: { code: "NOT_FOUND" } } };

beforeAll(async () => {
  await resetData();
  const s = await seedStudent("a@example.com");
  studentId = s.id;
  a = client(s.cookie);
  b = client((await seedStudent("b@example.com")).cookie);
  semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  courseId = await addCourse("EX2010");
});

it("a Course with no classes is an empty list", async () => {
  expect(await read()).toMatchObject({ status: 200, json: [] });
});

it("every field the Course page shows, by weekday, then start time, then first date; not another Course's or a deleted class", async () => {
  // Added out of order.
  const friday = await add({ kind: "lab", weekday: 5, startTime: "08:00", endTime: "10:00", location: "Lab 1", repeatEveryWeeks: 2, startsWeek: 2 });
  const dated = (await createClassSession(studentId, courseId, ClassSessionCreate.parse({ kind: "lecture", weekday: 1, startTime: "10:00", endTime: "12:00" }), "2026-11-16")).id;
  const late = await add({ kind: "tutorial", weekday: 1, startTime: "13:00", endTime: "14:00" });
  const undated = await add({ kind: "lecture", weekday: 1, startTime: "10:00", endTime: "11:00" });
  const early = await add({ kind: "tutorial", weekday: 1, startTime: "08:00", endTime: "09:00" });
  const deleted = await add({ kind: "lab", weekday: 2, startTime: "08:00", endTime: "09:00" });
  await a(classSession.DELETE, "DELETE", `/class-sessions/${deleted}`, { params: { id: deleted }, query: { expectedVersion: "1" } });
  await add({ kind: "lab", weekday: 3, startTime: "08:00", endTime: "09:00" }, await addCourse("EX2020"));

  const { status, json } = await read();
  expect(status).toBe(200);
  expect(json.map((s: CourseClassSession) => s.id)).toEqual([early, undated, dated, late, friday]);
  expect(json[2]).toMatchObject({ effectiveFrom: "2026-11-16", effectiveUntil: null });
  expect(json[4]).toEqual({
    id: friday, courseId, kind: "lab", weekday: 5, startTime: "08:00", endTime: "10:00", location: "Lab 1", repeatEveryWeeks: 2, startsWeek: 2,
    sessionGroupId: null, sessionGroupName: null, otherSessionGroup: false, effectiveFrom: null, effectiveUntil: null, version: 1,
  });
  expect(z.array(CourseClassSession).parse(json)).toEqual(json); // parsing drops a field the schema doesn't know
});

it("each class's Session Group by name, and another group's class marked once the Student has picked theirs", async () => {
  const id = await addCourse("EX2030");
  const group = async (name: string) => (await a(groups.POST, "POST", `/courses/${id}/session-groups`, { params: { id }, body: { name } })).json.id as string;
  const A = await group("Group A"), B = await group("Group B");
  await add({ kind: "lecture", weekday: 1, startTime: "08:00", endTime: "09:00" }, id);
  await add({ kind: "lab", weekday: 2, startTime: "08:00", endTime: "09:00", sessionGroupId: A }, id);
  await add({ kind: "lab", weekday: 3, startTime: "08:00", endTime: "09:00", sessionGroupId: B }, id);
  const shown = async () => (await read(id)).json.map((s: CourseClassSession) => [s.sessionGroupId, s.sessionGroupName, s.otherSessionGroup]);
  expect(await shown()).toEqual([[null, null, false], [A, "Group A", false], [B, "Group B", false]]);
  await a(courseRoute.PATCH, "PATCH", `/courses/${id}`, { params: { id }, body: { mySessionGroupId: B } });
  expect(await shown()).toEqual([[null, null, false], [A, "Group A", true], [B, "Group B", false]]);
});

it("an archived Course's classes, as its page still shows them", async () => {
  const id = await addCourse("EX2040");
  const lecture = await add({ kind: "lecture", weekday: 1, startTime: "08:00", endTime: "09:00" }, id);
  await a(archive.POST, "POST", `/courses/${id}/archive`, { params: { id } });
  expect(await read(id)).toMatchObject({ status: 200, json: [{ id: lecture }] });
});

it("404 for another Student's Course, an unknown id and a malformed id", async () => {
  expect(await read(courseId, b)).toMatchObject(NOT_FOUND);
  expect(await read("00000000-0000-4000-8000-000000000000")).toMatchObject(NOT_FOUND);
  expect(await read("not-an-id")).toMatchObject(NOT_FOUND);
});

it("401 when signed out", async () => {
  expect(await read(courseId, a, { cookie: null })).toMatchObject({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } });
});
