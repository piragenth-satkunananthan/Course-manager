// Seam: the one email that says phone reminders have stopped (#193), with a clock the test moves, a fake Firebase and a fake Resend.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as assignment from "@/app/api/v1/assignments/[id]/route";
import * as assignmentStatus from "@/app/api/v1/assignments/[id]/status/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as settings from "@/app/api/v1/settings/route";
import { pool } from "@/server/db/client";
import { runPhoneReminders } from "../../src/worker/scheduler/phone";
import { runPhoneStopped } from "../../src/worker/scheduler/phone-stopped";
import { tick } from "../../src/worker/scheduler/tick";
import { PASSWORD } from "./api";
import type { AppClient } from "./app-client";
import { at, DOWN, endStudent, fake, givePhone, KEY_REFUSED, ok, read, removePhone, signedIn, startServices, startStudent, stopServices, UNREGISTERED } from "./phone-services";

const NEW_PASSWORD = "a brand new password";
let app: AppClient;
let courseId: string;

beforeAll(startServices);
afterAll(stopServices);
beforeEach(async () => {
  ({ app, courseId } = await startStudent()); // the phone is given at 08:00
});
afterEach(endStudent);

/** The two phone jobs of a tick, at each of these minutes. */
async function run(...times: (string | Date)[]) {
  for (const time of times) {
    const t = typeof time === "string" ? at(time) : time;
    vi.setSystemTime(t);
    await runPhoneReminders(t);
    await runPhoneStopped(t);
  }
}
const clock = (time: string, date?: string) => vi.setSystemTime(at(time, date));
const told = () => fake.emails.filter((e) => e.subject === "Course-manager needs you: your phone no longer gets reminders").length;
const phones = async () => (await pool.query("select address from phone order by address")).rows.map((r) => r.address);
const causes = async () => (await pool.query("select payload->>'cause' as cause from activity_event order by created_at")).rows.map((r) => r.cause);
const changePassword = async () => ok(await (await signedIn()).post("/change-password", { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }));
const newAssignment = async (body: object = {}) =>
  ok(await app.call(assignments.POST, "POST", "/api/v1/assignments", { body: { courseId, title: "Lab 4 report", dueDate: "2027-01-15", dueTime: "16:30", ...body } })).json as { id: string };

