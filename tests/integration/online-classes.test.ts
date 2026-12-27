// Seam: Zoom links on classes, the recorder's API and the recorder VM's start/stop (#127) through the real route handlers
// and Postgres, with a fake Azure: link checks, encryption at rest, nothing in the logs, the recorder token, a link given
// out once and only within 15 minutes of the start, and the VM started and deallocated through the managed identity.
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as status from "@/app/api/recorder/[id]/status/route";
import * as next from "@/app/api/recorder/next/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as course from "@/app/api/v1/courses/[id]/route";
import * as courses from "@/app/api/v1/courses/route";
import * as onlineClasses from "@/app/api/v1/online-classes/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as changes from "@/app/api/v1/session-changes/route";
import * as settings from "@/app/api/v1/settings/route";
import * as timetable from "@/app/api/v1/timetable/route";
import { decrypt, loadKey } from "@/server/crypto";
import { exportData } from "@/server/data/export";
import { pool } from "@/server/db/client";
import { azureVm, runRecorderVm } from "../../src/worker/scheduler/recorder-vm";
import { startFakeAzure } from "../fake-azure";
import { client, resetData, seedStudent } from "./api";

const TOKEN = "recorder-token-for-tests";
const LINK = "https://us06web.zoom.us/j/12345678901?pwd=abc";
const OTHER = "https://zoom.us/j/98765432109";
// Semester Mon 2 – Fri 27 Nov 2026; the lecture is on Thursdays 10:00–12:00 (Colombo is UTC+05:30).
const colombo = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`);
const clock = (date: string, time: string) => vi.setSystemTime(colombo(date, time));

let a: ReturnType<typeof client>;
let me: { id: string; cookie: string };
let courseId: string;
let lectureId: string;

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());

beforeEach(async () => {
  clock("2026-11-12", "08:00");
  await resetData();
  await pool.query("delete from recorder_token");
  await pool.query("insert into recorder_token (token_hash) values ($1)", [createHash("sha256").update(TOKEN).digest("hex")]);
  me = await seedStudent("a@example.com");
  a = client(me.cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
  await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: true } });
  lectureId = (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: 4, startTime: "10:00", endTime: "12:00" } })).json.id;
});

const setLink = (date: string, link: string | null, every = false, over: object = {}) =>
  a(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId: lectureId, date, startTime: "10:00", endTime: "12:00", every, link, ...over } });
const linksIn = async (monday: string) =>
  ((await a(timetable.GET, "GET", "/timetable", { query: { week: monday } })).json as { date: string; onlineLink: string | null; onlineLinkEvery: boolean }[]).map((o) => [o.date, o.onlineLink, o.onlineLinkEvery]);

type RecorderHandler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
async function recorder(handler: RecorderHandler, { token = TOKEN as string | null, id = "", body = undefined as unknown } = {}) {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const req = new Request(`http://localhost:3100/api/recorder/${id ? `${id}/status` : "next"}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler(req, { params: Promise.resolve({ id }) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const rows = async () => (await pool.query("select *, date::text as date from online_class order by online_class.date")).rows;

