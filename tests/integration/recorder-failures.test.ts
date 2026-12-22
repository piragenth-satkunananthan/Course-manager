// Seam: what can go wrong with recording a class (#129, spec #124 D8, D9, D12) through the real route handlers, the
// worker's jobs and Postgres, with a fake Azure, Google and email server: every failed or skipped class in the Activity
// Log and emailed once, heartbeats, a silent recorder's one restart, overlaps, Drive nearly full, the VM never left on.
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as status from "@/app/api/recorder/[id]/status/route";
import * as upload from "@/app/api/recorder/[id]/upload/route";
import * as next from "@/app/api/recorder/next/route";
import * as activity from "@/app/api/v1/activity/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as course from "@/app/api/v1/courses/[id]/route";
import * as courses from "@/app/api/v1/courses/route";
import * as drive from "@/app/api/v1/google-drive/route";
import * as onlineClasses from "@/app/api/v1/online-classes/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as settings from "@/app/api/v1/settings/route";
import * as timetable from "@/app/api/v1/timetable/route";
import { encrypt, loadKey } from "@/server/crypto";
import { sendWaitingAlerts } from "@/server/data/alerts";
import { endMissedClasses, failClass, recordableClasses, recorderClasses } from "@/server/data/online-classes";
import { pool } from "@/server/db/client";
import { runDriveCheck } from "../../src/worker/scheduler/jobs";
import { azureVm, runRecorderVm } from "../../src/worker/scheduler/recorder-vm";
import { tick } from "../../src/worker/scheduler/tick";
import { startFakeAzure } from "../fake-azure";
import { startFakeGoogle } from "../fake-google";
import { client, resetData, seedStudent } from "./api";

// Something that happens between the worker's two reads of the classes, whichever it does first.
const between = vi.hoisted(() => ({ reads: null as null | (() => Promise<unknown>) }));
vi.mock("@/server/data/online-classes", async (load) => {
  const real = await load<typeof import("@/server/data/online-classes")>();
  const thenBetween = <A extends unknown[], R>(read: (...a: A) => Promise<R>) => async (...a: A) => {
    const r = await read(...a);
    const happens = between.reads;
    between.reads = null;
    await happens?.();
    return r;
  };
  return { ...real, recorderClasses: thenBetween(real.recorderClasses), recordableClasses: thenBetween(real.recordableClasses) };
});

const TOKEN = "recorder-token-for-tests";
const LINK = "https://us06web.zoom.us/j/12345678901?pwd=abc";
const VM = "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/recorder";
const FILE = { name: "CS2010 2026-11-12 10-00 lecture.mp4", sizeBytes: 11, mimeType: "video/mp4" };
// The lecture is on Thursdays 10:00–12:00, the tutorial 10:20–11:00 when a test adds it.
const colombo = (time: string, date = "2026-11-12") => new Date(`${date}T${time}:00+05:30`);
const clock = (time: string) => vi.setSystemTime(colombo(time));

let g: Awaited<ReturnType<typeof startFakeGoogle>>;
let az: Awaited<ReturnType<typeof startFakeAzure>>;
let mail: Server;
let sent: { subject: string; text: string }[] = [];
let mailDown = false;
let a: ReturnType<typeof client>;
let me: { id: string; cookie: string };
let courseId: string;
let lectureId: string;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  g = await startFakeGoogle();
  az = await startFakeAzure(VM);
  mail = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => mailDown ? res.writeHead(500).end() : (sent.push(JSON.parse(body)), res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `m${sent.length}` }))));
  });
  await new Promise<void>((r) => mail.listen(0, "127.0.0.1", r));
  Object.assign(process.env, {
    GOOGLE_OAUTH_BASE_URL: g.url, GOOGLE_API_BASE_URL: g.url, GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret",
    AZURE_IMDS_URL: az.url, AZURE_MANAGEMENT_URL: az.url,
    EMAIL_API_BASE_URL: `http://127.0.0.1:${(mail.address() as { port: number }).port}`, RESEND_API_KEY: "re_test",
  });
});
afterAll(async () => {
  vi.useRealTimers();
  await Promise.all([g.close(), az.close(), new Promise((r) => mail.close(r))]);
});

