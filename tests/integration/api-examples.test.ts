// Seam: the replies in tests/api-examples/ are what the real routes send (#191). The Android app's tests read the same
// files, and a phone may run an old version of the app: never remove or rename a field, or make one optional or null that
// wasn't; that needs /api/v2. After adding something, write the files again with `-u` and read the difference:
//   npx vitest run --project integration tests/integration/api-examples.test.ts -u
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as activity from "@/app/api/v1/activity/route";
import * as attachmentFile from "@/app/api/v1/attachments/[id]/file/route";
import * as classFile from "@/app/api/v1/class-files/[id]/file/route";
import * as assignment from "@/app/api/v1/assignments/[id]/route";
import * as status from "@/app/api/v1/assignments/[id]/status/route";
import * as deleteAccount from "@/app/api/v1/account/delete/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as attendance from "@/app/api/v1/attendance/route";
import * as attendanceBulk from "@/app/api/v1/attendance/bulk/route";
import * as undo from "@/app/api/v1/auto-changes/[id]/undo/route";
import * as calendar from "@/app/api/v1/calendar/route";
import * as courses from "@/app/api/v1/courses/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as notes from "@/app/api/v1/courses/[id]/notes/route";
import * as note from "@/app/api/v1/notes/[id]/route";
import * as exams from "@/app/api/v1/exams/route";
import * as exam from "@/app/api/v1/exams/[id]/route";
import * as phone from "@/app/api/v1/phone/route";
import * as dismiss from "@/app/api/v1/possibly-missed/[id]/dismiss/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as settings from "@/app/api/v1/settings/route";
import { pool } from "@/server/db/client";
import type { Banner } from "@/shared/schemas/dashboard";
import { PASSWORD, resetData } from "./api";
import { BANNERS, CA_TEST, CLASS_FILE, DELETED, EMAIL, isFiller, KEPT, LECTURES, MOVED, NOTE, NOTHING_MUCH, NOW, PDF, PRACTICAL, REPORT, seedAccount, seedActivity, seedBreakWeek, seedDashboard, seedHealthy, seedLists, seedTimetable } from "./api-examples-seed";
import { AppClient } from "./app-client";

let app: AppClient;
const example = (name: string) => `../api-examples/${name}.json`;
const request = (name: string) => JSON.parse(readFileSync(new URL(example(name), import.meta.url), "utf8"));
const text = (json: unknown) => `${JSON.stringify(json, null, 2)}\n`;
const home = async () => {
  const res = await app.call(dashboard.GET, "GET", "/api/v1/dashboard");
  expect(res.status).toBe(200);
  return res.json;
};
const NEW_ID = "00000000-0000-4000-8000-000000000399"; // in place of a random one
/** An error as an example: its request's id is random. */
const errorText = (json: { error: object }) => text({ error: { ...json.error, requestId: "00000000-0000-4000-8000-000000000000" } });
const setStatus = (body: unknown, id = REPORT, origin?: string) => app.call(status.PUT, "PUT", `/api/v1/assignments/${id}/status`, { id, body, origin });

beforeEach(async () => {
  await resetData();
  await pool.query("truncate health_signal");
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  app = new AppClient();
});
afterEach(async () => {
  vi.useRealTimers();
  await pool.query("truncate health_signal"); // hangs off no Student, so resetData leaves it
});

it("sign-in", async () => {
  await seedAccount();
  const { status, json } = await app.signIn(EMAIL, PASSWORD);
  expect(status).toBe(200);
  expect(json.token).toMatch(/^\w{32}$/); // random
  await expect(text({ ...json, token: "made-up-token" })).toMatchFileSnapshot(example("sign-in"));
});

it("sign-in's errors, which are Better Auth's and not the API's shape", async () => {
  await seedAccount();
  const errors: Record<number, unknown> = {};
  const keep = async (tried: ReturnType<AppClient["signIn"]>) => {
    const { status, json } = await tried;
    errors[status] = json;
  };
  await keep(app.signIn("not an email", PASSWORD));
  for (let i = 0; i < 5; i++) await keep(app.signIn(EMAIL, "wrong password!!"));
  expect(Object.keys(errors)).toEqual(["400", "401", "429"]);
  await expect(text(errors)).toMatchFileSnapshot(example("sign-in-errors"));
});

it("a dashboard with every section, banner and kind of item", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  // At most two banners come at once, so the example joins those of three states. Nothing else differs between them.
  const banners: Banner[] = [];
  let reply;
  for (const raise of Object.values(BANNERS)) {
    await raise();
    const now = await home();
    expect(now.banners.length).toBeLessThanOrEqual(2);
    banners.push(...now.banners);
    if (reply) expect({ ...now, banners: [] }).toEqual({ ...reply, banners: [] });
    reply = now;
  }
  await expect(text({ ...reply, banners })).toMatchFileSnapshot(example("dashboard"));
});