describe("links on a class", () => {
  it("adds a link for one class, shown on that class only and stored encrypted", async () => {
    expect((await setLink("2026-11-12", LINK)).status).toBe(204);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", LINK, false]]);
    expect(await linksIn("2026-11-16")).toEqual([["2026-11-19", null, false]]);
    const [r] = await rows();
    expect(r).toMatchObject({ course_id: courseId, class_session_id: lectureId, date: "2026-11-12", start_time: "10:00:00", end_time: "12:00:00", status: "scheduled" });
    expect(r.link_enc.toString("latin1")).not.toContain("zoom");
    expect(decrypt(r.link_enc, loadKey())).toBe(LINK);
  });

  it("changes a link, and every class's link replaces one-class links from today on", async () => {
    await setLink("2026-11-12", OTHER);
    await setLink("2026-11-19", OTHER);
    await setLink("2026-11-12", LINK); // Change
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", LINK, false]]);
    await setLink("2026-11-12", OTHER, true);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, true]]);
    expect(await linksIn("2026-11-23")).toEqual([["2026-11-26", OTHER, true]]);
    expect(await rows()).toEqual([]);
    const [s] = (await pool.query("select online_link_enc from class_session where id = $1", [lectureId])).rows;
    expect(decrypt(s.online_link_enc, loadKey())).toBe(OTHER);
    expect((await pool.query("select count(*)::int as n from entity_version where entity_id = $1", [lectureId])).rows[0].n).toBe(1); // no history row holds it
  });

  it("removes a link for this class only, or for every class", async () => {
    await setLink("2026-11-12", LINK, true);
    await setLink("2026-11-19", null);
    expect([...(await linksIn("2026-11-16")), ...(await linksIn("2026-11-23"))]).toEqual([["2026-11-19", null, false], ["2026-11-26", LINK, true]]);
    await setLink("2026-11-19", OTHER); // added back for that class
    expect(await linksIn("2026-11-16")).toEqual([["2026-11-19", OTHER, false]]);
    await setLink("2026-11-12", null, true);
    expect([...(await linksIn("2026-11-16")), ...(await linksIn("2026-11-23"))]).toEqual([["2026-11-19", null, false], ["2026-11-26", null, false]]);
  });

  it.each([
    "https://zoom.us.example.com/j/12345678901", "https://example.com/zoom.us/j/12345678901", "https://zoom.us@example.com/j/12345678901",
    "https://evilzoom.us/j/12345678901", "zoom.us.example.com/j/12345678901", "https://user:pw@zoom.us/j/12345678901", "https://:pw@zoom.us/j/12345678901",
    "https://zoom.us/j/12345678901/extra", "https://zoom.us/s/12345678901", "javascript:alert(1)//zoom.us/j/12345678901",
    "http://zoom.us/j/12345678901", "https://teams.microsoft.com/l/meetup-join/12345678901", "https://zoom.us/my/lecturer", "https://zoom.us/j/12", "",
  ])("refuses %j: only Zoom meeting links (D10)", async (link) => {
    const res = await setLink("2026-11-12", link);
    expect(res).toMatchObject({ status: 400, json: { error: { fieldErrors: { link: expect.stringContaining("Zoom meeting link") } } } });
    expect(await rows()).toEqual([]);
  });

  it("takes a link without https://, on any Zoom subdomain", async () => {
    expect((await setLink("2026-11-12", "us02web.zoom.us/j/1234567890")).status).toBe(204);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", "https://us02web.zoom.us/j/1234567890", false]]);
  });

  it("refuses every class for an extra session, and another Student's class", async () => {
    expect((await setLink("2026-11-12", LINK, true, { classSessionId: null })).json.error.fieldErrors.every).toBeTruthy();
    const b = client((await seedStudent("b@example.com")).cookie);
    const other = await b(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId: lectureId, date: "2026-11-12", startTime: "10:00", endTime: "12:00", every: false, link: LINK } });
    expect(other.status).toBe(404);
  });

  it("never logs a link, even when saving fails", async () => {
    const lines: string[] = [];
    const spies = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...x) => void lines.push(x.join(" "))));
    await setLink("2026-11-12", LINK, true);
    await setLink("2026-11-19", "https://zoom.us/j/55555555555x");
    const key = process.env.DATA_ENCRYPTION_KEY;
    delete process.env.DATA_ENCRYPTION_KEY;
    expect((await setLink("2026-11-26", OTHER)).status).toBe(500);
    process.env.DATA_ENCRYPTION_KEY = key;
    clock("2026-11-12", "09:50");
    await recorder(next.GET);
    spies.forEach((s) => s.mockRestore());
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toMatch(/zoom|12345678901|98765432109|55555555555/);
  });

  it("refuses to change or remove the link of a class the recorder already has (409), and keeps its link", async () => {
    await setLink("2026-11-12", LINK);
    await setLink("2026-11-19", LINK, true);
    clock("2026-11-12", "09:55");
    await recorder(next.GET);
    const refused = { status: 409, json: { error: { code: "CONFLICT", message: "The recorder already has this class, so its link can't be changed now." } } };
    expect(await setLink("2026-11-12", OTHER)).toMatchObject(refused); // Change
    expect(await setLink("2026-11-12", null)).toMatchObject(refused); // Remove
    expect((await rows()).map((r) => [r.status, decrypt(r.link_enc, loadKey())])).toEqual([["starting", LINK]]);
    clock("2026-11-19", "09:55");
    await recorder(next.GET); // a weekly class: its row is made when it is given out
    expect(await setLink("2026-11-19", null)).toMatchObject(refused);
    expect(await setLink("2026-11-19", OTHER)).toMatchObject(refused);
  });

  it("leaves links out of the export", async () => {
    await setLink("2026-11-12", LINK, true);
    await setLink("2026-11-19", OTHER);
    expect(JSON.stringify(await exportData(me.id))).not.toMatch(/online_link|link_enc|zoom/);
  });
});

