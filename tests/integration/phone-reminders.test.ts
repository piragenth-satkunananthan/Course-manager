// Seam: the scheduler with an injected clock, a fake Firebase and a fake Resend, for phone reminders (#192).
import { generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as assignmentStatus from "@/app/api/v1/assignments/[id]/status/route";
import * as assignment from "@/app/api/v1/assignments/[id]/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as courses from "@/app/api/v1/courses/route";
import * as exams from "@/app/api/v1/exams/route";
import * as phoneRoute from "@/app/api/v1/phone/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as settings from "@/app/api/v1/settings/route";
import { decrypt } from "@/server/crypto";
import { pool } from "@/server/db/client";
import type { PhoneMessage } from "@/shared/schemas/phone";
import { runFinalReminders } from "../../src/worker/scheduler/jobs";
import { runPhoneReminders } from "../../src/worker/scheduler/phone";
import { tick } from "../../src/worker/scheduler/tick";
import { PASSWORD, resetData, seedStudent } from "./api";
import { AppClient } from "./app-client";

type Request = { url: string; headers: Record<string, unknown>; body: string; raw: string };
const EMAIL = "student@example.com";
const KEY = Buffer.alloc(32, 1);
const NEW_KEY = Buffer.alloc(32, 2);
const ACCOUNT = Buffer.from(
  JSON.stringify({ project_id: "made-up", client_email: "sender@example.com", private_key_id: "key-1", private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) }),
).toString("base64");
const UNREGISTERED = { status: 404, body: { error: { message: "Google's words", details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }] } } };
const DOWN = { status: 503, body: { error: { message: "Google's words", status: "UNAVAILABLE" } } };

let server: Server;
let toGoogle: Request[]; // sign-ins too
let emails: { subject: string }[];
let firebaseSays: { status: number; body: object } | null;
let resendSays: { status: number; waitMs: number };
let onSend: () => void;
let app: AppClient;
let studentId: string;
let courseId: string;

// Fri 15 Jan 2027 in Colombo (UTC+05:30), as in scheduler.test.ts
const at = (localTime: string, date = "2027-01-15") => new Date(`${date}T${localTime}:00+05:30`);
const ok = <T extends { status: number }>(reply: T) => (expect(reply.status).toBeLessThan(300), reply);
const call = async (...args: Parameters<AppClient["call"]>) => ok(await app.call(...args)).json;
const givePhone = (address = "address-1", key = KEY) => call(phoneRoute.PUT, "PUT", "/api/v1/phone", { body: { address, key: key.toString("base64") } });
const newAssignment = (body: object) => call(assignments.POST, "POST", "/api/v1/assignments", { body: { courseId, title: "Lab 4 report", dueDate: "2027-01-15", dueTime: "16:30", ...body } });
const newExam = (body: object) => call(exams.POST, "POST", "/api/v1/exams", { body: { courseId, title: "CA test", date: "2027-01-15", ...body } });
const notify = (body: object) => call(settings.PATCH, "PATCH", "/api/v1/settings", { body: { notify: body } });
const submit = (id: string) => call(assignmentStatus.PUT, "PUT", `/api/v1/assignments/${id}/status`, { id, body: { status: "submitted" } });