beforeEach(async () => {
  clock("08:00");
  await resetData();
  await pool.query("delete from recorder_token; delete from recorder_vm_trying");
  await pool.query("insert into recorder_token (token_hash) values ($1)", [createHash("sha256").update(TOKEN).digest("hex")]);
  me = await seedStudent("a@example.com");
  a = client(me.cookie);
  await pool.query("insert into google_drive_link (student_id, refresh_token_enc, email) values ($1, $2, 'student@gmail.com')", [me.id, encrypt("rt-failures-test", loadKey())]);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
  await record(true);
  lectureId = await addClass("lecture", "10:00", "12:00");
  sent = [];
  mailDown = false;
  az.calls.splice(0);
  Object.assign(az.state, { power: "PowerState/deallocated", fail: [], stops: "PowerState/deallocated" });
  Object.assign(g.state, { uploadRefused: null, aboutDown: false, quota: {} });
});

const record = (on: boolean) => a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: on } });
const addClass = async (kind: string, startTime: string, endTime: string): Promise<string> =>
  (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind, weekday: 4, startTime, endTime } })).json.id;
const link = (classSessionId: string, startTime: string, endTime: string, over: object = {}) =>
  a(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId, date: "2026-11-12", startTime, endTime, every: true, link: LINK, ...over } });
const linkLecture = (over: object = {}) => link(lectureId, "10:00", "12:00", over);
const linkTutorial = async () => link(await addClass("tutorial", "10:20", "11:00"), "10:20", "11:00");

