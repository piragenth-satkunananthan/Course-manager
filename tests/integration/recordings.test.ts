// Seam: the recorder's upload hand-off and the finished recording (#127) through the real route handlers and Postgres,
// with a fake Google: an upload session made with the Student's own Drive connection in the Course's folder, only for
// the class the recorder has; "done" with its Drive file shown on the class and in the Activity Log.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as status from "@/app/api/recorder/[id]/status/route";
import * as upload from "@/app/api/recorder/[id]/upload/route";
import * as next from "@/app/api/recorder/next/route";
import * as activity from "@/app/api/v1/activity/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as course from "@/app/api/v1/courses/[id]/route";
import * as courses from "@/app/api/v1/courses/route";
import * as onlineClasses from "@/app/api/v1/online-classes/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as timetable from "@/app/api/v1/timetable/route";
import { encrypt, loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { startFakeGoogle } from "../fake-google";
import { client, resetData, seedStudent } from "./api";

const TOKEN = "recorder-token-for-tests";
const LINK = "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1";
const FILE = { name: "CS2010 2026-11-12 10-00 lecture.mp4", sizeBytes: 11, mimeType: "video/mp4" };
const clock = (date: string, time: string) => vi.setSystemTime(new Date(`${date}T${time}:00+05:30`));

let g: Awaited<ReturnType<typeof startFakeGoogle>>;
let a: ReturnType<typeof client>;
let me: { id: string; cookie: string };
let courseId: string;
let classId: string;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  g = await startFakeGoogle();
  Object.assign(process.env, { GOOGLE_OAUTH_BASE_URL: g.url, GOOGLE_API_BASE_URL: g.url, GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret" });
});
afterAll(async () => {
  vi.useRealTimers();
  await g.close();
});

beforeEach(async () => {
  clock("2026-11-12", "08:00");
  g.calls.splice(0);
  g.revoked.clear();
  g.state.uploadRefused = null;
  await resetData();
  await pool.query("delete from recorder_token");
  await pool.query("insert into recorder_token (token_hash) values ($1)", [createHash("sha256").update(TOKEN).digest("hex")]);
  me = await seedStudent("a@example.com");
  a = client(me.cookie);
  // Connected to Drive (#126), as after the consent screen: the fake Google takes any refresh token it didn't revoke.
  await pool.query("insert into google_drive_link (student_id, refresh_token_enc, email) values ($1, $2, 'student@gmail.com')", [me.id, encrypt("rt-recorder-test", loadKey())]);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
  await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: true } });
  const lectureId = (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: 4, startTime: "10:00", endTime: "12:00" } })).json.id;
  await a(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId: lectureId, date: "2026-11-12", startTime: "10:00", endTime: "12:00", every: true, link: LINK } });
  clock("2026-11-12", "09:55");
  classId = (await recorder(next.GET)).json.id;
  clock("2026-11-12", "12:30");
});

