// Seam: the Android app's sign-in (#191, ADR-0009) against the real route handlers and Postgres. The app isn't a browser:
// it sends the cookies it was given and our Origin itself. If a Better Auth upgrade breaks that, this fails.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as authRoute from "@/app/api/auth/[...all]/route";
import * as status from "@/app/api/v1/assignments/[id]/status/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as courses from "@/app/api/v1/courses/route";
import * as dashboard from "@/app/api/v1/dashboard/route";
import * as phoneRoute from "@/app/api/v1/phone/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { auth } from "@/server/auth";
import { pool } from "@/server/db/client";
import { client, PASSWORD, resetData, seedStudent } from "./api";
import { AppClient } from "./app-client";

const EMAIL = "student@example.com";
const DAY = 24 * 3_600_000;
const START = new Date("2026-11-19T10:30:00+05:30");

let app: AppClient;
let assignmentId: string;

const home = (c = app) => c.call(dashboard.GET, "GET", "/api/v1/dashboard");
const setStatus = (value: string, origin?: string | null) => app.call(status.PUT, "PUT", `/api/v1/assignments/${assignmentId}/status`, { id: assignmentId, body: { status: value }, origin });
const at = (ms: number) => vi.setSystemTime(new Date(+START + ms));
const row = async () => (await pool.query("select status, submitted_at, version from assignment where id = $1", [assignmentId])).rows[0];
const expiries = async () => (await pool.query("select expires_at from session order by created_at")).rows.map((r) => (+r.expires_at - +START) / DAY);