const sends = () => toGoogle.filter((r) => r.url.endsWith("/v1/projects/made-up/messages:send")).map((r) => JSON.parse(r.body).message as { fid: string; data: { m: string }; android: { priority: string; ttl: string } });
/** What the phone reads. */
const read = (key = KEY) => sends().map((s) => JSON.parse(decrypt(Buffer.from(s.data.m, "base64"), key)) as PhoneMessage);
const rows = async () => (await pool.query("select id, phone_id, kind, entity_id, status, error, attempts from phone_message order by created_at")).rows;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const reply = (status: number, json: object) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      if (req.url === "/emails") {
        await new Promise((r) => setTimeout(r, resendSays.waitMs));
        if (resendSays.status !== 200) return reply(resendSays.status, { message: "down" });
        emails.push(JSON.parse(body));
        return reply(200, { id: `msg-${emails.length}` });
      }
      toGoogle.push({ url: req.url!, headers: req.headers, body, raw: `${req.url} ${JSON.stringify(req.rawHeaders)} ${body}` });
      if (req.url === "/token") return reply(200, { access_token: "access-token", expires_in: 3600 });
      onSend();
      return firebaseSays ? reply(firebaseSays.status, firebaseSays.body) : reply(200, { name: "projects/made-up/messages/1" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  Object.assign(process.env, { EMAIL_API_BASE_URL: base, RESEND_API_KEY: "re_test", FCM_BASE_URL: base, GOOGLE_OAUTH_BASE_URL: base });
});
afterAll(() => new Promise((r) => server.close(r)));

beforeEach(async () => {
  process.env.FIREBASE_SERVICE_ACCOUNT = ACCOUNT;
  [toGoogle, emails, firebaseSays, resendSays, onSend] = [[], [], null, { status: 200, waitMs: 0 }, () => {}];
  await resetData();
  await pool.query("truncate health_signal");
  studentId = (await seedStudent(EMAIL)).id;
  app = new AppClient();
  ok(await app.signIn(EMAIL, PASSWORD));
  const semesterId = (await call(semesters.POST, "POST", "/api/v1/semesters", { body: { name: "S", startDate: "2026-12-01", endDate: "2027-03-31" } })).id;
  courseId = (await call(courses.POST, "POST", "/api/v1/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).id;
  await givePhone();
});
afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  await pool.query("truncate health_signal"); // hangs off no Student, so resetData leaves it
});

describe("what the phone gets", () => {
  it("sends the Final Reminder to the phone, readable only with its key", async () => {
    const item = await newAssignment({});
    await runPhoneReminders(at("12:00")); // 4 h 30 before: not yet
    expect(toGoogle).toEqual([]);
    await runPhoneReminders(at("12:31"));
    expect(sends()).toMatchObject([{ fid: "address-1" }]);
    const { rows: [{ created_at }] } = await pool.query("select created_at from phone_message");
    expect(read()).toEqual([
      { kind: "final", type: "assignment", id: item.id, title: "Lab 4 report", courseCode: "CS2010", dueAt: "2027-01-15T11:00:00.000Z", date: "2027-01-15", time: "16:30", place: null, timeFormat: "24h", sentAt: created_at.toISOString() },
    ]);
    expect(() => read(NEW_KEY)).toThrow();
    expect(await rows()).toMatchObject([{ kind: "final_reminder", entity_id: item.id, status: "sent", error: null, attempts: 1 }]);
  });

  it("sends an Exam's time and place, in the Student's own time format", async () => {
    await call(settings.PATCH, "PATCH", "/api/v1/settings", { body: { defaults: { timeFormat: "12h" } } });
    await newExam({ startTime: "14:00", location: "Hall 2" });
    await runPhoneReminders(at("12:31"));
    expect(read()).toMatchObject([{ type: "exam", date: "2027-01-15", time: "14:00", place: "Hall 2", timeFormat: "12h" }]);
  });

  it("a Deadline the AI added is reminded with its title", async () => {
    await pool.query("insert into assignment (student_id, course_id, title, due_date, due_time, source) values ($1, $2, 'Added by a message', '2027-01-15', '16:30', 'ai')", [studentId, courseId]);
    await runPhoneReminders(at("12:31"));
    expect(read()).toMatchObject([{ title: "Added by a message", courseCode: "CS2010" }]);
  });

  it("Google gets nothing readable", async () => {
    const item = await newAssignment({ title: "Secret title" });
    const exam = await newExam({ title: "Secret exam", startTime: "15:00", location: "Secret hall" });
    await runPhoneReminders(at("12:31"));
    expect(sends()).toHaveLength(2);
    const { rows: [phone] } = await pool.query("select id from phone");
    const messageIds = (await rows()).map((r) => r.id);
    for (const { raw, body } of toGoogle) {
      for (const hidden of ["Secret", "CS2010", "Hall", "assignment", "exam\"", "16:30", "2027", item.id, exam.id, courseId, studentId, phone.id, ...messageIds, EMAIL, KEY.toString("base64")]) expect(raw).not.toContain(hidden);
      if (!body.startsWith("{")) continue; // the sign-in
      const { message, ...rest } = JSON.parse(body);
      expect(rest).toEqual({});
      expect(message).toEqual({ fid: "address-1", data: { m: expect.any(String) }, android: { priority: "HIGH", ttl: expect.any(String) } });
    }
  });

  it("nothing but ids is logged", async () => {
    const lines: string[] = [];
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((line) => void lines.push(String(line)));
    await newAssignment({ title: "Secret title" });
    firebaseSays = DOWN;
    await runPhoneReminders(at("12:31"));
    firebaseSays = UNREGISTERED;
    await runPhoneReminders(at("12:32"));
    const [{ id, phone_id }] = await rows();
    expect(lines.map((l) => JSON.parse(l))).toEqual(
      ["failed: HTTP 503 UNAVAILABLE", "gone: HTTP 404 UNREGISTERED"].map((error) => ({ ts: expect.any(String), level: "warn", msg: "phone reminder failed", phoneId: phone_id, phoneMessageId: id, error })),
    );
  });
});

