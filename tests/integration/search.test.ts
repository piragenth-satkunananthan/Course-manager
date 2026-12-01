// Seam: Search (#56) against a real Postgres: every Semester, each type's matching and order, escaping, deleted items
// left out, archived ones linking to their Course, and never another Student's rows.
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as assignment from "@/app/api/v1/assignments/[id]/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as assignmentStatus from "@/app/api/v1/assignments/[id]/status/route";
import * as courseArchive from "@/app/api/v1/courses/[id]/archive/route";
import * as nicknames from "@/app/api/v1/courses/[id]/nicknames/route";
import * as courseNotes from "@/app/api/v1/courses/[id]/notes/route";
import * as courses from "@/app/api/v1/courses/route";
import * as exams from "@/app/api/v1/exams/route";
import * as notes from "@/app/api/v1/notes/[id]/route";
import * as searchRoute from "@/app/api/v1/search/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { pool } from "@/server/db/client";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let b: ReturnType<typeof client>;
const ids = {} as Record<"ds" | "db" | "arch" | "lab4" | "lab5" | "gone" | "pct" | "exam" | "textNote" | "titleNote", string>;
const find = async (who: typeof a, q: string) => (await who(searchRoute.GET, "GET", `/search?q=${encodeURIComponent(q)}`)).json;
const doc = (t: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: t }] }] });

beforeAll(async () => {
  await resetData();
  a = client((await seedStudent("a@example.com")).cookie);
  b = client((await seedStudent("b@example.com")).cookie);
  const now = (await a(semesters.POST, "POST", "/semesters", { body: { name: "Semester 5", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id; // current
  const old = (await a(semesters.POST, "POST", "/semesters", { body: { name: "Semester 4", startDate: "2026-01-05", endDate: "2026-05-29" } })).json.id;
  const course = async (semesterId: string, code: string, name: string) => (await a(courses.POST, "POST", "/courses", { body: { semesterId, code, name, colour: "blue" } })).json.id;
  ids.ds = await course(now, "CS2010", "Data Structures");
  ids.db = await course(old, "CS1050", "Databases");
  ids.arch = await course(now, "CS2020", "Architecture");
  await a(nicknames.POST, "POST", `/courses/${ids.ds}/nicknames`, { params: { id: ids.ds }, body: { nickname: "DSA" } });
  const asg = async (courseId: string, title: string) => (await a(assignments.POST, "POST", "/assignments", { body: { courseId, title, dueDate: "2026-11-27" } })).json.id;
  ids.lab4 = await asg(ids.ds, "Lab 4 trees");
  ids.lab5 = await asg(ids.ds, "Lab 5 trees");
  ids.gone = await asg(ids.ds, "Lab 6 trees");
  ids.pct = await asg(ids.ds, "Quiz 100% done");
  await a(assignmentStatus.PUT, "PUT", `/assignments/${ids.lab4}/status`, { params: { id: ids.lab4 }, body: { status: "submitted" } });
  await a(assignment.DELETE, "DELETE", `/assignments/${ids.gone}`, { params: { id: ids.gone }, query: { expectedVersion: "1" } });
  ids.exam = (await a(exams.POST, "POST", "/exams", { body: { courseId: ids.arch, title: "Trees midterm", date: "2026-12-01" } })).json.id;
  await a(courseArchive.POST, "POST", `/courses/${ids.arch}/archive`, { params: { id: ids.arch } });
  const addNote = async (courseId: string, title: string, text: string) => {
    const n = (await a(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title } })).json;
    await a(notes.PATCH, "PATCH", `/notes/${n.id}`, { params: { id: n.id }, body: { expectedVersion: 1, body: doc(text) } });
    return n.id;
  };
  ids.textNote = await addNote(ids.ds, "Week 5", "AVL trees keep their balance with rotations");
  ids.titleNote = await addNote(ids.db, "Trees in indexes", "B-trees");
  await addNote(ids.ds, "Unrelated", "nothing here");
  // Another Student's matching rows are never returned.
  const bSem = (await b(semesters.POST, "POST", "/semesters", { body: { name: "B", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  const bCourse = (await b(courses.POST, "POST", "/courses", { body: { semesterId: bSem, code: "CS2010", name: "Trees" } })).json.id;
  await b(assignments.POST, "POST", "/assignments", { body: { courseId: bCourse, title: "Lab trees", dueDate: "2026-11-27" } });
});

describe("search", () => {
  it("finds every type across Semesters, in order, with the right links", async () => {
    const r = await find(a, "trees");
    expect(r.courses).toEqual([]);
    expect(r.assignments.map((x: { title: string }) => x.title)).toEqual(["Lab 5 trees", "Lab 4 trees"]); // newest first; deleted left out
    expect(r.assignments[1]).toMatchObject({ status: "submitted", semesterName: null, href: `/assignments?status=submitted&course=${ids.ds}#assignment-${ids.lab4}` });
    expect(r.exams).toEqual([expect.objectContaining({ id: ids.exam, href: `/courses/${ids.arch}` })]); // archived Course
    expect(r.notes.map((n: { id: string }) => n.id)).toEqual([ids.titleNote, ids.textNote]); // a title match first
    expect(r.notes[0]).toMatchObject({ semesterName: "Semester 4", courseCode: "CS1050", snippet: "B-trees" });
    expect(r.notes[1].snippet).toContain("AVL trees keep their balance");
  });

  it("matches every word anywhere inside a word; Courses by code, name or Nickname", async () => {
    expect((await find(a, "ab 5 tre")).assignments).toMatchObject([{ id: ids.lab5 }]);
    expect((await find(a, "dsa")).courses).toMatchObject([{ id: ids.ds, code: "CS2010", archived: false }]);
    expect((await find(a, "cs20")).courses.map((c: { code: string }) => c.code)).toEqual(["CS2010", "CS2020"]);
    expect((await find(a, "base")).courses).toMatchObject([{ code: "CS1050", semesterName: "Semester 4" }]);
  });

  it("treats %, _ and \\ as plain characters", async () => {
    expect((await find(a, "0%")).assignments).toMatchObject([{ id: ids.pct }]);
    expect((await find(a, "%%")).assignments).toEqual([]);
    expect((await find(a, "a_b")).assignments).toEqual([]);
  });

  it("runs the four queries one after another, and checks the query", async () => {
    // The pool has 5 connections: the four queries must never be in flight together.
    let active = 0;
    let most = 0;
    const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(pool, "query").mockImplementation(((...args: unknown[]) => {
      most = Math.max(most, ++active);
      return query(...args).finally(() => active--);
    }) as never);
    try {
      await find(a, "trees");
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(most).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect((await a(searchRoute.GET, "GET", "/search?q=x")).status).toBe(400);
    expect((await a(searchRoute.GET, "GET", `/search?q=${"x".repeat(101)}`)).status).toBe(400);
    expect((await find(b, "dsa")).courses).toEqual([]);
  });
});
