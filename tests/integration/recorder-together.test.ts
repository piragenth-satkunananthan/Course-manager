// Seam: the two halves of online class recording together (#129): the recorder's own functions (recorder/lib.sh, in bash)
// over HTTP to the app's real recorder route handlers, with Postgres, a fake Azure and a fake Google. Only Zoom, the desktop
// and ffmpeg are left out: a class's joined recording is put in its folder.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as status from "@/app/api/recorder/[id]/status/route";
import * as upload from "@/app/api/recorder/[id]/upload/route";
import * as next from "@/app/api/recorder/next/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as course from "@/app/api/v1/courses/[id]/route";
import * as courses from "@/app/api/v1/courses/route";
import * as onlineClasses from "@/app/api/v1/online-classes/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { encrypt, loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { azureVm, runRecorderVm } from "../../src/worker/scheduler/recorder-vm";
import { startFakeAzure } from "../fake-azure";
import { startFakeGoogle } from "../fake-google";
import { client, resetData, seedStudent } from "./api";

const TOKEN = "recorder-token-for-tests";
const LINK = "https://us06web.zoom.us/j/12345678901?pwd=abc";
const VM = "/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/recorder";
const BYTES = 300_000; // two chunks
const colombo = (time: string) => new Date(`2026-11-12T${time}:00+05:30`); // a Thursday; the lecture is 10:00 to 12:00

let g: Awaited<ReturnType<typeof startFakeGoogle>>;
let az: Awaited<ReturnType<typeof startFakeAzure>>;
let app: Server;
let dir: string;
let asked: string[]; // what the recorder asked the app for, and the answer: "status 204"

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  g = await startFakeGoogle();
  az = await startFakeAzure(VM);
  Object.assign(process.env, {
    GOOGLE_OAUTH_BASE_URL: g.url, GOOGLE_API_BASE_URL: g.url, GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret",
    AZURE_IMDS_URL: az.url, AZURE_MANAGEMENT_URL: az.url,
  });
  // Next.js's part: the route handlers by their paths.
  app = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p as Buffer);
    const [, id = "", what] = req.url!.match(/^\/api\/recorder\/(?:([^/]+)\/)?(next|status|upload)$/) ?? [];
    const handler = { next: next.GET, status: status.POST, upload: upload.POST }[what as "next"];
    const body = parts.length ? Buffer.concat(parts) : undefined;
    const r = await handler(new Request(`http://localhost${req.url}`, { method: req.method, headers: { authorization: req.headers.authorization ?? "" }, body }), { params: Promise.resolve({ id }) });
    asked.push(`${what} ${r.status}`);
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
});
afterAll(async () => {
  vi.useRealTimers();
  await Promise.all([g.close(), az.close(), new Promise((r) => app.close(r))]);
});