type RecorderHandler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
async function recorder(handler: RecorderHandler, id = "", body?: unknown) {
  const req = new Request(`http://localhost:3100/api/recorder/${id}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await handler(req, { params: Promise.resolve({ id }) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const report = (id: string, body: object) => recorder(status.POST, id, body);
const take = async (time = "09:55"): Promise<string> => (clock(time), (await recorder(next.GET)).json.id);
/** The worker's minute: the recorder job, then the emails that wait. It has been running all along unless told. */
async function minute(time: string, watchingSince = new Date(0)) {
  clock(time);
  await runRecorderVm(colombo(time), azureVm(VM), watchingSince);
  await sendWaitingAlerts(colombo(time));
}
const posts = () => az.calls.filter((c) => c.startsWith("POST")).map((c) => c.match(/\{vm\}\/(\w+)/)![1]);
const rows = async () => (await pool.query("select id, status, failure_reason as reason, reported_at, restart_at, drive_link from online_class order by start_time")).rows;
const row = async (id: string) => (await rows()).find((r) => r.id === id);
const failures = async () => (await pool.query("select payload from activity_event where kind = 'recording_failed' order by created_at")).rows.map((r) => r.payload);
const alerts = async () => (await pool.query("select payload->>'cause' as cause from activity_event where kind = 'alert' order by created_at")).rows.map((r) => r.cause);
/** The recorder's upload: the app's address, then the file's bytes to Drive. */
async function uploaded(id: string) {
  const { uploadUrl } = (await recorder(upload.POST, id, FILE)).json;
  return ((await (await fetch(uploadUrl, { method: "PUT", headers: { "content-range": "bytes 0-10/11" }, body: "video bytes" })).json()) as { id: string }).id;
}
const occurrence = async () => (await a(timetable.GET, "GET", "/timetable", { query: { week: "2026-11-09" } })).json.map((o: Record<string, unknown>) => [o.startTime, o.recordingLink, o.recordingError]);

describe("a class that wasn't recorded", () => {
  it.each([
    "not let in from the waiting room", "the host didn't start the meeting", "the class's Zoom link couldn't be opened",
    "couldn't upload the recording to Google Drive", "Google Drive is full", "Google Drive isn't connected",
  ])("ends as failed with its reason on the class, in the Activity Log and in one email: %s", async (error) => {
    await linkLecture();
    const id = await take();
    expect((await report(id, { status: "failed", error })).status).toBe(204);
    expect(await row(id)).toMatchObject({ status: "failed", reason: error });
    expect(await occurrence()).toEqual([["10:00", null, error]]);
    expect(await failures()).toMatchObject([{ onlineClassId: id, courseCode: "CS2010", kind: "lecture", date: "2026-11-12", startTime: "10:00", reason: error, driveLink: null }]);
    expect((await a(activity.GET, "GET", "/activity", { query: { filter: "attention" } })).json.items).toMatchObject([{ kind: "recording_failed" }]);
    await minute("10:21");
    await minute("10:22");
    expect(sent.map((m) => m.subject)).toEqual(["Course-manager needs you: an online class wasn't recorded"]);
    expect(sent[0]!.text).toContain(`CS2010 lecture on Thu 12 Nov at 10:00: ${error}.`);
  });

  it("is told the same way when the recorder skips it, and when it gives no reason", async () => {
    await linkLecture();
    const id = await take();
    await report(id, { status: "skipped" });
    expect(await failures()).toMatchObject([{ reason: "the recorder didn't say why" }]);
    await minute("10:21");
    expect(sent).toHaveLength(1);
  });

  it("is emailed when quiet hours end, and not at all with the alert turned off; it stays in the Activity Log", async () => {
    await linkLecture();
    await a(settings.PATCH, "PATCH", "/settings", { body: { notify: { quietStart: "10:00", quietEnd: "13:00" } } });
    await report(await take(), { status: "failed", error: "Zoom closed" });
    await minute("10:21");
    expect(sent).toEqual([]);
    await minute("13:01");
    expect(sent).toHaveLength(1);
    await pool.query("delete from online_class");
    expect((await a(settings.PATCH, "PATCH", "/settings", { body: { alertsOff: ["recording"] } })).status).toBe(200);
    await report(await take(), { status: "failed", error: "Zoom closed" });
    await minute("13:02");
    expect(sent).toHaveLength(1);
    expect(await failures()).toHaveLength(2);
  });

  it("never carries a link in its reason", async () => {
    await linkLecture();
    const id = await take();
    await report(id, { status: "failed", error: `can't open ${LINK} or zoommtg://zoom.us/join?confno=1 or us06web.zoom.us/j/1.\n Sign in at www.example.com/x, bit.ly/a or 192.0.2.1. ` });
    expect((await row(id)).reason).toBe("can't open (link) or (link) or (link) Sign in at (link) (link) or (link)");
  });

  it("is emailed later when the mail server fails, for a day; the Activity Log has it once", async () => {
    await linkLecture();
    const id = await take();
    await report(id, { status: "failed", error: "Zoom closed" });
    mailDown = true;
    await minute("10:21");
    mailDown = false;
    await minute("10:22");
    await minute("10:23");
    expect(sent).toHaveLength(1);
    expect(await failures()).toHaveLength(1);

    await pool.query("update activity_event set created_at = $1, payload = payload || '{\"emailWaiting\": true}' where kind = 'recording_failed'", [colombo("10:20")]);
    mailDown = true;
    await sendWaitingAlerts(colombo("10:20", "2026-11-13"));
    mailDown = false;
    await sendWaitingAlerts(colombo("10:21", "2026-11-13")); // a day old: not worth an email any more
    expect(sent).toHaveLength(1);
  });
});

describe("heartbeats", () => {
  it("takes starting and every repeat (204), keeping the time of the last report", async () => {
    await linkLecture();
    const id = await take("09:50");
    expect(+(await row(id)).reported_at).toBe(+colombo("09:50"));
    for (const [time, s] of [["09:51", "starting"], ["09:52", "waiting_room"], ["09:53", "waiting_room"], ["10:01", "recording"]] as const) {
      clock(time);
      expect((await report(id, { status: s })).status).toBe(204);
      expect(await row(id)).toMatchObject({ status: s, reported_at: colombo(time) });
    }
  });

  it("never goes backwards: a late earlier status only refreshes the time", async () => {
    await linkLecture();
    const id = await take();
    await report(id, { status: "uploading" });
    clock("10:30");
    for (const s of ["recording", "starting"]) expect((await report(id, { status: s })).status).toBe(204);
    expect(await row(id)).toMatchObject({ status: "uploading", reported_at: colombo("10:30") });
    await report(id, { status: "failed", error: "Zoom closed" });
    expect((await report(id, { status: "uploading" })).status).toBe(409);
  });
});

