// Seam: connecting Google Drive (#126) through the real route handlers and Postgres, with a fake Google: the PKCE and
// state checks, the encrypted token, Disconnect, the record switch, uploads into Course folders, the scheduler's check
// (disconnected once, alerted once), export and account deletion.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as accountDelete from "@/app/api/v1/account/delete/route";
import * as course from "@/app/api/v1/courses/[id]/route";
import * as courses from "@/app/api/v1/courses/route";
import * as callback from "@/app/api/v1/google-drive/callback/route";
import * as connect from "@/app/api/v1/google-drive/connect/route";
import * as drive from "@/app/api/v1/google-drive/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { decrypt, loadKey } from "@/server/crypto";
import { exportData } from "@/server/data/export";
import { uploadToCourse } from "@/server/data/google-drive";
import { pool } from "@/server/db/client";
import { runDriveCheck } from "../../src/worker/scheduler/jobs";
import { startFakeGoogle } from "../fake-google";
import { client, PASSWORD, resetData, seedStudent } from "./api";

let g: Awaited<ReturnType<typeof startFakeGoogle>>;
let a: ReturnType<typeof client>;
let me: { id: string; cookie: string };
let courseId: string;

beforeAll(async () => {
  g = await startFakeGoogle();
  Object.assign(process.env, { GOOGLE_OAUTH_BASE_URL: g.url, GOOGLE_API_BASE_URL: g.url, GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret" });
});
afterAll(() => g.close());

beforeEach(async () => {
  await resetData();
  me = await seedStudent("a@example.com");
  a = client(me.cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
});

/** Connect, as the browser would: follow the redirect to Google, "consent", and come back with the state cookie. */
async function connectDrive(opts: { email?: string; scope?: string; state?: string; error?: string } = {}) {
  const start = await a(connect.GET, "GET", "/google-drive/connect");
  const google = new URL(start.headers.get("location")!);
  const stateCookie = start.headers.get("set-cookie")!.split(";")[0]!;
  const code = g.issueCode(google.searchParams.get("code_challenge")!, opts);
  const query: Record<string, string> = { state: opts.state ?? google.searchParams.get("state")!, ...(opts.error ? { error: opts.error } : { code }) };
  const back = await a(callback.GET, "GET", "/google-drive/callback", { query, cookie: `${me.cookie}; ${stateCookie}` });
  return { start, google, back, result: new URL(back.headers.get("location") ?? "http://x").searchParams.get("drive") };
}
const row = async () => (await pool.query("select * from google_drive_link where student_id = $1", [me.id])).rows[0];

describe("connecting", () => {
  it("asks Google for drive.file offline with PKCE, and stores the token encrypted with the account email", async () => {
    const { start, google, result } = await connectDrive();
    expect(start.status).toBe(302);
    expect(start.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax/);
    expect(Object.fromEntries(google.searchParams)).toMatchObject({ client_id: "client-id", access_type: "offline", code_challenge_method: "S256", redirect_uri: "http://localhost:3100/api/v1/google-drive/callback" });
    expect(google.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/drive.file");
    expect(result).toBe("connected");
    const r = await row();
    expect(r.email).toBe("student@gmail.com");
    expect(r.refresh_token_enc.toString()).not.toContain("rt-");
    expect(decrypt(r.refresh_token_enc, loadKey())).toMatch(/^rt-/);
    expect((await a(drive.GET, "GET", "/google-drive")).json).toEqual({ available: true, email: "student@gmail.com", connectedAt: expect.any(String), disconnectedAt: null, almostFull: false });
  });

  it("stores nothing when the state doesn't match, the cookie is missing, access is denied or Drive wasn't allowed", async () => {
    expect((await connectDrive({ state: "forged" })).result).toBe("failed");
    const start = await a(connect.GET, "GET", "/google-drive/connect");
    const google = new URL(start.headers.get("location")!);
    const noCookie = await a(callback.GET, "GET", "/google-drive/callback", { query: { state: google.searchParams.get("state")!, code: g.issueCode(google.searchParams.get("code_challenge")!) } });
    expect(noCookie.headers.get("location")).toContain("drive=failed");
    expect((await connectDrive({ error: "access_denied" })).result).toBe("denied");
    expect((await connectDrive({ scope: "openid email" })).result).toBe("no-drive");
    expect(await row()).toBeUndefined();
  });

  it("disconnects: revokes the token at Google and deletes the connection", async () => {
    await connectDrive();
    const token = decrypt((await row()).refresh_token_enc, loadKey());
    expect((await a(drive.DELETE, "DELETE", "/google-drive")).status).toBe(204);
    expect(g.revoked.has(token)).toBe(true);
    expect(await row()).toBeUndefined();
    expect((await a(drive.GET, "GET", "/google-drive")).json.email).toBeNull();
  });
});

describe("recording switch and uploads", () => {
  it("turns recording on for a Course (off by default)", async () => {
    expect((await a(course.GET, "GET", `/courses/${courseId}`, { params: { id: courseId } })).json.recordOnline).toBe(false);
    const on = await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: true } });
    expect(on.json.recordOnline).toBe(true);
  });

  it("uploads into Course-manager/<code> <name>, making the folders once", async () => {
    await connectDrive();
    const path = join(await mkdtemp(join(tmpdir(), "drive-")), "rec.mp4");
    await writeFile(path, "a recording");
    const up = await uploadToCourse(me.id, courseId, path, "CS2010 2026-12-04 08-00 lecture.mp4");
    const second = await uploadToCourse(me.id, courseId, path, "CS2010 2026-12-05 08-00 lecture.mp4");
    const file = g.files.get(up.id)!;
    const folder = g.files.get(file.parents[0]!)!;
    expect(folder.name).toBe("CS2010 Data Structures");
    expect(g.files.get(folder.parents[0]!)!.name).toBe("Course-manager");
    expect(g.files.get(second.id)!.parents).toEqual(file.parents);
    expect([...g.files.values()].filter((f) => f.mimeType.endsWith("folder"))).toHaveLength(2);
    expect(file.data!.toString()).toBe("a recording");
  });
});

describe("a revoked connection", () => {
  it("is found by the scheduler's check: shown as disconnected, logged and alerted once, then not checked again", async () => {
    await connectDrive();
    const now = new Date();
    await runDriveCheck(now); // still fine
    expect((await row()).disconnected_at).toBeNull();
    g.revoked.add(decrypt((await row()).refresh_token_enc, loadKey())); // the Student removed access in their Google account
    await runDriveCheck(new Date(+now + 7 * 3_600_000));
    await runDriveCheck(new Date(+now + 14 * 3_600_000));
    expect((await a(drive.GET, "GET", "/google-drive")).json.disconnectedAt).toEqual(expect.any(String));
    const alerts = (await pool.query("select payload from activity_event where student_id = $1 and kind = 'alert'", [me.id])).rows;
    expect(alerts).toEqual([{ payload: { cause: "drive_disconnected" } }]);
    // connecting again clears it
    expect((await connectDrive()).result).toBe("connected");
    expect((await row()).disconnected_at).toBeNull();
  });
});

describe("export and account deletion", () => {
  it("exports the Drive account's email but never the token", async () => {
    await connectDrive();
    const data = await exportData(me.id);
    expect(data.googleDrive).toMatchObject({ email: "student@gmail.com" });
    expect(JSON.stringify(data)).not.toMatch(/rt-\d|refresh/);
  });

  it("revokes the connection when the account is deleted", async () => {
    await connectDrive();
    const token = decrypt((await row()).refresh_token_enc, loadKey());
    expect((await a(accountDelete.POST, "POST", "/account/delete", { body: { password: PASSWORD } })).status).toBe(204);
    expect(g.revoked.has(token)).toBe(true);
    expect(await row()).toBeUndefined();
  });
});
