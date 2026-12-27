// Seam: the replies in tests/api-examples/ are what the real routes send (#191). The Android app's tests read the same
// files, and a phone may run an old version of the app: never remove or rename a field, or make one optional or null that
// wasn't; that needs /api/v2. After adding something, write the files again with `-u` and read the difference:
//   npx vitest run --project integration tests/integration/api-examples.test.ts -u
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as activity from "@/app/api/v1/activity/route";
import * as attachment from "@/app/api/v1/attachments/[id]/route";
import * as attachmentComplete from "@/app/api/v1/attachments/[id]/complete/route";
import * as attachmentFile from "@/app/api/v1/attachments/[id]/file/route";
import * as classFile from "@/app/api/v1/class-files/[id]/file/route";
import * as assignment from "@/app/api/v1/assignments/[id]/route";
import * as status from "@/app/api/v1/assignments/[id]/status/route";
import * as deleteAccount from "@/app/api/v1/account/delete/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as attendance from "@/app/api/v1/attendance/route";
import * as attendanceBulk from "@/app/api/v1/attendance/bulk/route";
import * as undoBatch from "@/app/api/v1/ai-batches/[id]/undo/route";
import * as undoInChat from "@/app/api/v1/assistant/actions/[id]/undo/route";
import * as assistantChat from "@/app/api/v1/assistant/chat/route";
import * as messages from "@/app/api/v1/assistant/messages/route";
import * as apply from "@/app/api/v1/assistant/proposals/[id]/apply/route";
import * as cancel from "@/app/api/v1/assistant/proposals/[id]/cancel/route";
import * as undo from "@/app/api/v1/auto-changes/[id]/undo/route";
import * as calendar from "@/app/api/v1/calendar/route";
import * as courses from "@/app/api/v1/courses/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as notes from "@/app/api/v1/courses/[id]/notes/route";
import * as note from "@/app/api/v1/notes/[id]/route";
import * as noteAttachments from "@/app/api/v1/notes/[id]/attachments/route";
import * as exams from "@/app/api/v1/exams/route";
import * as exam from "@/app/api/v1/exams/[id]/route";
import * as onlineClasses from "@/app/api/v1/online-classes/route";
import * as phone from "@/app/api/v1/phone/route";
import * as dismiss from "@/app/api/v1/possibly-missed/[id]/dismiss/route";
import * as search from "@/app/api/v1/search/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as sessionChanges from "@/app/api/v1/session-changes/route";
import * as sessionChange from "@/app/api/v1/session-changes/[id]/route";
import * as settings from "@/app/api/v1/settings/route";
import * as unknown from "@/app/api/v1/unknown-courses/[id]/resolve/route";
import { pool } from "@/server/db/client";
import type { Banner } from "@/shared/schemas/dashboard";
import { ORIGIN, PASSWORD, resetData } from "./api";
import { BANNERS, CA_TEST, CLASS_FILE, DELETED, EMAIL, EXTRA, FILE_BATCH, IN_CHAT, KEPT, LECTURES, MOVED, NOTE, NOTHING_MUCH, NOW, PDF, PRACTICAL, REPORT, TO_APPLY, TO_CANCEL, isFiller, seedAccount, seedActivity, seedBreakWeek, seedChat, seedDashboard, seedHealthy, seedLists, seedTimetable } from "./api-examples-seed";
import { AppClient } from "./app-client";
import { startFakeNim } from "./fake-nim";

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

/** The class of a weekly class or a change, as the calendar has it now: the website's Timetable is made by the same code. */
async function classOf(id: string, on: string) {
  const { json } = await app.call(calendar.GET, "GET", "/api/v1/calendar?month=2026-11");
  type Day = { occurrences: { classSessionId: string | null; sessionChangeId: string | null; originalDate: string | null; date: string }[] };
  return (json.days as Day[]).flatMap((d) => d.occurrences).find((o) => o.sessionChangeId === id || (o.classSessionId === id && (o.originalDate ?? o.date) === on));
}