describe("a recorder that stops during a class", () => {
  async function silentSince1030() {
    await linkLecture();
    az.state.power = "PowerState/running";
    const id = await take();
    clock("10:30");
    await report(id, { status: "recording" });
    return id;
  }

  it("is restarted once after 5 minutes: deallocated, waited for, started; what it saved is then on the class with the reason", async () => {
    const id = await silentSince1030();
    await minute("10:34");
    expect(posts()).toEqual([]);
    az.state.stops = "PowerState/deallocating";
    await minute("10:35");
    await minute("10:36");
    expect(posts()).toEqual(["deallocate"]);
    az.state.power = "PowerState/deallocated";
    await minute("10:37");
    await minute("10:38");
    expect(posts()).toEqual(["deallocate", "start"]);
    clock("10:40");
    expect((await report(id, { status: "uploading" })).status).toBe(204);
    const error = "the recorder stopped during the class; what was recorded is in Drive";
    const driveFileId = await uploaded(id);
    expect((await report(id, { status: "failed", error, driveFileId, durationSeconds: 1800 })).status).toBe(204);
    const driveLink = `https://drive.google.com/file/d/${driveFileId}/view?usp=drivesdk`;
    expect(await row(id)).toMatchObject({ status: "failed", reason: error, drive_link: driveLink });
    expect(await occurrence()).toEqual([["10:00", driveLink, error]]);
    expect(await failures()).toMatchObject([{ reason: error, driveLink, durationSeconds: 1800 }]);
    await minute("10:41");
    expect(posts()).toEqual(["deallocate", "start", "deallocate"]); // nothing left to do today
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain(driveLink);
  });

  it("is given up 15 minutes after the restart began, and not restarted again", async () => {
    const id = await silentSince1030();
    for (const t of ["10:35", "10:36", "10:37", "10:49"]) await minute(t);
    expect(posts()).toEqual(["deallocate", "start"]);
    expect((await row(id)).status).toBe("recording");
    await minute("10:50");
    expect(await row(id)).toMatchObject({ status: "failed", reason: "the recorder stopped working during the class" });
    expect(await failures()).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(az.state.power).toBe("PowerState/deallocated");
    expect((await report(id, { status: "uploading" })).status).toBe(409);
  });

  it("isn't restarted when it reports again before the VM could be stopped", async () => {
    const id = await silentSince1030();
    az.state.fail = ["deallocate"];
    await minute("10:35");
    az.state.fail = [];
    clock("10:36");
    await report(id, { status: "recording" });
    await minute("10:36");
    expect(posts()).toEqual(["deallocate"]); // the one that failed
    expect(az.state.power).toBe("PowerState/running");
  });

  it("is started once when Azure starts the VM but its answer is lost", async () => {
    const id = await silentSince1030();
    const { powerState, start, deallocate } = azureVm(VM)!;
    const vm = { powerState, deallocate, start: async () => (await start(), Promise.reject(new Error("timeout"))) };
    for (const t of ["10:35", "10:36", "10:37", "10:38", "10:39"]) {
      clock(t);
      await runRecorderVm(colombo(t), vm, new Date(0));
    }
    expect(posts()).toEqual(["deallocate", "start"]);
    expect((await row(id)).status).toBe("recording");
  });

  it("is started again next minute when that start failed", async () => {
    await silentSince1030();
    await minute("10:35");
    az.state.fail = ["start"];
    await minute("10:36");
    az.state.fail = [];
    await minute("10:37");
    expect(posts()).toEqual(["deallocate", "start", "start"]);
  });

  /** Azure, with something happening while it is asked for the VM's state (up to 40 s). */
  const whileAsked = (during: () => Promise<unknown>) => {
    const vm = azureVm(VM)!;
    return { ...vm, powerState: async () => (await during(), vm.powerState()) };
  };

  it("isn't restarted when it reports again while Azure is asked for the VM's state", async () => {
    const id = await silentSince1030();
    clock("10:35");
    await runRecorderVm(colombo("10:35"), whileAsked(() => report(id, { status: "recording" })), new Date(0));
    expect(posts()).toEqual([]);
    expect((await row(id)).restart_at).toBeNull();
  });

  it("isn't ended when it reports again after the worker looked", async () => {
    const id = await silentSince1030();
    await pool.query("update online_class set restart_at = $1", [colombo("10:35")]);
    clock("10:50");
    const [seen] = await recorderClasses();
    await report(id, { status: "uploading" });
    await failClass(seen!, "the recorder stopped working during the class");
    expect(await row(id)).toMatchObject({ status: "uploading", reason: null });
    expect(await failures()).toEqual([]);
  });

  it("isn't restarted for a silence while the worker itself was off", async () => {
    await silentSince1030();
    await minute("10:45", colombo("10:44"));
    expect(posts()).toEqual([]);
  });

  it("takes only a file of the Course's folder with failed, as with done", async () => {
    const id = await silentSince1030();
    expect(await report(id, { status: "failed", error: "x", driveFileId: "someone-elses" })).toEqual({ status: 409, json: { error: "drive_file_not_found" } });
    expect((await report(id, { status: "failed", durationSeconds: 60 })).status).toBe(400);
    expect((await report(id, { status: "skipped", driveFileId: "f1" })).status).toBe(400);
    expect((await row(id)).status).toBe("recording");
  });
});

