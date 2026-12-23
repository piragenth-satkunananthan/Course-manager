// Seam: alerts on the phone (#193): the scheduler with a clock the test moves, a fake Firebase and a fake Resend.
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as upload from "@/app/api/recorder/[id]/upload/route";
import * as next from "@/app/api/recorder/next/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as course from "@/app/api/v1/courses/[id]/route";
import * as onlineClasses from "@/app/api/v1/online-classes/route";
import * as settings from "@/app/api/v1/settings/route";
import { encrypt, loadKey } from "@/server/crypto";
import { raiseAlert, type AlertCause } from "@/server/data/alerts";
import { pool } from "@/server/db/client";
import { runFinalReminders } from "../../src/worker/scheduler/jobs";
import { runPhoneReminders } from "../../src/worker/scheduler/phone";
import { tick } from "../../src/worker/scheduler/tick";
import { PASSWORD } from "./api";
import type { AppClient } from "./app-client";
import { at, DOWN, EMAIL, endStudent, fake, givePhone, ok, read, removePhone, signedIn, startServices, startStudent, stopServices } from "./phone-services";

let studentId: string;
let app: AppClient;
let courseId: string;

beforeAll(startServices);
afterAll(stopServices);
beforeEach(async () => {
  ({ studentId, app, courseId } = await startStudent());
});
afterEach(endStudent);

const run = async (t: Date, job: (now: Date) => Promise<unknown> = runPhoneReminders) => {
  vi.setSystemTime(t);
  await job(t);
};
const raise = (cause: AlertCause, t: Date, since?: Date) => run(t, () => raiseAlert(studentId, cause, {}, t, since));
const set = async (body: object) => ok(await app.call(settings.PATCH, "PATCH", "/api/v1/settings", { body }));
const quiet = () => set({ notify: { quietStart: "22:00", quietEnd: "06:00" } });
const onPhone = () => read().map((m) => m.kind === "alert" && m.cause);
const rows = async () => (await pool.query("select kind, status, error, attempts from phone_message order by created_at")).rows;
const MINUTE = 60_000;