it("the lists behind Deadlines, archived Courses and Semesters included", async () => {
  await seedLists();
  await app.signIn(EMAIL, PASSWORD);
  for (const [name, handler] of Object.entries({ assignments: assignments.GET, exams: exams.GET, courses: courses.GET, semesters: semesters.GET })) {
    const { status, json } = await app.call(handler, "GET", `/api/v1/${name}`);
    expect(status).toBe(200);
    await expect(text(json)).toMatchFileSnapshot(example(name));
  }
});

it("two months of the timetable, with everything a day can have", async () => {
  await seedTimetable();
  await app.signIn(EMAIL, PASSWORD);
  for (const month of ["2026-11", "2026-12"]) {
    const { status, json } = await app.call(calendar.GET, "GET", `/api/v1/calendar?month=${month}`);
    expect(status).toBe(200);
    await expect(text(json)).toMatchFileSnapshot(example(`calendar-${month}`));
  }
});

it("an empty dashboard: a new Student's", async () => {
  await seedAccount();
  await seedHealthy();
  await app.signIn(EMAIL, PASSWORD);
  await expect(text(await home())).toMatchFileSnapshot(example("dashboard-empty"));
});

it("a dashboard in a Break Week, with sections hidden", async () => {
  await seedBreakWeek();
  await seedHealthy();
  await app.signIn(EMAIL, PASSWORD);
  await expect(text(await home())).toMatchFileSnapshot(example("dashboard-break-week"));
});

it("an Assignment ticked Submitted", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  const { status, json } = await setStatus({ status: "submitted" });
  expect(status).toBe(200);
  await expect(text(json)).toMatchFileSnapshot(example("assignment-status"));
});

it("an Assignment added, changed, refused and deleted, with the very bodies the app sends", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  const added = await app.call(assignments.POST, "POST", "/api/v1/assignments", { body: request("assignment-new-request") });
  expect(added.status).toBe(201);
  const newId = "00000000-0000-4000-8000-000000000399";
  await expect(text({ ...added.json, id: newId })).toMatchFileSnapshot(example("assignment-new")); // its id is random
  const one = (id: string) => `/api/v1/assignments/${id}`;
  const changed = await app.call(assignment.PATCH, "PATCH", one(REPORT), { id: REPORT, body: request("assignment-edit-request") });
  expect(changed.status).toBe(200);
  await expect(text(changed.json)).toMatchFileSnapshot(example("assignment-edit"));
  const empty = await app.call(assignments.POST, "POST", "/api/v1/assignments", { body: request("assignment-empty-request") });
  expect(empty.status).toBe(400);
  empty.json.error.requestId = "00000000-0000-4000-8000-000000000000"; // random
  await expect(text(empty.json)).toMatchFileSnapshot(example("assignment-empty"));
  const deleted = await app.call(assignment.DELETE, "DELETE", `${one(REPORT)}?expectedVersion=${changed.json.version}`, { id: REPORT });
  expect([deleted.status, deleted.json]).toEqual([204, null]);
});

it("an Exam added, changed to TBA, refused and deleted, with the very bodies the app sends", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  const added = await app.call(exams.POST, "POST", "/api/v1/exams", { body: request("exam-new-request") });
  expect(added.status).toBe(201);
  await expect(text({ ...added.json, id: NEW_ID })).toMatchFileSnapshot(example("exam-new"));
  const change = (body: unknown) => app.call(exam.PATCH, "PATCH", `/api/v1/exams/${CA_TEST}`, { id: CA_TEST, body });
  const undated = await change(request("exam-no-date-request"));
  expect(undated.status).toBe(400);
  await expect(errorText(undated.json)).toMatchFileSnapshot(example("exam-no-date"));
  const changed = await change(request("exam-edit-request"));
  expect(changed.status).toBe(200);
  await expect(text(changed.json)).toMatchFileSnapshot(example("exam-edit"));
  const deleted = await app.call(exam.DELETE, "DELETE", `/api/v1/exams/${CA_TEST}?expectedVersion=${changed.json.version}`, { id: CA_TEST });
  expect([deleted.status, deleted.json]).toEqual([204, null]);
});

it("an Exam that changed meanwhile, with the very body the app sends", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  const change = (body: unknown) => app.call(exam.PATCH, "PATCH", `/api/v1/exams/${CA_TEST}`, { id: CA_TEST, body });
  expect((await change({ expectedVersion: 1, date: "2026-11-24", location: "Hall 4" })).status).toBe(200);
  const refused = await change(request("exam-edit-request"));
  expect(refused.status).toBe(409);
  await expect(errorText(refused.json)).toMatchFileSnapshot(example("exam-changed"));
});