it("one class cancelled, moved, moved again and restored, with the very bodies the app sends, and the calendar shows each", async () => {
  await seedTimetable();
  await app.signIn(EMAIL, PASSWORD);
  const cancelled = request("class-cancel-request"), moved = request("class-move-request"), again = request("class-move-edit-request");
  const change = (body: unknown) => app.call(sessionChanges.POST, "POST", "/api/v1/session-changes", { body });
  const takeAway = (id: string, version: number) => app.call(sessionChange.DELETE, "DELETE", `/api/v1/session-changes/${id}?expectedVersion=${version}`, { id });
  const shown = () => classOf(cancelled.classSessionId, cancelled.date);

  const first = await change(cancelled);
  expect(first).toMatchObject({ status: 201 });
  await expect(text({ ...first.json, id: NEW_ID })).toMatchFileSnapshot(example("class-cancel"));
  expect(await shown()).toMatchObject({ status: "cancelled", date: "2026-11-20" });
  const taken = await change(moved);
  expect(taken.status).toBe(409);
  expect(taken.json.error).toMatchObject({ existingId: first.json.id, current: { id: first.json.id } });
  const { error } = taken.json;
  await expect(errorText({ error: { ...error, existingId: NEW_ID, current: { ...error.current, id: NEW_ID } } })).toMatchFileSnapshot(example("class-already-changed"));
  expect((await takeAway(first.json.id, 1)).status).toBe(204);
  expect(await shown()).toMatchObject({ status: "normal", startTime: "11:00" });

  const second = await change(moved);
  expect(second.status).toBe(201);
  await expect(text({ ...second.json, id: NEW_ID })).toMatchFileSnapshot(example("class-move"));
  expect(await shown()).toMatchObject({ status: "rescheduled", date: "2026-11-21", startTime: "14:00", endTime: "15:00", location: "Hall 5" });
  const third = await app.call(sessionChange.PATCH, "PATCH", `/api/v1/session-changes/${second.json.id}`, { id: second.json.id, body: again });
  expect(third.status).toBe(200);
  await expect(text({ ...third.json, id: NEW_ID })).toMatchFileSnapshot(example("class-move-edit"));
  expect(await shown()).toMatchObject({ status: "rescheduled", date: "2026-11-20", startTime: "16:00", endTime: "17:30", location: "Hall 4" });
  const old = await takeAway(second.json.id, 1);
  expect(old.status).toBe(409); // changed since
  expect((await takeAway(second.json.id, 2)).status).toBe(204);
  expect((await takeAway(second.json.id, 2)).status).toBe(404); // the app takes that as done
  expect(await shown()).toMatchObject({ status: "normal", date: "2026-11-20", startTime: "11:00" });
});

it("an extra class added, refused and removed, with the very bodies the app sends", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  const add = (name: string) => app.call(sessionChanges.POST, "POST", "/api/v1/session-changes", { body: request(name) });
  const empty = await add("class-extra-empty-request");
  expect(empty.status).toBe(400);
  await expect(errorText(empty.json)).toMatchFileSnapshot(example("class-extra-empty"));
  const { status, json } = await add("class-extra-request");
  expect(status).toBe(201);
  await expect(text({ ...json, id: NEW_ID })).toMatchFileSnapshot(example("class-extra"));
  expect(await classOf(json.id, "")).toMatchObject({ status: "extra", kind: "lab", date: "2026-11-21", startTime: "10:00", endTime: "12:00", location: "Lab 3" });
  await app.call(sessionChange.DELETE, "DELETE", `/api/v1/session-changes/${json.id}?expectedVersion=1`, { id: json.id });
  expect(await classOf(json.id, "")).toBeUndefined();
});