describe("an upload that keeps failing", () => {
  it("keeps the VM on while the recorder waits and reports, gives a new address each time, and ends at 4 hours", async () => {
    await linkLecture();
    az.state.power = "PowerState/running";
    const id = await take();
    clock("12:30");
    await report(id, { status: "uploading" });
    g.state.uploadRefused = { status: 403, reason: "storageQuotaExceeded" };
    expect(await recorder(upload.POST, id, FILE)).toEqual({ status: 409, json: { error: "drive_full" } });
    for (const t of ["12:31", "12:42", "13:43", "14:30"]) {
      clock(t);
      expect((await report(id, { status: "uploading" })).status).toBe(204);
      await minute(t);
    }
    expect(posts()).toEqual([]);
    g.state.uploadRefused = null;
    expect((await recorder(upload.POST, id, FILE)).status).toBe(200);
    clock("16:30");
    await report(id, { status: "uploading" });
    await minute("16:30");
    expect(await row(id)).toMatchObject({ status: "failed", reason: "the recorder took too long to finish" });
    expect(posts()).toEqual(["deallocate"]);
  });
});

describe("a class the recorder never took", () => {
  it("overlapped: the first to start is recorded, the other skipped and told once", async () => {
    await linkLecture();
    await linkTutorial();
    await minute("09:50");
    const id = await take();
    for (const t of ["10:10", "10:35"]) {
      clock(t);
      await report(id, { status: "recording" });
      await minute(t);
    }
    expect((await rows()).map((r) => r.status)).toEqual(["recording"]); // its link could still be given out at 10:35
    clock("10:36");
    await report(id, { status: "recording" });
    await minute("10:36");
    await minute("10:37");
    expect(await rows()).toMatchObject([{ status: "recording" }, { status: "skipped", reason: "not recorded: overlapped" }]);
    expect(await failures()).toMatchObject([{ kind: "tutorial", startTime: "10:20", reason: "not recorded: overlapped" }]);
    expect(sent.map((m) => m.text)).toEqual([expect.stringContaining("CS2010 tutorial on Thu 12 Nov at 10:20: overlapped.")]);
    expect(await occurrence()).toEqual([["10:00", null, null], ["10:20", null, "not recorded: overlapped"]]);
  });

  it("a class right after another says the recorder was still busy with that one, not that they overlapped", async () => {
    await linkLecture();
    await link(await addClass("tutorial", "12:00", "13:00"), "12:00", "13:00");
    await minute("09:50");
    const id = await take();
    for (const t of ["11:50", "12:16"]) {
      clock(t);
      await report(id, { status: "uploading" });
      await minute(t);
    }
    expect(await failures()).toMatchObject([{ kind: "tutorial", reason: "the recorder was still busy with the class before" }]);
  });

  it("is told when the VM never started, with the start's own alert once; the class can't be given out any more", async () => {
    await linkLecture();
    az.state.fail = ["start"];
    for (const t of ["09:50", "09:51", "09:59"]) await minute(t);
    expect(posts()).toEqual(["start", "start", "start"]);
    expect(sent).toEqual([]);
    for (const t of ["10:00", "10:01", "10:15"]) await minute(t);
    expect(await alerts()).toEqual(["recorder_not_starting"]);
    expect(await rows()).toEqual([]);
    await minute("10:16");
    await minute("10:17");
    expect(await rows()).toMatchObject([{ status: "failed", reason: "the recorder didn't start in time" }]);
    expect(sent.map((m) => m.subject)).toEqual(["Course-manager needs you: the recorder isn't starting", "Course-manager needs you: an online class wasn't recorded"]);
  });

  it("is told for a one-class link too, and after the worker was down as its window closed", async () => {
    await linkLecture({ every: false });
    await minute("09:20"); // seen an hour before, then nothing until 11:00
    await minute("11:00");
    expect(await rows()).toMatchObject([{ status: "failed", reason: "the recorder didn't start in time" }]);
  });

  it("is told when the worker was down until the next day", async () => {
    await linkLecture();
    await minute("09:20");
    vi.setSystemTime(colombo("06:30", "2026-11-13"));
    for (const t of ["06:30", "06:31"]) await runRecorderVm(colombo(t, "2026-11-13"), azureVm(VM), new Date(0));
    expect(await failures()).toMatchObject([{ date: "2026-11-12", reason: "the recorder didn't start in time" }]);
    expect((await pool.query("select * from recording_due")).rows).toEqual([]);
  });

  it("isn't ended when the recorder took it after the worker looked", async () => {
    await linkLecture({ every: false });
    await minute("09:50");
    clock("10:15");
    const asked = await recordableClasses(colombo("08:00"), colombo("11:00"));
    const id = await take("10:15");
    await endMissedClasses(colombo("10:16"), asked, []);
    expect(await row(id)).toMatchObject({ status: "starting", reason: null });
    expect(await failures()).toEqual([]);
  });

  it("is told for the other classes when one can't be saved, and for that one a minute later", async () => {
    await linkLecture();
    await linkTutorial();
    await minute("09:50");
    await pool.query(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$;
      create trigger refuse before insert on online_class for each row when (new.start_time = '10:00') execute function refuse()`);
    try {
      await minute("10:40");
    } finally {
      await pool.query("drop trigger refuse on online_class; drop function refuse()");
    }
    expect((await failures()).map((f) => f.kind)).toEqual(["tutorial"]);
    await minute("10:41");
    expect((await failures()).map((f) => f.kind)).toEqual(["tutorial", "lecture"]);
  });

  it("isn't told when nobody asked for it in time: recording or the link added later, or recording turned off", async () => {
    await linkLecture();
    await record(false);
    await minute("09:55");
    await minute("10:20");
    await record(true); // too late for this one
    await minute("10:21");
    expect(await rows()).toEqual([]);
    clock("10:36");
    await linkTutorial(); // on a class from 10:20, which could be given out until 10:35
    await minute("10:40");
    expect(await failures()).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("isn't told when recording was asked for, turned off, and on again after the class started", async () => {
    await linkLecture();
    await minute("09:55");
    await record(false);
    await minute("10:05");
    clock("10:20");
    await record(true);
    await minute("10:30");
    expect(await failures()).toEqual([]);
  });
});

describe("the VM is never left running", () => {
  it.each([["deallocate"], ["instanceView"]] as const)("retries every minute while %s fails, and alerts once after 30 minutes", async (call) => {
    Object.assign(az.state, { power: "PowerState/running", fail: ["deallocate", call] });
    for (const t of ["13:00", "13:01", "13:29"]) await minute(t);
    expect(posts()).toEqual(["deallocate", "deallocate", "deallocate"]);
    expect(sent).toEqual([]);
    for (const t of ["13:30", "13:31", "14:30"]) await minute(t);
    expect(await alerts()).toEqual(["recorder_not_shutting_down"]);
    expect(sent.map((m) => m.subject)).toEqual(["Course-manager needs you: the recorder can't be shut down"]);
    az.state.fail = [];
    await minute("14:31");
    await minute("14:32");
    expect(az.state.power).toBe("PowerState/deallocated");
    expect((await pool.query("select * from recorder_vm_trying")).rows).toEqual([]);
  });

  it("alerts for each time it can't be shut down, also twice in a day, and again until the email goes out", async () => {
    Object.assign(az.state, { power: "PowerState/running", fail: ["deallocate"] });
    for (const t of ["13:00", "13:30"]) await minute(t);
    az.state.fail = [];
    await minute("13:31");
    await minute("13:32");
    expect(sent).toHaveLength(1);
    Object.assign(az.state, { power: "PowerState/running", fail: ["deallocate"] });
    mailDown = true;
    for (const t of ["18:00", "18:30"]) await minute(t);
    mailDown = false;
    for (const t of ["18:31", "18:32", "19:30"]) await minute(t);
    expect(sent).toHaveLength(2);
    expect(await alerts()).toEqual(["recorder_not_shutting_down", "recorder_not_shutting_down"]);
  });

  it("isn't deallocated just as it takes a class", async () => {
    await linkLecture();
    az.state.power = "PowerState/running";
    clock("09:55");
    let id = "";
    between.reads = async () => (id = (await recorder(next.GET)).json.id);
    await minute("09:55");
    expect(await row(id)).toMatchObject({ status: "starting", restart_at: null });
    expect(posts()).toEqual([]);
  });

  it("isn't deallocated while the classes to come can't be read: the job fails, and it is told after 30 minutes", async () => {
    await linkLecture();
    await pool.query("update class_session set online_link_enc = '\\x00'");
    az.state.power = "PowerState/running";
    for (const t of ["13:00", "13:01", "13:29"]) await expect(minute(t)).rejects.toThrow();
    expect(sent).toEqual([]);
    for (const t of ["13:30", "13:31"]) await expect(minute(t)).rejects.toThrow();
    expect(posts()).toEqual([]);
    expect(await alerts()).toEqual(["recorder_not_shutting_down"]);
  });

  it("doesn't stop the worker's other jobs, nor mark the scheduler unhealthy, when Azure fails", async () => {
    vi.stubEnv("RECORDER_VM_ID", VM);
    Object.assign(az.state, { power: "PowerState/running", fail: ["instanceView", "deallocate", "start"] });
    g.state.quota = { limit: "1000", usage: "999" };
    try {
      clock("13:00");
      await tick(colombo("13:00"));
    } finally {
      vi.unstubAllEnvs();
    }
    expect(posts()).toEqual(["deallocate"]);
    expect(await alerts()).toEqual(["drive_almost_full"]);
    expect((await pool.query("select detail from health_signal where component = 'scheduler'")).rows).toEqual([{ detail: null }]);
  });
});

describe("Google Drive almost full (D12)", () => {
  const GB = 1024 ** 3;
  const quota = (free: number) => (g.state.quota = { limit: String(15 * GB), usage: String(15 * GB - free) });
  const almostFull = async () => (await a(drive.GET, "GET", "/google-drive")).json.almostFull;

  it("under 1 GB warns in Settings and is told once until space is freed, then again", async () => {
    quota(GB);
    await runDriveCheck(colombo("08:00"));
    expect(await almostFull()).toBe(false);
    quota(GB - 1);
    await runDriveCheck(colombo("14:01"));
    await runDriveCheck(colombo("15:02"));
    await runDriveCheck(colombo("15:02", "2026-11-13")); // not again after 12 hours either
    expect(await almostFull()).toBe(true);
    expect(await alerts()).toEqual(["drive_almost_full"]);
    expect(sent.map((m) => m.subject)).toEqual(["Course-manager needs you: Google Drive is almost full"]);
    quota(2 * GB);
    await runDriveCheck(colombo("16:03", "2026-11-13")); // looked at every hour while almost full
    expect(await almostFull()).toBe(false);
    quota(0);
    await runDriveCheck(colombo("23:00", "2026-11-13"));
    expect(await alerts()).toEqual(["drive_almost_full", "drive_almost_full"]);
  });

  it("never for an account with no limit, nor when Drive can't say", async () => {
    g.state.quota = { usage: String(100 * GB) };
    await runDriveCheck(colombo("08:00"));
    quota(0);
    g.state.aboutDown = true;
    await runDriveCheck(colombo("14:01"));
    expect(await almostFull()).toBe(false);
    expect(await alerts()).toEqual([]);
    expect((await a(drive.GET, "GET", "/google-drive")).json.disconnectedAt).toBeNull();
  });
});