describe("the recorder API", () => {
  it("answers only the recorder's token", async () => {
    expect((await recorder(next.GET, { token: null })).status).toBe(401);
    expect((await recorder(next.GET, { token: "wrong" })).status).toBe(401);
    expect((await recorder(next.GET)).status).toBe(204);
    expect((await recorder(status.POST, { token: "wrong", id: crypto.randomUUID(), body: { status: "recording" } })).status).toBe(401);
  });

  it("gives out a class's link once, from 15 minutes before its start", async () => {
    await setLink("2026-11-12", LINK, true);
    clock("2026-11-12", "09:44");
    expect((await recorder(next.GET)).status).toBe(204);
    clock("2026-11-12", "09:45");
    const got = await recorder(next.GET);
    expect(got).toEqual({
      status: 200,
      json: { id: expect.any(String), link: LINK, joinAs: "Student (recorder)", courseCode: "CS2010", kind: "lecture", date: "2026-11-12", startTime: "10:00", endTime: "12:00", fps: 15, quality: "standard" },
    });
    expect((await recorder(next.GET)).status).toBe(204);
    const [r] = await rows();
    expect(r).toMatchObject({ id: got.json.id, status: "starting", class_session_id: lectureId });
    expect(decrypt(r.link_enc, loadKey())).toBe(LINK);
  });

  it("gives the recorder the Student's smoothness and picture quality (#232)", async () => {
    const save = (recording: object) => a(settings.PATCH, "PATCH", "/settings", { body: { recording } });
    expect((await save({ fps: 25 })).json.recording).toEqual({ fps: 25, quality: "standard", name: "Student" }); // one at a time
    expect((await save({ quality: "high" })).json.recording).toEqual({ fps: 25, quality: "high", name: "Student" });
    for (const wrong of [{ fps: 60 }, { quality: "best" }, { crf: 1 }]) expect((await save(wrong)).status).toBe(400);
    await setLink("2026-11-12", LINK, true);
    clock("2026-11-12", "09:45");
    expect((await recorder(next.GET)).json).toMatchObject({ link: LINK, fps: 25, quality: "high" });
  });

  it("gives the recorder the name the Student chose, always with (recorder) (#236)", async () => {
    const save = (name: unknown) => a(settings.PATCH, "PATCH", "/settings", { body: { recording: { name } } });
    for (const wrong of ["", null, "waiting room"]) expect((await save(wrong)).json.error.fieldErrors.recording).toEqual(expect.any(String));
    expect((await save(" Kavin  Perera (Recorder) ")).json.recording).toEqual({ fps: 15, quality: "standard", name: "Kavin Perera" });
    await setLink("2026-11-12", LINK, true);
    clock("2026-11-12", "09:45");
    expect((await recorder(next.GET)).json).toMatchObject({ link: LINK, joinAs: "Kavin Perera (recorder)" });
  });

  it("gives out a one-class link up to 15 minutes after the start, and not later", async () => {
    await setLink("2026-11-12", OTHER);
    clock("2026-11-12", "10:16");
    expect((await recorder(next.GET)).status).toBe(204);
    clock("2026-11-12", "10:15");
    expect((await recorder(next.GET)).json.link).toBe(OTHER);
  });

  it("gives nothing for a Course with recording off, or a cancelled class", async () => {
    await setLink("2026-11-12", LINK, true);
    clock("2026-11-12", "09:55");
    await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: false } });
    expect((await recorder(next.GET)).status).toBe(204);
    await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: true } });
    await a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: lectureId, date: "2026-11-12" } });
    expect((await recorder(next.GET)).status).toBe(204);
  });

  it("gives out one class's link at a time: nothing while it has another class", async () => {
    const tutorialId = (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "tutorial", weekday: 4, startTime: "10:20", endTime: "11:00" } })).json.id;
    await setLink("2026-11-12", LINK, true);
    await setLink("2026-11-12", OTHER, true, { classSessionId: tutorialId, startTime: "10:20", endTime: "11:00" });
    clock("2026-11-12", "09:55");
    const { id } = (await recorder(next.GET)).json;
    clock("2026-11-12", "10:10");
    for (const s of ["waiting_room", "recording", "uploading"]) {
      await recorder(status.POST, { id, body: { status: s } });
      expect((await recorder(next.GET)).status).toBe(204);
    }
    await recorder(status.POST, { id, body: { status: "failed", error: "Zoom closed" } });
    expect((await recorder(next.GET)).json.link).toBe(OTHER);
  });

  it("takes the recorder's status for the class it was given, until it is done or failed", async () => {
    await setLink("2026-11-12", LINK);
    clock("2026-11-12", "09:55");
    const { id } = (await recorder(next.GET)).json;
    expect((await recorder(status.POST, { id, body: { status: "waiting_room" } })).status).toBe(204);
    expect((await recorder(status.POST, { id, body: { status: "paused" } })).status).toBe(400);
    expect((await recorder(status.POST, { id, body: { status: "failed", reason: "Not let in from the waiting room" } })).status).toBe(204);
    expect(await rows()).toMatchObject([{ status: "failed", failure_reason: "Not let in from the waiting room" }]);
    expect((await recorder(status.POST, { id, body: { status: "recording" } })).status).toBe(409);
    expect((await recorder(status.POST, { id: "not-a-uuid", body: { status: "recording" } })).status).toBe(404);
  });

  it("refuses a status for a class it wasn't given", async () => {
    await setLink("2026-11-12", LINK);
    const [r] = await rows();
    expect((await recorder(status.POST, { id: r.id, body: { status: "recording" } })).status).toBe(409);
  });
});

