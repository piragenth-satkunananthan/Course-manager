// Seam: everything a released Android app sends still works (#194). tests/app-requests/<version>.json has each request as
// that app really sends it, and the reply it was tested with; the app's RecordedRequestsTest writes the file. A phone can
// have an old version for months. When a test fails here, don't change the recording of a released version: change the
// server so that the old app can read it again, or make the new thing /api/v2.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as auth from "@/app/api/auth/[...all]/route";
import * as activity from "@/app/api/v1/activity/route";
import * as attachment from "@/app/api/v1/attachments/[id]/route";
import * as attachmentComplete from "@/app/api/v1/attachments/[id]/complete/route";
import * as attachmentFile from "@/app/api/v1/attachments/[id]/file/route";
import * as classFile from "@/app/api/v1/class-files/[id]/file/route";
import * as note from "@/app/api/v1/notes/[id]/route";
import * as noteAttachments from "@/app/api/v1/notes/[id]/attachments/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as assignment from "@/app/api/v1/assignments/[id]/route";
import * as status from "@/app/api/v1/assignments/[id]/status/route";
import * as attendance from "@/app/api/v1/attendance/route";
import * as attendanceBulk from "@/app/api/v1/attendance/bulk/route";
import * as undoBatch from "@/app/api/v1/ai-batches/[id]/undo/route";
import * as undoInChat from "@/app/api/v1/assistant/actions/[id]/undo/route";
import * as chat from "@/app/api/v1/assistant/chat/route";
import * as messages from "@/app/api/v1/assistant/messages/route";
import * as apply from "@/app/api/v1/assistant/proposals/[id]/apply/route";
import * as cancel from "@/app/api/v1/assistant/proposals/[id]/cancel/route";
import * as undo from "@/app/api/v1/auto-changes/[id]/undo/route";
import * as calendar from "@/app/api/v1/calendar/route";
import * as courses from "@/app/api/v1/courses/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as notes from "@/app/api/v1/courses/[id]/notes/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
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
import { PASSWORD, resetData } from "./api";
import { BANNERS, EMAIL, NOW, seedActivity, seedChat } from "./api-examples-seed";
import { AppClient } from "./app-client";
import { startFakeNim } from "./fake-nim";

type Sent = { method: string; path: string; contentType: string | null; body: string | null; status: number; reply: unknown };

const FOLDER = new URL("../app-requests/", import.meta.url);
const SIGN_IN = "/api/auth/sign-in/email";
const ID = "([0-9a-f-]{36})";
const ROUTES: [string, Partial<Record<string, Parameters<AppClient["call"]>[0]>>][] = [
  ["/api/auth/.+", { POST: auth.POST }],
  ["/api/v1/activity", { GET: activity.GET }],
  [`/api/v1/ai-batches/${ID}/undo`, { POST: undoBatch.POST }],
  [`/api/v1/assistant/actions/${ID}/undo`, { POST: undoInChat.POST }],
  ["/api/v1/assistant/chat", { GET: chat.GET }],
  ["/api/v1/assistant/messages", { POST: messages.POST, DELETE: messages.DELETE }],
  [`/api/v1/assistant/proposals/${ID}/apply`, { POST: apply.POST }],
  [`/api/v1/assistant/proposals/${ID}/cancel`, { POST: cancel.POST }],
  ["/api/v1/assignments", { GET: assignments.GET, POST: assignments.POST }],
  [`/api/v1/assignments/${ID}`, { PATCH: assignment.PATCH, DELETE: assignment.DELETE }],
  [`/api/v1/assignments/${ID}/status`, { PUT: status.PUT }],
  [`/api/v1/attachments/${ID}`, { DELETE: attachment.DELETE }],
  [`/api/v1/attachments/${ID}/complete`, { POST: attachmentComplete.POST }],
  [`/api/v1/attachments/${ID}/file`, { GET: attachmentFile.GET }],
  ["/api/v1/attendance", { GET: attendance.GET, PUT: attendance.PUT, DELETE: attendance.DELETE }],
  ["/api/v1/attendance/bulk", { POST: attendanceBulk.POST }],
  [`/api/v1/auto-changes/${ID}/undo`, { POST: undo.POST }],
  ["/api/v1/calendar", { GET: calendar.GET }],
  [`/api/v1/class-files/${ID}/file`, { GET: classFile.GET }],
  ["/api/v1/courses", { GET: courses.GET }],
  [`/api/v1/courses/${ID}/class-sessions`, { GET: classSessions.GET }],
  [`/api/v1/courses/${ID}/notes`, { GET: notes.GET, POST: notes.POST }],
  ["/api/v1/dashboard", { GET: dashboard.GET }],
  ["/api/v1/exams", { GET: exams.GET, POST: exams.POST }],
  [`/api/v1/exams/${ID}`, { PATCH: exam.PATCH, DELETE: exam.DELETE }],
  [`/api/v1/notes/${ID}`, { GET: note.GET, PATCH: note.PATCH, DELETE: note.DELETE }],
  [`/api/v1/notes/${ID}/attachments`, { POST: noteAttachments.POST }],
  ["/api/v1/online-classes", { PUT: onlineClasses.PUT }],
  ["/api/v1/phone", { PUT: phone.PUT, DELETE: phone.DELETE }],
  [`/api/v1/possibly-missed/${ID}/dismiss`, { POST: dismiss.POST }],
  ["/api/v1/search", { GET: search.GET }],
  ["/api/v1/semesters", { GET: semesters.GET }],
  ["/api/v1/session-changes", { POST: sessionChanges.POST }],
  [`/api/v1/session-changes/${ID}`, { PATCH: sessionChange.PATCH, DELETE: sessionChange.DELETE }],
  ["/api/v1/settings", { GET: settings.GET, PATCH: settings.PATCH }],
  [`/api/v1/unknown-courses/${ID}/resolve`, { POST: unknown.POST }],
];