type RecorderHandler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
async function recorder(handler: RecorderHandler, { token = TOKEN as string | null, id = "", body = undefined as unknown } = {}) {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const req = new Request(`http://localhost:3100/api/recorder/${id}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler(req, { params: Promise.resolve({ id }) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const startUpload = (body: unknown = FILE, id = classId, token: string | null = TOKEN) => recorder(upload.POST, { id, body, token });
const report = (body: unknown, id = classId) => recorder(status.POST, { id, body });
const row = async () => (await pool.query("select status, drive_file_id, drive_link, size_bytes, duration_seconds, failure_reason from online_class where id = $1", [classId])).rows[0];
/** What the agent does with the session: PUT the file and read Drive's answer (no Authorization header). */
const put = async (url: string, data: Buffer) => (await fetch(url, { method: "PUT", headers: { "content-range": `bytes 0-${data.length - 1}/${data.length}` }, body: new Uint8Array(data) })).json() as Promise<{ id: string }>;

describe("the upload hand-off", () => {
  it("gives the recorder a Drive upload session in the Course's folder, made with the Student's own connection", async () => {
    const res = await startUpload();
    expect(res.status).toBe(200);
    expect(Object.keys(res.json)).toEqual(["uploadUrl"]);
    const file = await put(res.json.uploadUrl, Buffer.from("video bytes"));
    const saved = g.files.get(file.id)!;
    expect(saved).toMatchObject({ name: FILE.name, mimeType: "video/mp4" });
    expect(saved.data!.toString()).toBe("video bytes");
    const folder = g.files.get(saved.parents[0]!)!;
    expect(folder.name).toBe("CS2010 Data Structures");
    expect(g.files.get(folder.parents[0]!)!.name).toBe("Course-manager");
    const [c] = (await pool.query("select drive_folder_id from course where id = $1", [courseId])).rows;
    expect(c.drive_folder_id).toBe(folder.id);
    expect(Number((await row()).size_bytes)).toBe(11);
  });

  it("answers only the recorder's token", async () => {
    expect((await startUpload(FILE, classId, null)).status).toBe(401);
    expect((await startUpload(FILE, classId, "wrong")).status).toBe(401);
  });

  it("is only for the class the recorder has (409 otherwise)", async () => {
    expect((await startUpload(FILE, crypto.randomUUID())).status).toBe(409);
    expect((await startUpload(FILE, "not-a-uuid")).status).toBe(404);
    await report({ status: "failed", error: "Zoom closed" });
    expect((await startUpload()).status).toBe(409);
    expect(g.calls.filter((c) => c.includes("/upload/"))).toEqual([]);
  });

  it.each([
    [{ ...FILE, mimeType: "video/webm" }], [{ ...FILE, sizeBytes: 0 }], [{ ...FILE, sizeBytes: 1.5 }], [{ ...FILE, name: "" }],
    [{ ...FILE, name: "a/b.mp4" }], [{ ...FILE, extra: 1 }], [{ name: FILE.name }],
  ])("refuses a bad body %j (400)", async (body) => {
    expect((await startUpload(body)).status).toBe(400);
  });

  it("says when Drive isn't connected, and marks a refused connection disconnected", async () => {
    g.revoked.add("rt-recorder-test");
    expect(await startUpload()).toEqual({ status: 409, json: { error: "drive_not_connected" } });
    expect((await pool.query("select disconnected_at from google_drive_link")).rows[0].disconnected_at).not.toBeNull();
    const alerts = (await pool.query("select payload from activity_event where kind = 'alert'")).rows.map((r) => r.payload.cause);
    expect(alerts).toEqual(["drive_disconnected"]);
    await pool.query("delete from google_drive_link");
    expect(await startUpload()).toEqual({ status: 409, json: { error: "drive_not_connected" } });
  });

  it.each([
    [403, "storageQuotaExceeded", 409, { error: "drive_full" }],
    [403, "insufficientFilePermissions", 409, { error: "drive_refused" }],
    [404, "notFound", 409, { error: "drive_refused" }],
    [403, "userRateLimitExceeded", 500, null], // Drive says try again later
    [429, "rateLimitExceeded", 500, null],
  ])("tells a Drive refusal (%i %s) from Google being busy", async (code, reason, status, json) => {
    g.state.uploadRefused = { status: code, reason };
    expect(await startUpload()).toEqual({ status, json });
    expect((await pool.query("select disconnected_at from google_drive_link")).rows[0].disconnected_at).toBeNull();
  });
});

describe("a finished recording", () => {
  it("is stored with its Drive file, shown on the class as Recording, and logged as Recorded", async () => {
    const file = await put((await startUpload()).json.uploadUrl, Buffer.from("video bytes"));
    expect((await report({ status: "done", driveFileId: file.id, durationSeconds: 6720 })).status).toBe(204);
    const link = `https://drive.google.com/file/d/${file.id}/view?usp=drivesdk`; // Drive's own webViewLink
    expect(await row()).toMatchObject({ status: "done", drive_file_id: file.id, drive_link: link, duration_seconds: 6720 });
    const week = (await a(timetable.GET, "GET", "/timetable", { query: { week: "2026-11-09" } })).json as { date: string; recordingLink: string | null }[];
    expect(week.map((o) => [o.date, o.recordingLink])).toEqual([["2026-11-12", link]]);
    const next = (await a(timetable.GET, "GET", "/timetable", { query: { week: "2026-11-16" } })).json as { recordingLink: string | null }[];
    expect(next.map((o) => o.recordingLink)).toEqual([null]);
    const { items } = (await a(activity.GET, "GET", "/activity")).json;
    expect(items).toMatchObject([{ type: "event", kind: "recording_done", payload: { courseId, courseCode: "CS2010", kind: "lecture", date: "2026-11-12", driveLink: link, durationSeconds: 6720 } }]);
    // Information, not something to act on.
    expect((await a(activity.GET, "GET", "/activity", { query: { filter: "attention" } })).json.items).toEqual([]);
    expect((await report({ status: "done", driveFileId: file.id })).status).toBe(409); // once
  });

  it("is only a file the app uploaded to the Course's folder (409 otherwise)", async () => {
    await put((await startUpload()).json.uploadUrl, Buffer.from("video bytes"));
    g.files.set("elsewhere", { id: "elsewhere", name: "x.mp4", mimeType: "video/mp4", parents: ["another-folder"], trashed: false });
    for (const driveFileId of ["someone-elses", "elsewhere"]) expect(await report({ status: "done", driveFileId })).toEqual({ status: 409, json: { error: "drive_file_not_found" } });
    expect(await row()).toMatchObject({ status: "starting", drive_file_id: null });
    g.revoked.add("rt-recorder-test");
    expect(await report({ status: "done", driveFileId: "elsewhere" })).toEqual({ status: 409, json: { error: "drive_not_connected" } });
  });

  it.each([
    [{ status: "done" }], [{ status: "done", driveFileId: "" }], [{ status: "done", driveFileId: "a/../b" }], [{ status: "recording", driveFileId: "f1" }],
    [{ status: "done", driveFileId: "f1", durationSeconds: 0 }], [{ status: "done", driveFileId: "f1", durationSeconds: 1.5 }], [{ status: "failed", durationSeconds: 60 }],
  ])("refuses %j (400)", async (body) => {
    expect((await report(body)).status).toBe(400);
    expect((await row()).status).toBe("starting");
  });

  it("takes a failure's error as its reason, and logs no recording", async () => {
    expect((await report({ status: "failed", error: "Not let in from the waiting room" })).status).toBe(204);
    expect(await row()).toMatchObject({ status: "failed", failure_reason: "Not let in from the waiting room", drive_file_id: null });
    expect((await pool.query("select count(*)::int as n from activity_event where kind = 'recording_done'")).rows[0].n).toBe(0);
  });

  it("never logs the upload session or the link", async () => {
    const lines: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...x) => void lines.push(x.join(" "))));
    const { uploadUrl } = (await startUpload()).json;
    g.state.tokenEndpointDown = true;
    expect((await startUpload()).status).toBe(500); // Google down: the recorder tries again
    g.state.tokenEndpointDown = false;
    await report({ status: "done", driveFileId: (await put(uploadUrl, Buffer.from("video bytes"))).id });
    spies.forEach((s) => s.mockRestore());
    expect(lines.join("\n")).not.toMatch(/session\/|upload_id|zoom|12345678901/);
  });
});