// Better Auth leaves its own Origin check out when NODE_ENV is "test". Put back, so signing out is refused as on the server.
beforeAll(async () => {
  (await auth.$context).skipOriginCheck = false;
});
beforeEach(async () => {
  await resetData();
  const website = client((await seedStudent(EMAIL)).cookie);
  const semesterId = (await website(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-09-07", endDate: "2027-01-29" } })).json.id;
  const courseId = (await website(courses.POST, "POST", "/courses", { body: { semesterId, code: "EX2010", name: "Example", colour: "blue" } })).json.id;
  assignmentId = (await website(assignments.POST, "POST", "/assignments", { body: { courseId, title: "Lab sheet", dueDate: "2026-11-20", dueTime: "16:30" } })).json.id;
  await pool.query("delete from session"); // only the app's own from here on
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  app = new AppClient();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("signing in from the app", () => {
  it("gets a session of its own, reads the dashboard and ticks an Assignment Submitted", async () => {
    const res = await app.signIn(EMAIL, PASSWORD);
    expect(res.status).toBe(200);
    expect(app.cookies.size).toBe(1);
    expect(res.headers.get("set-auth-token")).toBeNull(); // no bearer plugin (ADR-0009)

    expect(await home()).toMatchObject({ status: 200, json: { upcoming: [{ type: "assignment", item: { id: assignmentId, status: "todo" } }] } });
    expect(await setStatus("submitted")).toMatchObject({ status: 200, json: { id: assignmentId, status: "submitted", submittedAt: START.toISOString() } });
    expect((await home()).json.upcoming).toEqual([]);
    // Unticking gives back the status it had.
    expect(await setStatus("unsubmitted")).toMatchObject({ status: 200, json: { status: "todo", submittedAt: null } });
  });

  it("a wrong password is 401 with Better Auth's own body, and no cookie", async () => {
    expect(await app.signIn(EMAIL, "wrong password!!")).toMatchObject({ status: 401, json: { code: "INVALID_EMAIL_OR_PASSWORD" } });
    expect(app.cookies.size).toBe(0);
    expect(await home()).toMatchObject({ status: 401, json: { error: { code: "UNAUTHENTICATED" } } });
  });

  it("the token in the reply's body is not a way in: only the cookie is", async () => {
    const { json } = await app.signIn(EMAIL, PASSWORD);
    const [name] = app.cookies.keys();
    app.cookies.set(name!, json.token);
    expect((await home()).status).toBe(401);
  });
});

describe("a write's Origin", () => {
  it.each([["another site's", "https://evil.example"], ["our address with another port", "http://localhost:3999"], ["a missing", null]])("%s Origin is 403 and changes nothing", async (_, origin) => {
    await app.signIn(EMAIL, PASSWORD);
    const before = await row();
    expect(await setStatus("submitted", origin)).toMatchObject({ status: 403, json: { error: { code: "FORBIDDEN_ORIGIN" } } });
    expect(await row()).toEqual(before);
    expect((await pool.query("select 1 from entity_version where op = 'status'")).rows).toEqual([]);
    // Signing out is a write too: refused, and the session goes on.
    expect(await app.post("/sign-out", {}, { origin })).toMatchObject({ status: 403, json: { code: origin ? "INVALID_ORIGIN" : "MISSING_OR_NULL_ORIGIN" } });
    expect((await home()).status).toBe(200);
  });
});

describe("an ended session is 401, for reading and for writing", () => {
  /** What the app does then is erase the session; the server refuses the old one however often it is sent. */
  async function expectEnded(old: Map<string, string>) {
    for (const [name, value] of old) app.cookies.set(name, value);
    expect(await home()).toMatchObject({ status: 401, json: { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } } });
    expect((await setStatus("submitted")).status).toBe(401);
    expect(await row()).toMatchObject({ status: "todo", submitted_at: null });
  }

  it("signed out in the app: only the app's session ends", async () => {
    const website = new AppClient();
    await website.signIn(EMAIL, PASSWORD);
    await app.signIn(EMAIL, PASSWORD);
    const old = new Map(app.cookies);
    expect(await app.post("/sign-out", {})).toMatchObject({ status: 200, json: { success: true } });
    expect(app.cookies.size).toBe(0); // the reply takes the cookie back
    await expectEnded(old);
    expect((await home(website)).status).toBe(200);
  });

  it("signing out removes the phone, and a password change keeps it", async () => {
    const give = (c: AppClient, address: string) => c.call(phoneRoute.PUT, "PUT", "/api/v1/phone", { body: { address, key: Buffer.alloc(32, 1).toString("base64") } });
    const phones = async () => (await pool.query("select address, session_id is null as signed_out from phone")).rows;
    const other = new AppClient();
    for (const [c, address] of [[app, "address-1"], [other, "address-2"]] as const) {
      await c.signIn(EMAIL, PASSWORD);
      expect((await give(c, address)).status).toBe(204);
    }
    expect((await app.post("/sign-out", {})).status).toBe(200);
    expect(await phones()).toEqual([{ address: "address-2", signed_out: false }]);
    await app.signIn(EMAIL, PASSWORD);
    expect((await app.post("/change-password", { currentPassword: PASSWORD, newPassword: "a brand new password" })).status).toBe(200);
    expect(await phones()).toEqual([{ address: "address-2", signed_out: true }]);
  });

  it("the password was changed on the website", async () => {
    await app.signIn(EMAIL, PASSWORD);
    const old = new Map(app.cookies);
    const website = new AppClient();
    await website.signIn(EMAIL, PASSWORD);
    expect((await website.post("/change-password", { currentPassword: PASSWORD, newPassword: "a brand new password" })).status).toBe(200);
    await expectEnded(old);
    expect((await home(website)).status).toBe(200);
  });

  it("expired: 30 days without using the app", async () => {
    await app.signIn(EMAIL, PASSWORD);
    const old = new Map(app.cookies);
    at(30 * DAY - 60_000);
    // Not read here with the app: that would extend it.
    expect(await expiries()).toEqual([30]);
    at(30 * DAY + 60_000);
    await expectEnded(old);
  });
});

describe("a session in use goes on", () => {
  it("each use moves its end to 30 days later, at most once a day; the cookie stays the same", async () => {
    await app.signIn(EMAIL, PASSWORD);
    const first = new Map(app.cookies);
    at(DAY / 2);
    expect((await home()).status).toBe(200);
    expect(await expiries()).toEqual([30]);

    at(20 * DAY);
    expect((await home()).status).toBe(200);
    expect(await expiries()).toEqual([50]);
    // Past the 30 days the first cookie was given for: the app ignores that date, and the server does too.
    at(45 * DAY);
    expect((await home()).status).toBe(200);
    expect(app.cookies).toEqual(first);
  });

  it("a renewed cookie the server sends has the same name and value, so keeping it or not makes no difference", async () => {
    await app.signIn(EMAIL, PASSWORD);
    const first = new Map(app.cookies);
    at(2 * DAY);
    const res = await app.call(authRoute.GET, "GET", "/api/auth/get-session");
    expect(res.headers.getSetCookie()).toHaveLength(1);
    expect(res.headers.getSetCookie()[0]).toMatch(/Max-Age=2592000/);
    expect(app.cookies).toEqual(first);
  });
});

describe("too many sign-in tries", () => {
  it("the 6th in a minute is 429, right password or not, and says how many seconds to wait; signed-in phones go on", async () => {
    const other = new AppClient();
    await other.signIn(EMAIL, PASSWORD);
    for (let i = 0; i < 5; i++) expect((await app.signIn(EMAIL, "wrong password!!")).status).toBe(401);
    at(20_000);
    const res = await app.signIn(EMAIL, PASSWORD);
    expect(res.status).toBe(429);
    expect(res.json).toEqual({ message: "Too many requests. Please try again later." }); // no code, no error object
    expect(res.headers.get("x-retry-after")).toBe("40");
    expect(app.cookies.size).toBe(0);
    expect((await home(other)).status).toBe(200);

    at(60_000);
    expect((await app.signIn(EMAIL, PASSWORD)).status).toBe(200);
  });
});