describe("which reminders, and how often", () => {
  it("sends each reminder once per phone, also when two ticks run together", async () => {
    const second = new AppClient();
    ok(await second.signIn(EMAIL, PASSWORD));
    ok(await second.call(phoneRoute.PUT, "PUT", "/api/v1/phone", { body: { address: "address-2", key: KEY.toString("base64") } }));
    await newAssignment({});
    await Promise.all([runPhoneReminders(at("12:31")), runPhoneReminders(at("12:31")), runPhoneReminders(at("12:31"))]);
    await runPhoneReminders(at("12:32"));
    expect(sends().map((s) => s.fid).sort()).toEqual(["address-1", "address-2"]);
    await givePhone(); // the app gives its address at every opening
    await runPhoneReminders(at("12:33"));
    expect(sends()).toHaveLength(2);
  });

  it("sends a new one when the Deadline moves", async () => {
    const item = await newAssignment({});
    await runPhoneReminders(at("13:00"));
    await call(assignment.PATCH, "PATCH", `/api/v1/assignments/${item.id}`, { id: item.id, body: { expectedVersion: 1, dueTime: "18:00" } });
    await runPhoneReminders(at("14:01"));
    const [first, moved] = read();
    expect([first!.time, moved!.time]).toEqual(["16:30", "18:00"]);
    expect(moved!.sentAt > first!.sentAt).toBe(true);
  });

  it("follows the emails' rules: lead time, second reminder, quiet hours, nothing once Submitted, untimed work at 23:59, no untimed Exam", async () => {
    await notify({ reminderHours: 2, secondReminderHours: 24, quietStart: "22:00", quietEnd: "06:00" });
    const done = await newAssignment({ title: "Done" });
    await submit(done.id);
    const timed = await newAssignment({ title: "Timed" });
    const untimed = await newAssignment({ title: "Untimed", dueTime: null });
    const viva = await newExam({ title: "Viva" }); // no time: never reminded
    const early = await newExam({ title: "Early", date: "2027-01-16", startTime: "07:00" }); // 2 h before is in quiet hours
    const expected: [string, string[]][] = [
      ["14:29", [`second ${timed.id}`, `second ${untimed.id}`, `second ${early.id}`]],
      ["14:30", [`final ${timed.id}`]],
      ["21:58", []],
      ["22:01", [`final ${untimed.id}`, `final ${early.id}`]],
    ];
    const all: string[] = [];
    for (const [time, more] of expected) {
      await runFinalReminders(at(time));
      await runPhoneReminders(at(time));
      all.push(...more);
      const onPhone = read().map((m) => `${m.kind} ${m.id}`).sort();
      expect(onPhone, time).toEqual([...all].sort());
      const byEmail = (await pool.query("select kind, entity_id from email_log where status = 'sent'")).rows.map((r) => `${r.kind === "final_reminder" ? "final" : "second"} ${r.entity_id}`).sort();
      expect(byEmail, time).toEqual(onPhone);
    }
    expect(all.join()).not.toContain(viva.id);
  });
});

