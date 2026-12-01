// Seam: Notes (#55) against a real Postgres: create, read, save with a version, a stale save (409 with the current
// Note), a refused body, the plain text kept for search, deleting, and another Student getting 404.
import { beforeAll, describe, expect, it } from "vitest";
import * as courseNotes from "@/app/api/v1/courses/[id]/notes/route";
import * as courses from "@/app/api/v1/courses/route";
import * as notes from "@/app/api/v1/notes/[id]/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { pool } from "@/server/db/client";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let b: ReturnType<typeof client>;
let courseId: string;
const body = (t: string) => ({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Trees" }] }, { type: "paragraph", content: [{ type: "text", text: t }] }] });

beforeAll(async () => {
  await resetData();
  a = client((await seedStudent("a@example.com")).cookie);
  b = client((await seedStudent("b@example.com")).cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
});

describe("Notes", () => {
  let id: string;
  it("create, list, read and save with the version; the plain text is kept for search", async () => {
    const created = await a(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title: " Week 5 " } });
    expect(created).toMatchObject({ status: 201, json: { title: "Week 5", version: 1, courseCode: "CS2010", body: { type: "doc" } } });
    id = created.json.id;
    expect((await a(courseNotes.GET, "GET", `/courses/${courseId}/notes`, { params: { id: courseId } })).json).toMatchObject([{ id, title: "Week 5" }]);
    const saved = await a(notes.PATCH, "PATCH", `/notes/${id}`, { params: { id }, body: { expectedVersion: 1, body: body("AVL rotations") } });
    expect(saved.json).toMatchObject({ version: 2, body: body("AVL rotations") });
    expect((await pool.query("select body_text from note where id = $1", [id])).rows[0].body_text).toBe("Trees AVL rotations");
  });

  it("answer a stale save with 409 and the current Note, and refuse a body that isn't allowed", async () => {
    const stale = await a(notes.PATCH, "PATCH", `/notes/${id}`, { params: { id }, body: { expectedVersion: 1, body: body("from my phone") } });
    expect(stale).toMatchObject({ status: 409, json: { error: { code: "CONFLICT", current: { version: 2, body: body("AVL rotations") } } } });
    const bad = await a(notes.PATCH, "PATCH", `/notes/${id}`, { params: { id }, body: { expectedVersion: 2, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }] }] } } });
    expect(bad).toMatchObject({ status: 400, json: { error: { fieldErrors: { body: "Links must start with https://, http:// or mailto:" } } } });
  });

  it("give another Student 404 for every Note endpoint, then delete", async () => {
    for (const res of [
      await b(notes.GET, "GET", `/notes/${id}`, { params: { id } }),
      await b(notes.PATCH, "PATCH", `/notes/${id}`, { params: { id }, body: { expectedVersion: 2, title: "hijacked" } }),
      await b(notes.DELETE, "DELETE", `/notes/${id}`, { params: { id } }),
      await b(courseNotes.GET, "GET", `/courses/${courseId}/notes`, { params: { id: courseId } }),
      await b(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title: "x" } }),
    ]) expect(res).toMatchObject({ status: 404, json: { error: { code: "NOT_FOUND" } } });
    expect((await a(notes.DELETE, "DELETE", `/notes/${id}`, { params: { id } })).status).toBe(204);
    expect((await a(notes.GET, "GET", `/notes/${id}`, { params: { id } })).status).toBe(404);
  });
});