describe("the recorder VM", () => {
  const VM = "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/recorder";
  let az: Awaited<ReturnType<typeof startFakeAzure>>;
  beforeAll(async () => {
    az = await startFakeAzure(VM);
    Object.assign(process.env, { AZURE_IMDS_URL: az.url, AZURE_MANAGEMENT_URL: az.url });
  });
  afterAll(() => az.close());
  afterEach(() => void (az.calls.splice(0), (az.state.power = "PowerState/deallocated")));
  const posts = () => az.calls.filter((c) => c.startsWith("POST"));

  it("is off, with no network call at all, unless RECORDER_VM_ID is set", async () => {
    await setLink("2026-11-12", LINK, true);
    vi.stubEnv("RECORDER_VM_ID", undefined);
    const fetched = vi.spyOn(globalThis, "fetch");
    try {
      expect(azureVm()).toBeNull();
      await runRecorderVm(colombo("2026-11-12", "09:50"));
      expect(fetched).not.toHaveBeenCalled();
      expect(az.calls).toEqual([]);
    } finally {
      fetched.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("starts 10 minutes before a class, stays on while it is recorded, and deallocates after", async () => {
    await setLink("2026-11-12", LINK, true);
    const vm = azureVm(VM)!;
    clock("2026-11-12", "09:49");
    await runRecorderVm(colombo("2026-11-12", "09:49"), vm);
    expect(az.calls).toEqual(["GET {vm}/instanceView?api-version=2026-04-01"]);
    await runRecorderVm(colombo("2026-11-12", "09:50"), vm);
    expect(posts()).toEqual(["POST {vm}/start?api-version=2026-04-01"]);
    expect(az.state.tokens).toBe(1); // the managed identity's token is kept until it expires
    clock("2026-11-12", "09:55");
    const { id } = (await recorder(next.GET)).json;
    clock("2026-11-12", "12:09");
    await recorder(status.POST, { id, body: { status: "recording" } });
    await runRecorderVm(colombo("2026-11-12", "12:10"), vm); // no class in the next hour, but one is being recorded
    expect(posts()).toHaveLength(1);
    await recorder(status.POST, { id, body: { status: "failed", error: "Zoom closed" } });
    await runRecorderVm(colombo("2026-11-12", "12:11"), vm);
    expect(posts()).toEqual(["POST {vm}/start?api-version=2026-04-01", "POST {vm}/deallocate?api-version=2026-04-01"]);
    expect(az.state.power).toBe("PowerState/deallocated");
  });

  it.each([
    ["its Course's recording is turned off", () => a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: false } })],
    ["the class is cancelled", () => a(changes.POST, "POST", "/session-changes", { body: { kind: "cancel", classSessionId: lectureId, date: "2026-11-12" } })],
  ])("isn't deallocated while a class is recorded, though %s", async (_, drop) => {
    await setLink("2026-11-12", LINK, true);
    const vm = azureVm(VM)!;
    await runRecorderVm(colombo("2026-11-12", "09:50"), vm);
    clock("2026-11-12", "09:55");
    const { id } = (await recorder(next.GET)).json;
    await recorder(status.POST, { id, body: { status: "recording" } });
    await drop();
    clock("2026-11-12", "10:29");
    await recorder(status.POST, { id, body: { status: "recording" } });
    await runRecorderVm(colombo("2026-11-12", "10:30"), vm);
    expect(posts()).toEqual(["POST {vm}/start?api-version=2026-04-01"]);
  });

  it("isn't started for a Course with recording off, or a class with no link", async () => {
    const vm = azureVm(VM)!;
    await runRecorderVm(colombo("2026-11-12", "09:55"), vm);
    await setLink("2026-11-12", LINK, true);
    await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: false } });
    await runRecorderVm(colombo("2026-11-12", "09:55"), vm);
    expect(posts()).toEqual([]);
  });
});
