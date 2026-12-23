// What the tests of alerts on the phone share (#193): a fake Google and Resend, the Student's app, and a clock they move.
import { generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import { expect, vi } from "vitest";
import * as courses from "@/app/api/v1/courses/route";
import * as phoneRoute from "@/app/api/v1/phone/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { decrypt } from "@/server/crypto";
import { pool } from "@/server/db/client";
import type { PhoneAlert, PhoneMessage } from "@/shared/schemas/phone";
import { PASSWORD, resetData, seedStudent } from "./api";
import { AppClient } from "./app-client";

export const EMAIL = "student@example.com";
const KEY = Buffer.alloc(32, 1);
const ACCOUNT = Buffer.from(
  JSON.stringify({ project_id: "made-up", client_email: "sender@example.com", private_key_id: "key-1", private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) }),
).toString("base64");

type Answer = { status: number; body: object };
export const UNREGISTERED: Answer = { status: 404, body: { error: { details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }] } } };
export const KEY_REFUSED: Answer = { status: 403, body: { error: { status: "PERMISSION_DENIED" } } };
export const DOWN: Answer = { status: 503, body: { error: { status: "UNAVAILABLE" } } };

/** Fri 15 Jan 2027 in Colombo unless a date is given. */
export const at = (time: string, date = "2027-01-15") => new Date(`${date}T${time}:00+05:30`);
export const ok = <T extends { status: number }>(reply: T) => (expect(reply.status).toBeLessThan(300), reply);

type Sent = { fid: string; data: { m: string }; android: { priority: string; ttl: string } };
export const fake = {
  sends: [] as Sent[],
  toFirebase: [] as string[], // each request whole, sign-ins too
  emails: [] as { subject: string; text: string }[],
  emailTries: 0,
  resendDown: false,
  driveRevoked: false,
  firebaseSays: (() => null) as (address: string) => Answer | null, // null: delivered
};
export const read = () => fake.sends.map((s) => JSON.parse(decrypt(Buffer.from(s.data.m, "base64"), KEY)) as PhoneAlert | PhoneMessage);

let server: Server;
export async function startServices() {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const reply = (status: number, json: object) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      if (req.url === "/emails") {
        fake.emailTries++;
        if (fake.resendDown) return reply(500, { message: "down" });
        fake.emails.push(JSON.parse(body));
        return reply(200, { id: `msg-${fake.emails.length}` });
      }
      if (req.url === "/token" && body.includes("grant_type=refresh_token")) return fake.driveRevoked ? reply(400, { error: "invalid_grant" }) : reply(200, { access_token: "drive-token", expires_in: 3600 });
      fake.toFirebase.push(`${req.url} ${JSON.stringify(req.rawHeaders)} ${body}`);
      if (req.url === "/token") return reply(200, { access_token: "access-token", expires_in: 3600 });
      const { message } = JSON.parse(body) as { message: Sent };
      fake.sends.push(message);
      const answer = fake.firebaseSays(message.fid);
      return answer ? reply(answer.status, answer.body) : reply(200, { name: "projects/made-up/messages/1" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  Object.assign(process.env, { EMAIL_API_BASE_URL: base, RESEND_API_KEY: "re_test", FCM_BASE_URL: base, GOOGLE_OAUTH_BASE_URL: base, GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret" });
}
export const stopServices = () => new Promise((r) => server.close(r));

/** A Student with one Course, whose app signed in at 08:00 and gave its phone. */
export async function startStudent() {
  vi.useFakeTimers({ toFake: ["Date"], now: at("08:00") });
  process.env.FIREBASE_SERVICE_ACCOUNT = ACCOUNT;
  Object.assign(fake, { sends: [], toFirebase: [], emails: [], emailTries: 0, resendDown: false, driveRevoked: false, firebaseSays: () => null });
  await resetData();
  await pool.query("truncate health_signal");
  const studentId = (await seedStudent(EMAIL)).id;
  const app = await signedIn();
  const semesterId = ok(await app.call(semesters.POST, "POST", "/api/v1/semesters", { body: { name: "S", startDate: "2026-12-01", endDate: "2027-03-31" } })).json.id;
  const courseId = ok(await app.call(courses.POST, "POST", "/api/v1/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id as string;
  await givePhone(app);
  return { studentId, app, courseId };
}
export async function endStudent() {
  vi.useRealTimers();
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  await pool.query("truncate health_signal");
}

export async function signedIn(password = PASSWORD) {
  const app = new AppClient();
  ok(await app.signIn(EMAIL, password));
  return app;
}

/** As the app does at every opening. The database's own default times are real, so they are put on the test's clock. */
export async function givePhone(app: AppClient, address = "address-1") {
  const before = (await pool.query("select id from phone")).rows.map((r) => r.id);
  const { json } = ok(await app.call(phoneRoute.PUT, "PUT", "/api/v1/phone", { body: { address, key: KEY.toString("base64") } }));
  await pool.query("update phone set updated_at = $1 where address = $2", [new Date(), address]);
  await pool.query("update phone set created_at = $1 where not id = any($2)", [new Date(), before]);
  return json;
}
export const removePhone = async (app: AppClient) => ok(await app.call(phoneRoute.DELETE, "DELETE", "/api/v1/phone"));