describe("the phone is signed out, or its address is gone", () => {
  it("the session expired after 30 days: one email", async () => {
    const later = (time: string, date: string) => (clock(time, date), tick(at(time, date)));
    await later("07:59", "2027-02-14");
    expect(told()).toBe(0);
    await later("08:01", "2027-02-14");
    await later("08:02", "2027-02-14");
    expect(told()).toBe(1);
    expect(fake.emails.at(-1)!.text).toContain("Your phone no longer gets reminders. Open the app and sign in.");
    await pool.query("delete from session");
    for (const date of ["2027-02-14", "2027-02-15", "2027-02-20"]) await later("21:00", date);
    expect(told()).toBe(1);
    expect(fake.sends).toEqual([]);
  });

  it("a password change: one email, also with two phones", async () => {
    clock("09:00");
    const second = await signedIn();
    await givePhone(second, "address-2");
    clock("09:30");
    await givePhone(app); // both are in use
    clock("10:00");
    await changePassword();
    await run("10:01", "10:02", "23:00", at("12:00", "2027-01-16"));
    expect(told()).toBe(1);
    expect(await causes()).toEqual(["phone_stopped"]);
  });

  it("an address Google dropped: one email, and another only after the app has been back and it is dropped again", async () => {
    await newAssignment();
    fake.firebaseSays = () => UNREGISTERED;
    await run("12:31", "12:32", "12:33");
    expect(told()).toBe(1);
    clock("13:00");
    expect(await givePhone(app)).toEqual({ registerAgain: true });
    await run("13:01", "13:02", at("13:00", "2027-01-16"));
    expect(told()).toBe(2);
  });

  it("a second phone that stops is told, though the first one works", async () => {
    clock("09:00");
    const second = await signedIn();
    await givePhone(second, "address-2");
    clock("10:00");
    await givePhone(app);
    await pool.query("delete from session where id = (select session_id from phone where address = 'address-1')");
    await run("10:01", "10:02");
    expect(told()).toBe(1);
    expect(await phones()).toEqual(["address-1", "address-2"]);
    expect(fake.sends).toEqual([]); // nothing about it on the phone that works
  });

  it("in quiet hours it waits, and a phone that is back by morning causes no email", async () => {
    ok(await app.call(settings.PATCH, "PATCH", "/api/v1/settings", { body: { notify: { quietStart: "22:00", quietEnd: "06:00" } } }));
    clock("23:00");
    await changePassword();
    await run("23:01", at("05:59", "2027-01-16"));
    expect(told()).toBe(0);
    await run(at("06:00", "2027-01-16"), at("06:01", "2027-01-16"));
    expect(told()).toBe(1);

    app = await signedIn(NEW_PASSWORD);
    await givePhone(app);
    clock("23:00", "2027-01-16");
    await pool.query("delete from session");
    await run(at("23:01", "2027-01-16"));
    clock("05:00", "2027-01-17");
    await givePhone(await signedIn(NEW_PASSWORD));
    await run(at("06:00", "2027-01-17"), at("06:01", "2027-01-17"));
    expect(told()).toBe(1);
  });

  it("with Resend down it is tried again each minute, as one entry in the Activity Log, and not once the phone is back", async () => {
    await pool.query("delete from session");
    fake.resendDown = true;
    await run("12:01", "12:02", "12:03");
    expect([fake.emailTries, await causes()]).toEqual([3, ["phone_stopped"]]);
    fake.resendDown = false;
    await run("12:04", "12:05");
    expect([fake.emailTries, told(), await causes()]).toEqual([4, 1, ["phone_stopped"]]);

    clock("13:00");
    await givePhone(await signedIn());
    clock("14:00");
    await pool.query("delete from session");
    fake.resendDown = true;
    await run("14:01");
    clock("14:02");
    await givePhone(await signedIn());
    fake.resendDown = false;
    await run("14:03", "14:04");
    expect([fake.emailTries, told()]).toEqual([5, 1]);
  });

  it("a phone that was told about and stayed away for 40 days is removed, and nothing more is sent", async () => {
    await pool.query("delete from session");
    await run("08:01", at("07:59", "2027-02-24"));
    expect(await phones()).toEqual(["address-1"]);
    await run(at("08:01", "2027-02-24"), at("08:02", "2027-02-24"));
    expect(await phones()).toEqual([]);
    expect(told()).toBe(1);
  });
});