beforeEach(async () => {
  vi.setSystemTime(colombo("08:00"));
  asked = [];
  dir = mkdtempSync(join(tmpdir(), "rec-together-"));
  writeFileSync(join(dir, "token"), `${TOKEN}\n`);
  await resetData();
  await pool.query("delete from recorder_token; delete from recorder_vm_trying");
  await pool.query("insert into recorder_token (token_hash) values ($1)", [createHash("sha256").update(TOKEN).digest("hex")]);
  const me = await seedStudent("a@example.com");
  const a = client(me.cookie);
  await pool.query("insert into google_drive_link (student_id, refresh_token_enc, email) values ($1, $2, 'student@gmail.com')", [me.id, encrypt("rt-together-test", loadKey())]);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  const courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
  await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: true } });
  const classSessionId = (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: 4, startTime: "10:00", endTime: "12:00" } })).json.id;
  await a(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId, date: "2026-11-12", startTime: "10:00", endTime: "12:00", every: true, link: LINK } });
  az.calls.splice(0);
  Object.assign(az.state, { power: "PowerState/deallocated", fail: [], stops: "PowerState/deallocated" });
  Object.assign(g.state, { uploadRefused: null, failNextChunk: false });
  g.files.clear();
  await minute("09:50"); // the VM is started for the class
  vi.setSystemTime(colombo("09:55"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The worker's minute. */
async function minute(time: string) {
  vi.setSystemTime(colombo(time));
  await runRecorderVm(colombo(time), azureVm(VM), new Date(0));
}
/** A script with recorder/lib.sh loaded, as agent.sh runs; what it printed. */
const recorder = async (script: string, env: Record<string, string> = {}) =>
  (await promisify(execFile)("bash", ["-c", `source "$0"; REC_DIR=$1; ${script}`, join(process.cwd(), "recorder/lib.sh"), dir], {
    env: { NODE_ENV: "test", PATH: process.env.PATH, RECORDER_APP_URL: `http://127.0.0.1:${(app.address() as AddressInfo).port}`, RECORDER_TOKEN_FILE: join(dir, "token"), RECORDER_CHUNK_BYTES: "262144", RECORDER_RETRY_S: "0", RECORDER_BEAT_S: "0.2", RECORDER_UPLOAD_PAUSES: "0 0 0", ...env },
  })).stdout;
// As agent.sh's record_class: takes the class, reports it, and has its recording in the class's folder.
const RECORD = `out=$(api GET /api/recorder/next); j=\${out%$'\\n'*}; id=$(jq -r .id <<<"$j"); DIR=$(class_dir "$REC_DIR" "$id"); mkdir "$DIR"
  drive_name "$j" >"$DIR/unfinished"; set_status "$id" starting; set_status "$id" waiting_room; set_status "$id" recording
  head -c ${BYTES} /dev/zero >"$DIR/class.mp4";`;
const posts = () => az.calls.filter((c) => c.startsWith("POST")).map((c) => c.match(/\{vm\}\/(\w+)/)![1]);
const row = async () => (await pool.query("select id, status, failure_reason as reason, drive_link as link from online_class")).rows[0];
/** The recording in the fake Drive, whole and under its name, as the class's link has it. */
function inDrive() {
  const [f] = [...g.files.values()].filter((x) => x.mimeType === "video/mp4");
  expect(f).toMatchObject({ name: "CS2010 2026-11-12 10-00 lecture.mp4" });
  expect(f!.data!.length).toBe(BYTES);
  return `https://drive.google.com/file/d/${f!.id}/view?usp=drivesdk`;
}

it("a class is recorded: given out, reported, uploaded, done with its Drive file; then the VM is shut down", async () => {
  const out = await recorder(`${RECORD} finish "$DIR"`);
  expect(asked.filter((a, i) => a !== asked[i - 1])).toEqual(["next 200", "status 204", "upload 200", "status 204"]);
  expect(await row()).toMatchObject({ status: "done", reason: null, link: inDrive() });
  expect(existsSync(join(dir, (await row()).id))).toBe(false); // deleted once Drive has it
  expect(out).not.toMatch(/zoom\.us|session|recorder-token/);
  await minute("12:10");
  expect(posts()).toEqual(["start", "deallocate"]);
});

it("an upload that fails is tried again, with the VM left on, and the class is done", async () => {
  g.state.uploadRefused = { status: 403, reason: "storageQuotaExceeded" };
  const recording = recorder(`${RECORD} finish "$DIR"`, { RECORDER_UPLOAD_PAUSES: "1 1 1" });
  await vi.waitFor(() => expect(asked).toContain("upload 409"), { timeout: 10_000, interval: 50 });
  vi.setSystemTime(colombo("12:31"));
  const before = asked.length;
  await vi.waitFor(() => expect(asked.length).toBeGreaterThan(before + 1), { timeout: 10_000, interval: 50 }); // heartbeats
  await minute("12:31");
  Object.assign(g.state, { uploadRefused: null, failNextChunk: true }); // room again; then the connection drops half-way
  await recording;
  expect(asked.filter((a) => a.startsWith("upload"))).toEqual(["upload 409", "upload 200"]);
  expect(asked.filter((a) => a.startsWith("status")).every((a) => a === "status 204")).toBe(true); // the heartbeats too
  expect(await row()).toMatchObject({ status: "done", link: inDrive() });
  expect(posts()).toEqual(["start"]);
});

it("a recorder that dies mid-class has its VM restarted, uploads what was saved and says why; it never takes the class again", async () => {
  await expect(recorder(`${RECORD} kill -KILL $$`)).rejects.toThrow();
  for (const t of ["10:00", "10:01"]) await minute(t); // 5 minutes of silence: deallocated, then started
  expect(posts()).toEqual(["start", "deallocate", "start"]);
  await recorder(`recover "$REC_DIR"; api GET /api/recorder/next`);
  expect(asked.at(-1)).toBe("next 204");
  expect(await row()).toMatchObject({ status: "failed", reason: "the recorder stopped during the class; what was recorded is in Drive", link: inDrive() });
  await minute("10:02");
  expect(posts()).toEqual(["start", "deallocate", "start", "deallocate"]);
});

it("a class the worker has given up is no longer the recorder's: 409, nothing more is sent, and its file stays", async () => {
  await expect(recorder(`${RECORD} kill -KILL $$`)).rejects.toThrow();
  for (const t of ["10:00", "10:01", "10:15"]) await minute(t);
  const failed = { status: "failed", reason: "the recorder stopped working during the class", link: null };
  expect(await row()).toMatchObject(failed);
  asked = [];
  await recorder(`recover "$REC_DIR"; recover "$REC_DIR"; resend_finals "$REC_DIR"`);
  expect(asked).toEqual(["status 409"]);
  expect(await row()).toMatchObject(failed);
  expect(existsSync(join(dir, (await row()).id, "class.mp4"))).toBe(true);
});

it("a class taken from it while it records: the heartbeat's 409 tells it to stop", async () => {
  const recording = recorder(`${RECORD} while ours; do sleep 0.1; done; finish "$DIR"; echo left`);
  await vi.waitFor(() => expect(asked.length).toBeGreaterThan(5), { timeout: 10_000, interval: 50 });
  await pool.query("update online_class set status = 'failed', failure_reason = 'x'");
  expect(await recording).toContain("no longer the recorder's\nleft");
  expect(asked.filter((a) => a === "status 409")).toHaveLength(1);
  expect(asked).not.toContain("upload 200");
  expect(await row()).toMatchObject({ status: "failed", reason: "x" });
});