it("the Activity Log, with every kind of entry, and its second page", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const page = async (query: string) => {
    const { status, json } = await app.call(activity.GET, "GET", `/api/v1/activity?${query}`);
    expect(status).toBe(200);
    return json;
  };
  const first = await page("filter=all");
  expect(first.items).toHaveLength(50);
  expect(isFiller(first.items.at(-1))).toBe(true);
  // The example leaves the fillers out: they are all alike. Nothing else differs.
  await expect(text({ ...first, items: first.items.filter((i: { id?: string }) => !isFiller(i)) })).toMatchFileSnapshot(example("activity"));
  const older = await page(`filter=all&cursor=${encodeURIComponent(first.nextCursor)}`);
  await expect(text(older)).toMatchFileSnapshot(example("activity-older"));
  for (const filter of ["changes", "attention"]) await expect(text(await page(`filter=${filter}`))).toMatchFileSnapshot(example(`activity-${filter}`));
});

it("an Auto Change undone, and one that can't be", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const press = (id: string) => app.call(undo.POST, "POST", `/api/v1/auto-changes/${id}/undo`, { id, body: {} });
  const undone = await press(MOVED);
  expect(undone.status).toBe(200);
  await expect(text(undone.json)).toMatchFileSnapshot(example("auto-change-undone"));
  const blocked = await press(KEPT);
  expect(blocked.status).toBe(409);
  await expect(errorText(blocked.json)).toMatchFileSnapshot(example("undo-blocked"));
});

it("an Assignment added from a Possibly Missed message, once, and a message dismissed", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const add = () => app.call(assignments.POST, "POST", "/api/v1/assignments", { body: request("assignment-from-message-request") });
  const added = await add();
  expect(added.status).toBe(201);
  await expect(text({ ...added.json, id: NEW_ID })).toMatchFileSnapshot(example("assignment-from-message"));
  const again = await add();
  expect(again.status).toBe(409);
  await expect(errorText(again.json)).toMatchFileSnapshot(example("message-already-added"));
  expect(await app.call(dismiss.POST, "POST", `/api/v1/possibly-missed/${NOTHING_MUCH}/dismiss`, { id: NOTHING_MUCH, body: {} })).toMatchObject({ status: 204, json: null });
});

it("Attendance marked too early, marked and cleared, with the very bodies the app sends", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  const mark = (body: unknown) => app.call(attendance.PUT, "PUT", "/api/v1/attendance", { body });
  const moved = request("attendance-weekly-request"), extra = request("attendance-extra-request");
  // The class moved from yesterday to 15:00 today hasn't started at 10:30.
  const early = await mark(moved);
  expect(early.status).toBe(400);
  early.json.error.requestId = "00000000-0000-4000-8000-000000000000"; // random
  await expect(text(early.json)).toMatchFileSnapshot(example("attendance-not-started"));
  vi.setSystemTime(new Date("2026-11-19T15:30:00+05:30"));
  for (const [name, body] of Object.entries({ weekly: moved, extra })) {
    const { status, json } = await mark(body);
    expect(status).toBe(200);
    await expect(text(json)).toMatchFileSnapshot(example(`attendance-${name}`));
  }
  const marks = () => pool.query("select id from attendance where occurrence_date = '2026-11-18' or session_change_id is not null");
  expect((await marks()).rowCount).toBe(2);
  // Cleared, and cleared again: a phone that got no answer may ask twice.
  for (const key of [`classSessionId=${moved.classSessionId}&date=${moved.date}`, `sessionChangeId=${extra.sessionChangeId}`].flatMap((k) => [k, k])) {
    expect(await app.call(attendance.DELETE, "DELETE", `/api/v1/attendance?${key}`)).toMatchObject({ status: 204, json: null });
  }
  expect((await marks()).rowCount).toBe(0);
});

it("what Attendance and a Course's page read, and Mark all shown as Present, with the very body the app sends", async () => {
  await seedTimetable();
  await app.signIn(EMAIL, PASSWORD);
  const read = async (name: string, handler: Parameters<AppClient["call"]>[0], path: string, id?: string) => {
    const { status, json } = await app.call(handler, "GET", `/api/v1/${path}`, { id });
    expect(status).toBe(200);
    await expect(text(json)).toMatchFileSnapshot(example(name));
    return json;
  };
  await read("attendance-all", attendance.GET, "attendance?show=all");
  expect(await read("course-classes", classSessions.GET, `courses/${PRACTICAL}/class-sessions`, PRACTICAL)).toHaveLength(3);
  expect((await read("course-notes", notes.GET, `courses/${PRACTICAL}/notes`, PRACTICAL))[0].fromWhatsApp).toBe(true);

  const marks = async () => (await pool.query("select class_session_id, occurrence_date::text, session_change_id, status from attendance order by 1, 2, 3")).rows;
  const before = await marks();
  const body = request("attendance-bulk-request");
  expect(body).toEqual({ courseId: LECTURES });
  const markAll = () => app.call(attendanceBulk.POST, "POST", "/api/v1/attendance/bulk", { body });
  const marked = await markAll();
  expect(marked.status).toBe(200);
  await expect(text(marked.json)).toMatchFileSnapshot(example("attendance-bulk"));
  // A phone that got no answer may ask twice; and a mark that was there is never changed.
  expect(await markAll()).toMatchObject({ status: 200, json: { marked: 0 } });
  const after = await marks();
  expect(after).toEqual(expect.arrayContaining(before));
  expect(after).toHaveLength(before.length + marked.json.marked);
});