it("a Zoom link for one class and for every class, refused, and too late, with the very bodies the app sends", async () => {
  await seedDashboard();
  await app.signIn(EMAIL, PASSWORD);
  const set = (body: unknown) => app.call(onlineClasses.PUT, "PUT", "/api/v1/online-classes", { body });
  const one = request("class-link-request"), every = request("class-link-every-request");
  const links = async () => Promise.all([one.date, "2026-11-26"].map(async (day) => {
    const o = (await classOf(one.classSessionId, day)) as unknown as { onlineLink: string | null; onlineLinkEvery: boolean };
    return [o.onlineLink, o.onlineLinkEvery];
  }));
  expect(await set(one)).toMatchObject({ status: 204, json: null });
  expect(await links()).toEqual([[one.link, false], ["https://zoom.example/j/100", true]]);
  expect((await set(every)).status).toBe(204);
  expect(await links()).toEqual([[every.link, true], [every.link, true]]);
  expect((await set({ ...one, link: null })).status).toBe(204);
  expect(await links()).toEqual([[null, false], [every.link, true]]);
  expect((await set({ ...every, link: null })).status).toBe(204);
  expect(await links()).toEqual([[null, false], [null, false]]);

  const refused = await set(request("class-link-refused-request"));
  expect(refused.status).toBe(400);
  await expect(errorText(refused.json)).toMatchFileSnapshot(example("class-link-refused"));
  expect((await set(one)).status).toBe(204);
  await pool.query("update online_class set status = 'recording' where course_id = $1", [one.courseId]);
  const late = await set(one);
  expect(late.status).toBe(409);
  await expect(errorText(late.json)).toMatchFileSnapshot(example("class-link-taken"));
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

it("an Attachment: where it can be put, refused, and added", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const ask = (body: unknown) => app.call(noteAttachments.POST, "POST", `/api/v1/notes/${NOTE}/attachments`, { id: NOTE, body });
  const ticket = await ask(request("attachment-request"));
  expect(ticket.status).toBe(201);
  const link = new URL(ticket.json.uploadUrl);
  expect(link.searchParams.get("sp")).toBe("c"); // create, and nothing else
  expect(link.searchParams.get("sig")).toBeTruthy();
  // Its id and link are new every time. The example has those of a file that is there, so "complete" can be answered.
  await expect(text({ ...ticket.json, attachmentId: PDF, uploadUrl: "https://storage.example/upload" })).toMatchFileSnapshot(example("attachment-ticket"));
  const refused = await ask({ fileName: "Notes.zip", sizeBytes: 5 });
  expect(refused.status).toBe(400);
  await expect(errorText(refused.json)).toMatchFileSnapshot(example("attachment-refused"));
  // One that is ready already: asking again after a lost answer adds nothing twice.
  const added = await app.call(attachmentComplete.POST, "POST", `/api/v1/attachments/${PDF}/complete`, { id: PDF });
  expect(added.status).toBe(200);
  await expect(text(added.json)).toMatchFileSnapshot(example("attachment"));
  const gone = await app.call(attachment.DELETE, "DELETE", `/api/v1/attachments/${DELETED}`, { id: DELETED });
  expect(gone.status).toBe(404);
  await expect(errorText(gone.json)).toMatchFileSnapshot(example("attachment-gone"));
});

it("what Search finds, and nothing", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const find = async (q: string) => (await app.call(search.GET, "GET", `/api/v1/search?q=${q}`)).json;
  const found = await find("se");
  for (const kind of ["courses", "assignments", "exams", "notes"]) expect(found[kind], kind).not.toEqual([]);
  await expect(text(found)).toMatchFileSnapshot(example("search"));
  await expect(text(await find("nothing%20has%20this"))).toMatchFileSnapshot(example("search-none"));
  const short = await app.call(search.GET, "GET", "/api/v1/search?q=e");
  expect(short.status).toBe(400);
});

it("the chat with every kind of card, and what its buttons answer", async () => {
  await seedActivity();
  await seedChat();
  await app.signIn(EMAIL, PASSWORD);
  const chat = async () => (await app.call(assistantChat.GET, "GET", "/api/v1/assistant/chat")).json;
  await expect(text(await chat())).toMatchFileSnapshot(example("chat"));
  const undone = await app.call(undoInChat.POST, "POST", `/api/v1/assistant/actions/${IN_CHAT}/undo`, { id: IN_CHAT, body: {} });
  expect(undone.status).toBe(200);
  await expect(text(undone.json)).toMatchFileSnapshot(example("chat-undone"));
  const cancelled = await app.call(cancel.POST, "POST", `/api/v1/assistant/proposals/${TO_CANCEL}/cancel`, { id: TO_CANCEL, body: {} });
  await expect(text(cancelled.json)).toMatchFileSnapshot(example("chat-cancelled"));
  const press = () => app.call(apply.POST, "POST", `/api/v1/assistant/proposals/${TO_APPLY}/apply`, { id: TO_APPLY, body: {} });
  const applied = await press();
  expect(applied.status).toBe(200);
  const action = applied.json.message.actions[0];
  await expect(text(applied.json).replaceAll(action.id, NEW_ID).replaceAll(action.createdAt, NOW.toISOString())).toMatchFileSnapshot(example("chat-applied"));
  const again = await press();
  expect(again.status).toBe(409);
  await expect(errorText(again.json)).toMatchFileSnapshot(example("chat-already-applied"));
  expect((await app.call(messages.DELETE, "DELETE", "/api/v1/assistant/messages")).status).toBe(204);
  expect(await chat()).toEqual({ answering: false, messages: [] });
});