describe("Google doesn't deliver", () => {
  it("Firebase refusing our key: one email, however often the app is opened, and another only after a delivery in between", async () => {
    await newAssignment();
    await newAssignment({ title: "Tomorrow", dueDate: "2027-01-16" });
    fake.firebaseSays = () => KEY_REFUSED;
    await run("12:31", "12:32");
    expect(told()).toBe(1);
    expect(fake.emails[0]!.text).toContain("check FIREBASE_SERVICE_ACCOUNT in the server's .env");
    for (const time of ["12:40", "15:00"]) {
      clock(time);
      await givePhone(app);
      await run(new Date(+at(time) + 60_000));
    }
    await run(at("12:31", "2027-01-16"), at("12:32", "2027-01-16"));
    expect(told()).toBe(1);

    fake.firebaseSays = () => null;
    await run(at("12:33", "2027-01-16"));
    await newAssignment({ title: "Later", dueDate: "2027-01-16", dueTime: "18:00" });
    fake.firebaseSays = () => KEY_REFUSED;
    await run(at("14:01", "2027-01-16"));
    expect(told()).toBe(1);
    await run(at("14:02", "2027-01-16"), at("14:03", "2027-01-16"));
    expect(told()).toBe(2);
    expect(await causes()).toEqual(["phone_not_reached", "phone_not_reached"]);
  });

  it("a key that can't be read counts as refused; an empty one sends nothing", async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = "";
    await run("12:00", "12:01");
    await pool.query("update phone set address_gone_at = $1", [at("12:01")]);
    await run("12:02");
    expect(fake.emails).toEqual([]);
    await pool.query("update phone set address_gone_at = null");
    process.env.FIREBASE_SERVICE_ACCOUNT = "not a key";
    await run("12:03", "12:04");
    expect([told(), await causes()]).toEqual([1, ["phone_not_reached"]]);
  });

  it("Firebase failing until the due time: one email, and none before it", async () => {
    await newAssignment();
    fake.firebaseSays = () => DOWN;
    await run("12:31", "12:32", "14:00", "16:29");
    expect(told()).toBe(0);
    await run("16:30", "16:31", "17:00");
    expect(told()).toBe(1);
  });

  it.each([
    ["submitted", async (id: string) => ok(await app.call(assignmentStatus.PUT, "PUT", `/api/v1/assignments/${id}/status`, { id, body: { status: "submitted" } }))],
    ["moved", async (id: string) => ok(await app.call(assignment.PATCH, "PATCH", `/api/v1/assignments/${id}`, { id, body: { expectedVersion: 1, dueTime: "22:00" } }))],
    ["deleted", async (id: string) => ok(await app.call(assignment.DELETE, "DELETE", `/api/v1/assignments/${id}?expectedVersion=1`, { id }))],
    ["followed by a message that arrived", async () => {
      await newAssignment({ title: "Next", dueTime: "20:30" });
      fake.firebaseSays = () => null;
    }],
  ])("no email when that Deadline was %s", async (_, then) => {
    const { id } = await newAssignment();
    fake.firebaseSays = () => DOWN;
    await run("12:31", "12:32", "16:29");
    await then(id);
    await run("16:30", "16:31", "17:00");
    expect(told()).toBe(0);
  });

  it("one failed try isn't a stop", async () => {
    await newAssignment();
    fake.firebaseSays = () => KEY_REFUSED;
    await run("12:31");
    fake.firebaseSays = () => null;
    await run("12:32", "12:33");
    expect([fake.sends.length, told()]).toEqual([2, 0]);

    await newAssignment({ title: "Tried once", dueTime: "17:00" });
    fake.firebaseSays = () => DOWN;
    await run("16:59", "17:00", "17:01");
    expect([fake.sends.length, told()]).toEqual([3, 0]);
  });

  it("an address dropped, repaired, and then a refused key: both are told", async () => {
    await newAssignment();
    fake.firebaseSays = () => UNREGISTERED;
    await run("12:31", "12:32");
    clock("13:00");
    await givePhone(app);
    fake.firebaseSays = () => KEY_REFUSED;
    await run("13:01", "13:02", "13:03");
    expect([told(), await causes()]).toEqual([2, ["phone_stopped", "phone_not_reached"]]);
  });
});

describe("stopped on purpose, or replaced: no email", () => {
  it("no email after Sign out, also when the app's DELETE never arrived", async () => {
    clock("12:00");
    ok(await app.post("/sign-out", {}));
    await run("12:01", "12:02", at("12:00", "2027-02-20"));
    expect([fake.emails, await phones()]).toEqual([[], []]);
  });

  it("no email after reminders were switched off", async () => {
    clock("12:00");
    await removePhone(app);
    await run("12:01", "12:02", at("12:00", "2027-02-20"));
    expect(fake.emails).toEqual([]);
  });

  it("no email after a reinstall, or a new sign-in with a new address, once the new one works", async () => {
    await newAssignment();
    clock("10:00");
    const reinstalled = await signedIn(); // the old session is still there
    await givePhone(reinstalled, "address-2");
    fake.firebaseSays = (address) => (address === "address-1" ? UNREGISTERED : null);
    await run("12:31", "12:32");
    expect([told(), await phones()]).toEqual([0, ["address-2"]]);

    clock("13:00");
    await changePassword();
    await givePhone(await signedIn(NEW_PASSWORD), "address-3");
    await run("13:01", "13:02");
    expect([told(), await phones()]).toEqual([0, ["address-3"]]);
    expect(read().every((m) => m.kind !== "alert")).toBe(true);
  });
});