/** What a value is to an app that reads it: dates and times have a form it knows. */
function form(value: unknown) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  if (typeof value !== "string") return typeof value;
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return "a date";
  if (/^\d\d:\d\d$/.test(value)) return "a time";
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value)) return "a moment";
  return "text";
}

/** What names an item of a list: its id, or that of the Deadline in it; without one, whose class, which day or which banner it is. */
function nameOf(item: unknown) {
  const inner = (item as { item?: unknown } | null)?.item ?? item;
  if (inner === null || typeof inner !== "object") return undefined;
  const { id, inboxMessageId, classSessionId, sessionChangeId, courseId, date, kind } = inner as Record<string, unknown>;
  const own = id ?? inboxMessageId; // a Possibly Missed message has the second
  const names = own ? [own] : [classSessionId, sessionChangeId, courseId, date, kind];
  return names.some(Boolean) ? JSON.stringify(names) : undefined;
}

/** What an app that was tested with the reply `was` can no longer read in `now`. New fields and other words are fine. */
function lost(was: unknown, now: unknown, at = ""): string[] {
  if (was === null) return [];
  if (form(was) !== form(now)) return [`${at}: ${form(was)} is now ${now === undefined ? "gone" : form(now)}`];
  if (Array.isArray(was)) {
    const items = now as unknown[];
    if (was.length && !items.length) return [`${at}: is now empty`];
    // With the same item, wherever it is now: new made-up data may come before it. By position when it can't be found.
    const names = items.map(nameOf);
    return was.flatMap((item, i) => {
      const name = nameOf(item);
      const same = name === undefined ? -1 : names.indexOf(name);
      const now = items[same < 0 ? i : same];
      return now === undefined ? [] : lost(item, now, `${at}[${i}]`);
    });
  }
  if (typeof was !== "object") return [];
  return Object.entries(was).flatMap(([name, value]) => lost(value, (now as Record<string, unknown>)[name], `${at}.${name}`));
}