it("a Note with every block and style, and where its files and a Class File can be read", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const { status, json } = await app.call(note.GET, "GET", `/api/v1/notes/${NOTE}`, { id: NOTE });
  expect(status).toBe(200);
  await expect(text(json)).toMatchFileSnapshot(example("note"));

  // No example file: the reply is a 302 without a body, and its link is new every time. The app reads only the link.
  for (const [handler, path, id] of [[attachmentFile.GET, "attachments", PDF], [classFile.GET, "class-files", CLASS_FILE]] as const) {
    const res = await app.call(handler, "GET", `/api/v1/${path}/${id}/file`, { id });
    expect(res.status).toBe(302);
    const link = new URL(res.headers.get("location")!);
    expect(link.searchParams.get("sp")).toBe("r"); // read, and nothing else
    expect(link.searchParams.get("sig")).toBeTruthy();
    expect(link.searchParams.get("se")).toBe("2026-11-19T05:05:00Z"); // 5 minutes from "now"
    expect((await app.call(handler, "GET", `/api/v1/${path}/${DELETED}/file`, { id: DELETED })).status).toBe(404);
  }
});

it("a phone given, given again and taken back, with the very body the app sends", async () => {
  await seedAccount();
  await app.signIn(EMAIL, PASSWORD);
  const give = () => app.call(phone.PUT, "PUT", "/api/v1/phone", { body: request("phone-request") });
  expect(await give()).toMatchObject({ status: 204, json: null });
  await pool.query("update phone set address_gone_at = now()");
  const again = await give();
  expect(again.status).toBe(200);
  await expect(text(again.json)).toMatchFileSnapshot(example("phone-register-again"));
  expect(await app.call(phone.DELETE, "DELETE", "/api/v1/phone")).toMatchObject({ status: 204, json: null });
  expect((await pool.query("select id from phone")).rows).toEqual([]);
});

it("the Student's settings, and Resume on the paused banner", async () => {
  await seedAccount();
  await app.signIn(EMAIL, PASSWORD);
  const patch = async (body: unknown) => {
    const { status, json } = await app.call(settings.PATCH, "PATCH", "/api/v1/settings", { body });
    expect(status).toBe(200);
    return json;
  };
  await patch({ autoChangesPaused: true, defaults: { timeFormat: "12h" } });
  const { status, json } = await app.call(settings.GET, "GET", "/api/v1/settings");
  expect(status).toBe(200);
  await expect(text(json)).toMatchFileSnapshot(example("settings"));
  await patch({ defaults: { timeFormat: "24h" } });
  await expect(text(await patch({ autoChangesPaused: false }))).toMatchFileSnapshot(example("settings-resumed"));
});

it("the API's errors, by status", async () => {
  await seedDashboard();
  const errors: Record<number, unknown> = {};
  const keep = async (called: ReturnType<AppClient["call"]>) => {
    const { status, json } = await called;
    expect(json.error.requestId).toMatch(/^[0-9a-f-]{36}$/); // random
    errors[status] = { error: { ...json.error, requestId: "00000000-0000-4000-8000-000000000000" } };
  };
  await keep(setStatus({ status: "submitted" }));
  await app.signIn(EMAIL, PASSWORD);
  await keep(setStatus({ status: "finished" }));
  await keep(setStatus({ status: "submitted" }, REPORT, "https://another.example"));
  await keep(setStatus({ status: "submitted" }, DELETED));
  // The app's own routes don't answer 409 or 429 yet. These two do, in the shape every route uses.
  await keep(app.call(assignment.PATCH, "PATCH", `/api/v1/assignments/${REPORT}`, { id: REPORT, body: { expectedVersion: 1, title: "Report" } }));
  const wrongPassword = () => app.call(deleteAccount.POST, "POST", "/api/v1/account/delete", { body: { password: "wrong password!!" } });
  for (let i = 0; i < 5; i++) await wrongPassword();
  await keep(wrongPassword());
  expect(Object.keys(errors)).toEqual(["400", "401", "403", "404", "409", "429"]);
  await expect(text(errors)).toMatchFileSnapshot(example("error"));
});