it("Google Drive disconnected, raised by the web app, reaches the phone once", async () => {
  await pool.query("delete from recorder_token");
  await pool.query("insert into recorder_token (token_hash) values ($1)", [createHash("sha256").update("made-up-token").digest("hex")]);
  await pool.query("insert into google_drive_link (student_id, refresh_token_enc, email) values ($1, $2, 'student@gmail.com')", [studentId, encrypt("made-up", loadKey())]);
  ok(await app.call(course.PATCH, "PATCH", `/api/v1/courses/${courseId}`, { id: courseId, body: { recordOnline: true } }));
  const lecture = ok(await app.call(classSessions.POST, "POST", `/api/v1/courses/${courseId}/class-sessions`, { id: courseId, body: { kind: "lecture", weekday: 5, startTime: "10:00", endTime: "12:00" } })).json;
  ok(await app.call(onlineClasses.PUT, "PUT", "/api/v1/online-classes", { body: { courseId, classSessionId: lecture.id, date: "2027-01-15", startTime: "10:00", endTime: "12:00", every: true, link: "https://us06web.zoom.us/j/12345678901" } }));
  const recorder = (handler: typeof upload.POST, method: string, id: string, body?: object) =>
    handler(new Request(`http://localhost:3100/api/recorder/${id}`, { method, headers: { authorization: "Bearer made-up-token" }, body: body && JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  vi.setSystemTime(at("09:55"));
  const { id } = await (await recorder(next.GET as typeof upload.POST, "GET", "")).json();

  vi.setSystemTime(at("12:30"));
  fake.driveRevoked = true;
  expect((await recorder(upload.POST, "POST", id, { name: "class.mp4", sizeBytes: 11, mimeType: "video/mp4" })).status).toBe(409);
  for (const t of ["12:31", "12:32"]) await run(at(t));
  expect(read()).toEqual([
    {
      kind: "alert",
      cause: "drive_disconnected",
      title: "Google Drive disconnected",
      text: expect.stringContaining("connect Google Drive again"),
      page: "/settings#online-classes",
      raisedAt: at("12:30").toISOString(),
    },
  ]);
  expect(fake.emails.map((e) => e.subject)).toEqual(["Course-manager needs you: Google Drive disconnected"]);
});

it("each phone gets an alert once, also when two ticks run together", async () => {
  await givePhone(await signedIn(), "address-2");
  await raise("ai_auth", at("12:00"));
  vi.setSystemTime(at("12:01"));
  await Promise.all([1, 2, 3].map(() => runPhoneReminders(at("12:01"))));
  await givePhone(app); // the app gives its address at every opening
  await run(at("12:02"));
  expect(fake.sends.map((s) => s.fid).sort()).toEqual(["address-1", "address-2"]);
});

it("a Firebase that is down gets it on a later tick, until the alert is a day old", async () => {
  await raise("ai_auth", at("12:00"));
  fake.firebaseSays = () => DOWN;
  await run(at("12:01"));
  await run(at("23:59"));
  expect(await rows()).toEqual([{ kind: "alert", status: "failed", error: "failed: HTTP 503 UNAVAILABLE", attempts: 2 }]);
  expect(read()[1]).toEqual(read()[0]); // raisedAt too
  expect(fake.sends.map((s) => s.android)).toEqual([{ priority: "HIGH", ttl: `${24 * 3600 - 60}s` }, { priority: "HIGH", ttl: `${12 * 3600 + 60}s` }]);
  await run(at("12:00", "2027-01-16"));
  expect(fake.sends).toHaveLength(2);
  fake.firebaseSays = () => null;
  await run(at("11:59", "2027-01-16"));
  await run(at("11:59", "2027-01-16"));
  expect(fake.sends).toHaveLength(3);
});

it("an alert the Student turned off isn't sent, nor after turning it on again", async () => {
  await set({ alertsOff: ["ai"] });
  await raise("ai_auth", at("12:00"));
  await raise("whatsapp_logged_out", at("12:00"));
  await run(at("12:01"));
  await set({ alertsOff: [] });
  await run(at("12:02"));
  expect(onPhone()).toEqual(["whatsapp_logged_out"]);
  expect((await rows()).map((r) => r.status).sort()).toEqual(["sent", "skipped"]);
});

it("what waits for quiet hours waits here too, also in the moment before it is marked as waiting; an urgent one goes at once", async () => {
  await quiet();
  await raise("ai_outage", at("23:00"));
  await run(at("23:01"));
  await pool.query("update activity_event set payload = payload - 'emailWaiting'");
  await run(at("23:02"));
  expect(fake.sends).toEqual([]);
  await raise("whatsapp_logged_out", at("23:03"));
  await run(at("23:04"));
  expect(onPhone()).toEqual(["whatsapp_logged_out"]);
  await run(at("05:59", "2027-01-16"));
  expect(fake.sends).toHaveLength(1);
  await run(at("06:00", "2027-01-16"));
  expect(onPhone()).toEqual(["whatsapp_logged_out", "ai_outage"]);
});

it("a class that wasn't recorded reaches the phone once, after quiet hours, unless that alert is off", async () => {
  await quiet();
  const failed = (time: string, reason: string, date?: string) =>
    pool.query("insert into activity_event (student_id, kind, payload, created_at) values ($1, 'recording_failed', $2, $3)", [
      studentId, { courseCode: "CS2010", kind: "lecture", date: "2027-01-15", startTime: "20:00", reason, driveLink: null, emailWaiting: true }, at(time, date),
    ]);
  await failed("22:30", "not let in from the waiting room");
  await run(at("22:31"), tick);
  expect([fake.sends, fake.emails]).toEqual([[], []]);
  for (const t of ["06:00", "06:01"]) await run(at(t, "2027-01-16"), tick);
  expect(read()).toEqual([
    {
      kind: "alert",
      cause: "recording_failed",
      title: "An online class wasn't recorded",
      text: "CS2010 lecture on Fri 15 Jan at 20:00: not let in from the waiting room. Ask someone who was there for what you missed.",
      page: "/activity",
      raisedAt: at("22:30").toISOString(),
    },
  ]);
  expect(fake.emails).toHaveLength(1);
  await failed("10:00", "Zoom closed", "2027-01-16");
  await run(at("10:01", "2027-01-16"), tick);
  expect(onPhone()).toEqual(["recording_failed", "recording_failed"]);
  await set({ alertsOff: ["recording"] });
  await failed("11:00", "Zoom closed", "2027-01-16");
  await run(at("11:01", "2027-01-16"), tick);
  expect(fake.sends).toHaveLength(2);
});

it("with Resend down, a waiting alert still reaches the phone when quiet hours end", async () => {
  await quiet();
  await raise("ai_outage", at("23:00"));
  fake.resendDown = true;
  for (const t of ["06:00", "06:01", "06:02"]) await run(at(t, "2027-01-16"), tick);
  expect([onPhone(), fake.emails]).toEqual([["ai_outage"], []]);
  fake.resendDown = false;
  for (const t of ["06:03", "06:04"]) await run(at(t, "2027-01-16"), tick);
  expect([onPhone(), fake.emails.length]).toEqual([["ai_outage"], 1]);
});

it("alerts from before this sign-in, or from before reminders were switched on again, aren't sent", async () => {
  await raise("ai_auth", at("07:59"));
  await run(at("08:01"));

  vi.setSystemTime(at("09:00"));
  await removePhone(app);
  await raise("whatsapp_replaced", at("10:00"));
  vi.setSystemTime(at("11:00"));
  await givePhone(app); // the same sign-in
  await run(at("11:01"));

  vi.setSystemTime(at("12:00"));
  ok(await (await signedIn()).post("/change-password", { currentPassword: PASSWORD, newPassword: "a brand new password" }));
  await raise("whatsapp_mismatch", at("12:30"));
  vi.setSystemTime(at("13:00"));
  await givePhone(await signedIn("a brand new password")); // the same phone, in a new sign-in
  await run(at("13:01"));
  expect(fake.sends).toEqual([]);

  await raise("whatsapp_logged_out", at("13:02"));
  await run(at("13:03"));
  expect(onPhone()).toEqual(["whatsapp_logged_out"]);
});

it("an alert raised every minute while Resend is down reaches the phone once, and is emailed once when Resend is back", async () => {
  const since = at("11:50");
  const minutes = async (from: number, to: number) => {
    for (let m = from; m < to; m++) {
      const t = new Date(+at("12:00") + m * MINUTE);
      await raise("recorder_not_starting", t, since);
      await run(t);
    }
  };
  fake.resendDown = true;
  await minutes(0, 5);
  expect([onPhone(), fake.emails, fake.emailTries]).toEqual([["recorder_not_starting"], [], 5]);
  fake.resendDown = false;
  await minutes(5, 9);
  expect([onPhone(), fake.emails.length, fake.emailTries]).toEqual([["recorder_not_starting"], 1, 6]);
  expect((await pool.query("select payload, created_at from activity_event")).rows).toEqual([{ payload: { cause: "recorder_not_starting", triedAt: at("12:05").toISOString() }, created_at: at("12:00") }]);
});

// The alert is raised again each minute for a day after the Deadline; every half hour is enough here.
const lateReminder = async () => {
  ok(await app.call(assignments.POST, "POST", "/api/v1/assignments", { body: { courseId, title: "Lab", dueDate: "2027-01-15", dueTime: "16:30" } }));
  fake.resendDown = true;
  await run(at("14:00"), runFinalReminders);
};
const everyHalfHour = async (from: Date, to: Date) => {
  for (let t = +from; t <= +to; t += 30 * MINUTE) {
    await run(new Date(t), runFinalReminders);
    await run(new Date(t));
  }
};
const events = async () => (await pool.query("select created_at from activity_event order by created_at")).rows.map((r) => r.created_at);

it("the 12 hours to the next email of the same cause count from the one that went out, not from when Resend went down", async () => {
  await lateReminder();
  await everyHalfHour(at("16:30"), at("00:00", "2027-01-16"));
  fake.resendDown = false;
  await everyHalfHour(at("00:30", "2027-01-16"), at("12:00", "2027-01-16"));
  expect([fake.emails.length, onPhone(), await events()]).toEqual([1, ["final_reminder_undeliverable"], [at("16:30")]]);
  await everyHalfHour(at("12:30", "2027-01-16"), at("16:00", "2027-01-16"));
  expect([fake.emails.length, onPhone().length, await events()]).toEqual([2, 2, [at("16:30"), at("12:30", "2027-01-16")]]);
});

it("Resend down for more than 12 hours is still one alert, on the phone once", async () => {
  await lateReminder();
  await everyHalfHour(at("16:30"), at("05:30", "2027-01-16"));
  fake.resendDown = false;
  await everyHalfHour(at("06:00", "2027-01-16"), at("16:00", "2027-01-16"));
  expect([fake.emails.length, onPhone(), await events()]).toEqual([1, ["final_reminder_undeliverable"], [at("16:30")]]);
});

it("a phone whose session ended or expired gets no alert", async () => {
  await raise("ai_auth", at("12:00"));
  await pool.query("update session set expires_at = $1", [at("12:00")]);
  await run(at("12:01"));
  await pool.query("delete from session");
  await run(at("12:02"));
  expect(fake.toFirebase).toEqual([]);
});

it("Google gets nothing readable of an alert", async () => {
  await raise("drive_disconnected", at("12:00"));
  await run(at("12:01"));
  expect(fake.sends).toHaveLength(1);
  const { rows: [ids] } = await pool.query("select p.id as phone, m.id as message, e.id as event from phone p, phone_message m, activity_event e");
  for (const request of fake.toFirebase) for (const hidden of ["alert", "rive", "disconnected", "settings", "2027", studentId, EMAIL, ids.phone, ids.message, ids.event]) expect(request).not.toContain(hidden);
});