it("a question in the chat, with the very body the app sends: what comes while it answers", async () => {
  await seedLists();
  await app.signIn(EMAIL, PASSWORD);
  const stop = await startFakeNim();
  try {
    const cookie = [...app.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const headers = { cookie, origin: ORIGIN, "content-type": "application/json" };
    const res = await messages.POST(new Request(`${ORIGIN}/api/v1/assistant/messages`, { method: "POST", headers, body: JSON.stringify(request("chat-request")) }), {});
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    let n = 0;
    const events = (await res.text()).replace(/"id":"[0-9a-f-]{36}"/g, () => `"id":"00000000-0000-4000-8000-00000000073${n++}"`).replace(/"createdAt":"[^"]+"/g, `"createdAt":"${NOW.toISOString()}"`);
    expect(events).toMatch(/^data: \{"type":"doing".*\n\ndata: \{"type":"done"/s);
    await expect(events).toMatchFileSnapshot("../api-examples/chat-events.txt");
  } finally {
    stop();
  }
});

it("an Unknown Course that is a Nickname, twice, and one ignored, with the very bodies the app sends", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const resolve = (body: unknown) => app.call(unknown.POST, "POST", `/api/v1/unknown-courses/${EXTRA}/resolve`, { id: EXTRA, body });
  const linked = await resolve(request("unknown-nickname-request"));
  expect(linked.status).toBe(200);
  await expect(text(linked.json).replace(linked.json.course.nicknames[0].id, NEW_ID)).toMatchFileSnapshot(example("unknown-nickname"));
  const again = await resolve(request("unknown-ignore-request"));
  expect(again.status).toBe(409);
  await expect(errorText(again.json)).toMatchFileSnapshot(example("unknown-resolved"));
  await pool.query("update unknown_course_mention set status = 'open' where id = $1", [EXTRA]);
  await expect(text((await resolve(request("unknown-ignore-request"))).json)).toMatchFileSnapshot(example("unknown-ignore"));
});

it("the changes of one file undone together, but for one that can't be", async () => {
  await seedActivity();
  await pool.query("update exam set version = 2 where title = 'Viva'"); // edited since
  await app.signIn(EMAIL, PASSWORD);
  const { status, json } = await app.call(undoBatch.POST, "POST", `/api/v1/ai-batches/${FILE_BATCH}/undo`, { id: FILE_BATCH, body: {} });
  expect(status).toBe(200);
  expect([json.undone.length, json.skipped.length]).toEqual([1, 1]);
  await expect(text(json)).toMatchFileSnapshot(example("batch-undone"));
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

it("the reminder settings: saved, and refused by the server's rules", async () => {
  await seedAccount();
  await app.signIn(EMAIL, PASSWORD);
  const patch = (body: unknown) => app.call(settings.PATCH, "PATCH", "/api/v1/settings", { body });
  const refused = await patch({ notify: { quietStart: "06:00", quietEnd: "08:00" } }); // the digest is at 07:00
  expect(refused.status).toBe(400);
  await expect(errorText(refused.json)).toMatchFileSnapshot(example("settings-reminders-refused"));
  const saved = await patch(request("settings-reminders-request"));
  expect(saved.status).toBe(200);
  await expect(text(saved.json)).toMatchFileSnapshot(example("settings-reminders"));
});

it("the recording settings (#232)", async () => {
  await seedAccount();
  await app.signIn(EMAIL, PASSWORD);
  const saved = await app.call(settings.PATCH, "PATCH", "/api/v1/settings", { body: request("settings-recording-request") });
  expect(saved.status).toBe(200);
  await expect(text(saved.json)).toMatchFileSnapshot(example("settings-recording"));
  const named = await app.call(settings.PATCH, "PATCH", "/api/v1/settings", { body: request("settings-recorder-name-request") });
  expect(named.status).toBe(200);
  await expect(text(named.json)).toMatchFileSnapshot(example("settings-recorder-name"));
  const refused = await app.call(settings.PATCH, "PATCH", "/api/v1/settings", { body: request("settings-recorder-name-refused-request") });
  expect(refused.status).toBe(400);
  await expect(errorText(refused.json)).toMatchFileSnapshot(example("settings-recorder-name-refused"));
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

it("a Note written on the phone, and one changed elsewhere meanwhile", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const write = () => app.call(note.PATCH, "PATCH", `/api/v1/notes/${NOTE}`, { id: NOTE, body: request("note-edit-request") });
  const written = await write();
  expect(written.status).toBe(200);
  await expect(text(written.json)).toMatchFileSnapshot(example("note-edit"));
  const late = await write();
  expect(late.status).toBe(409);
  await expect(errorText(late.json)).toMatchFileSnapshot(example("note-changed"));
});

it("a new Note, and one that is gone", async () => {
  await seedActivity();
  await app.signIn(EMAIL, PASSWORD);
  const added = await app.call(notes.POST, "POST", `/api/v1/courses/${PRACTICAL}/notes`, { id: PRACTICAL, body: request("note-new-request") });
  expect(added.status).toBe(201);
  await expect(text({ ...added.json, id: NOTE, updatedAt: "2026-11-19T05:00:00.000Z" })).toMatchFileSnapshot(example("note-new")); // its id and time are new every time
  const gone = await app.call(note.DELETE, "DELETE", `/api/v1/notes/${DELETED}`, { id: DELETED });
  expect(gone.status).toBe(404);
  await expect(errorText(gone.json)).toMatchFileSnapshot(example("note-gone"));
});