describe("in time, or not at all", () => {
  const ttls = () => sends().map((s) => Number(/^(\d+)s$/.exec(s.android.ttl)![1]));
  /** A few seconds of the test's own. */
  const about = (seconds: number) => expect.toSatisfy((n: number) => n <= seconds && n > seconds - 10, `${seconds} s or a little less`);

  it("is high priority and expires at the due time, worked out again at each try", async () => {
    await newAssignment({});
    firebaseSays = DOWN;
    await runPhoneReminders(at("12:31"));
    firebaseSays = null;
    await runPhoneReminders(at("13:31"));
    expect(sends().map((s) => s.android.priority)).toEqual(["HIGH", "HIGH"]);
    expect(ttls()).toEqual([about(239 * 60), about(179 * 60)]);
  });

  it("counts the time that slow emails took before it", async () => {
    await newAssignment({ title: "Nearly due" }); // 3 s after the tick, and its email takes 2
    await newAssignment({ title: "Later", dueTime: "17:00" });
    resendSays = { status: 200, waitMs: 2000 };
    await tick(new Date(+at("16:30") - 3000));
    expect(emails).toHaveLength(2);
    expect(read().map((m) => m.title)).toEqual(["Later"]); // 4 s of emails: the first one is past its due time
    expect(ttls()[0]).toBeLessThanOrEqual(30 * 60 - 1);
  });

  it("a slow Firebase holds up the other jobs for half a minute, and the next tick goes on", async () => {
    for (const title of ["One", "Two", "Three", "Four"]) await newAssignment({ title });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      onSend = () => vi.setSystemTime(Date.now() + 11_000);
      await runPhoneReminders(at("12:31"));
      expect(sends()).toHaveLength(3);
      await runPhoneReminders(at("12:32"));
      expect(read().map((m) => m.title).sort()).toEqual(["Four", "One", "Three", "Two"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tries again until the due time, then stops, and says the same in each try", async () => {
    await newAssignment({});
    firebaseSays = DOWN;
    await runPhoneReminders(at("12:31"));
    await runPhoneReminders(at("12:32"));
    expect(await rows()).toMatchObject([{ status: "failed", error: "failed: HTTP 503 UNAVAILABLE", attempts: 2 }]);
    expect(read()[1]).toEqual(read()[0]); // sentAt too
    firebaseSays = null;
    await runPhoneReminders(at("16:30"));
    expect(sends()).toHaveLength(2);
    await runPhoneReminders(at("16:29"));
    expect(await rows()).toMatchObject([{ status: "sent", error: null, attempts: 3 }]);
  });

  it("takes up a reminder that was left half-sent, after 2 minutes", async () => {
    await newAssignment({});
    await runPhoneReminders(at("12:31"));
    await pool.query("update phone_message set status = 'sending', attempted_at = now() - interval '1 minute'");
    await runPhoneReminders(at("12:32"));
    expect(sends()).toHaveLength(1);
    await pool.query("update phone_message set attempted_at = now() - interval '3 minutes'");
    await runPhoneReminders(at("12:34"));
    expect(sends()).toHaveLength(2);
  });
});

describe("email and phone don't depend on each other", () => {
  it("with Resend down the phone still gets it, and the email goes on the next tick", async () => {
    await newAssignment({});
    resendSays = { status: 500, waitMs: 0 };
    await tick(at("12:31"));
    expect([emails.length, sends().length]).toEqual([0, 1]);
    resendSays = { status: 200, waitMs: 0 };
    await tick(at("12:32"));
    expect([emails.length, sends().length]).toEqual([1, 1]);
  });

  it("with Firebase down the email still goes, and the phone gets it on the next tick", async () => {
    await newAssignment({});
    firebaseSays = DOWN;
    await tick(at("12:31"));
    expect(emails).toMatchObject([{ subject: "Due in 4 hours: Lab 4 report (CS2010)" }]);
    expect((await pool.query("select last_ok_at, last_error_at from health_signal where component = 'scheduler'")).rows).toEqual([{ last_ok_at: at("12:31"), last_error_at: null }]);
    firebaseSays = null;
    await tick(at("12:32"));
    expect(emails).toHaveLength(1);
    expect(await rows()).toMatchObject([{ status: "sent", attempts: 2 }]);
  });

  it("without the Firebase key nothing is sent, asked or logged as failed", async () => {
    await newAssignment({});
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    const [fetched, warned, failed] = [vi.spyOn(globalThis, "fetch"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    await runPhoneReminders(at("12:31"));
    for (const spy of [fetched, warned, failed]) expect(spy).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
  });
});

describe("which phone", () => {
  it("an address Google dropped gets nothing more until the app gives it again", async () => {
    await newAssignment({});
    await newAssignment({ title: "Another" });
    firebaseSays = UNREGISTERED;
    await runPhoneReminders(at("12:31"));
    firebaseSays = null;
    await runPhoneReminders(at("12:32"));
    expect(sends()).toHaveLength(1);
    expect(await givePhone()).toEqual({ registerAgain: true });
    await runPhoneReminders(at("12:33"));
    expect(sends()).toHaveLength(3);
  });

  it("a phone whose session ended or expired gets nothing", async () => {
    await newAssignment({});
    await pool.query("update session set expires_at = $1", [at("12:30")]);
    await runPhoneReminders(at("12:31"));
    await pool.query("delete from session");
    await runPhoneReminders(at("12:32"));
    expect(toGoogle).toEqual([]);
    expect((await pool.query("select session_id from phone")).rows).toEqual([{ session_id: null }]);
  });

  it("after a password change and a new sign-in, the next reminder arrives, with the new key, and an earlier one isn't repeated", async () => {
    await newAssignment({});
    await runPhoneReminders(at("12:31"));
    const website = new AppClient();
    ok(await website.signIn(EMAIL, PASSWORD));
    ok(await website.post("/change-password", { currentPassword: PASSWORD, newPassword: "a brand new password" }));
    await newAssignmentFrom(website, { title: "Next", dueTime: "17:00" });
    await runPhoneReminders(at("13:01"));
    expect(sends()).toHaveLength(1);

    app = new AppClient();
    ok(await app.signIn(EMAIL, "a brand new password"));
    await givePhone("address-1", NEW_KEY);
    await runPhoneReminders(at("13:02"));
    expect(sends()).toHaveLength(2);
    expect(JSON.parse(decrypt(Buffer.from(sends()[1]!.data.m, "base64"), NEW_KEY)).title).toBe("Next");
  });

  it("one phone's trouble doesn't stop the next one's reminder, or the scheduler", async () => {
    const second = new AppClient();
    ok(await second.signIn(EMAIL, PASSWORD));
    ok(await second.call(phoneRoute.PUT, "PUT", "/api/v1/phone", { body: { address: "address-2", key: KEY.toString("base64") } }));
    await newAssignment({});
    await pool.query("update phone set key_enc = 'broken' where address = 'address-1'");
    await tick(at("12:31"));
    expect(sends().map((s) => s.fid)).toEqual(["address-2"]);
    expect((await pool.query("select last_error_at from health_signal where component = 'scheduler'")).rows).toEqual([{ last_error_at: null }]);
  });
});

async function newAssignmentFrom(client: AppClient, body: object) {
  ok(await client.call(assignments.POST, "POST", "/api/v1/assignments", { body: { courseId, dueDate: "2027-01-15", ...body } }));
}