let stopNim: () => void;
beforeAll(async () => {
  stopNim = await startFakeNim();
});
afterAll(() => stopNim());
beforeEach(async () => {
  await resetData();
  await pool.query("truncate health_signal");
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(async () => {
  vi.useRealTimers();
  await pool.query("truncate health_signal"); // hangs off no Student, so resetData leaves it
});

/** Each different request once, with the versions that send it. */
const requests = new Map<string, string[]>();
for (const file of readdirSync(FOLDER)) {
  for (const sent of JSON.parse(readFileSync(new URL(file, FOLDER), "utf8")) as Sent[]) {
    const key = JSON.stringify(sent);
    requests.set(key, [...(requests.get(key) ?? []), file.replace(".json", "")]);
  }
}

for (const [key, versions] of requests) {
  const sent = JSON.parse(key) as Sent;
  it(`app ${versions.join(", ")}: ${sent.method} ${sent.path} ${sent.body?.slice(0, 60) ?? ""}`, async () => {
    await seedActivity();
    await seedChat();
    await BANNERS.whatsappAndWorker();
    const app = new AppClient();
    if (sent.path !== SIGN_IN) expect((await app.signIn(EMAIL, PASSWORD)).status).toBe(200);
    const path = sent.path.split("?")[0]!;
    const [route, handlers] = ROUTES.find(([pattern]) => new RegExp(`^${pattern}$`).test(path)) ?? [];
    const handler = handlers?.[sent.method];
    if (!handler) throw new Error(`no route for ${sent.method} ${sent.path}`);
    const id = new RegExp(`^${route}$`).exec(path)![1];
    const reply = await app.call(handler, sent.method, sent.path, { id, text: sent.body ?? undefined, contentType: sent.contentType ?? undefined });
    expect(reply.status).toBe(sent.status);
    if (sent.status === 302) expect(new URL(reply.headers.get("location")!).searchParams.get("sig")).toBeTruthy(); // where a file can be read
    if (sent.path !== SIGN_IN) expect(lost(sent.reply, reply.json)).toEqual([]); // the app reads only the cookie there
  });
}

it("lost() finds what an old app can't read, and nothing else", () => {
  const was = { id: "a", n: 1, on: "2026-11-19", at: "2026-11-19T05:00:00.000Z", time: "16:30", place: null, items: [{ title: "x" }], none: [] };
  const now = (change: object) => lost(was, { ...was, ...change });
  expect(now({ id: undefined, name: "a" })).toEqual([".id: text is now gone"]); // removed, or renamed
  expect(now({ n: null })).toEqual([".n: number is now null"]);
  expect(now({ n: "1" })).toEqual([".n: number is now text"]);
  expect(now({ on: "19/11/2026" })).toEqual([".on: a date is now text"]);
  expect(now({ at: "2026-11-19T10:30:00+05:30" })).toEqual([".at: a moment is now text"]);
  expect(now({ time: "4:30 pm" })).toEqual([".time: a time is now text"]);
  expect(now({ items: [] })).toEqual([".items: is now empty"]);
  expect(now({ items: [{ name: "x" }] })).toEqual([".items[0].title: text is now gone"]);
  expect(now({ id: "other words", more: 1, place: "Hall 2", items: [{ title: "y", more: 1 }, { title: "z" }], none: [1] })).toEqual([]);
});

it("lost() compares an item with itself, wherever it is in the list now", () => {
  const lists: [string, object, object][] = [
    ["an id", { id: "a", dueTime: "16:30" }, { id: "b", dueTime: null }],
    ["a Deadline", { type: "exam", item: { id: "a", location: "Hall 2" } }, { type: "exam", item: { id: "b", location: null } }],
    ["a message", { inboxMessageId: "a", courseId: "c", text: "x" }, { inboxMessageId: "b", courseId: null, text: null }],
    ["a weekly class", { classSessionId: "a", sessionChangeId: null, date: "2026-11-19", location: "Lab 1" }, { classSessionId: "b", sessionChangeId: null, date: "2026-11-19", location: null }],
    ["an extra class", { classSessionId: null, sessionChangeId: "a", date: "2026-11-19", location: "Lab 1" }, { classSessionId: null, sessionChangeId: "b", date: "2026-11-19", location: null }],
    ["a Course", { courseId: "a", ratePercent: 44 }, { courseId: "b", ratePercent: null }],
    ["a day", { date: "2026-11-19", offDay: "Holiday" }, { date: "2026-11-18", offDay: null }],
    ["a banner", { kind: "worker_unhealthy", since: "2026-11-19T04:50:00.000Z" }, { kind: "auto_changes_paused", since: null }],
  ];
  for (const [what, old, added] of lists) {
    expect(lost([old], [added, old]), what).toEqual([]);
    expect(lost([added, old], [old, added]), what).toEqual([]);
    expect(lost([old], [added]), what).not.toEqual([]); // not there any more, or it lost its id
  }
  expect(lost([{ id: "a", at: "16:30" }], [{ id: "b", at: "09:00" }, { id: "a", at: null }])).toEqual(["[0].at: a time is now null"]);
  expect(lost([{ id: "a" }], [{ key: "b" }, { key: "a" }])).toEqual(["[0].id: text is now gone"]); // the id is renamed
  expect(lost([{ text: "x" }, { text: "y" }], [{ text: "z" }, { text: null }])).toEqual(["[1].text: text is now null"]); // nothing names them
});
