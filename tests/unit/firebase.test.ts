// The Firebase client (#192) against a small fake of Google's two servers. The service account's key is made here.
import { createVerify, generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { firebase } from "../../src/worker/scheduler/firebase";

type Answer = { status: number; body?: unknown; seconds?: number }; // seconds: how long it takes, on a faked clock
type Request = { method: string; url: string; headers: Record<string, unknown>; body: string };
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
let accounts = 0;
/** A new account each time, so no test uses another's access token. */
const account = (over: object = {}) => Buffer.from(JSON.stringify({ project_id: "made-up", client_email: `sender-${++accounts}@example.com`, private_key_id: "key-1", private_key: PEM, ...over })).toString("base64");

let server: Server;
let requests: Request[];
let tokenAnswers: Answer[]; // each used once; then a good one
let sendAnswers: Answer[];
const at = (path: string) => requests.filter((r) => r.url === path);
const TOKEN = "/token";
const SEND = "/v1/projects/made-up/messages:send";
const fcmError = (status: number, errorCode: string): Answer => ({
  status,
  body: { error: { code: status, message: "Google's words", status: "SOME_STATUS", details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }] } },
});
const googleError = (status: number, name: string): Answer => ({ status, body: { error: { code: status, message: "Google's words", status: name } } });

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      const answer = req.url === TOKEN ? (tokenAnswers.shift() ?? { status: 200, body: { access_token: `token-${at(TOKEN).length}`, token_type: "Bearer", expires_in: 3600 } }) : (sendAnswers.shift() ?? { status: 200, body: { name: "projects/made-up/messages/1" } });
      if (answer.seconds) vi.setSystemTime(Date.now() + answer.seconds * 1000);
      if (answer.status === 0) return; // never answers
      if (answer.status === -1) return void req.socket.destroy();
      res.writeHead(answer.status, { "content-type": "application/json" }).end(answer.body === undefined ? "<html>not JSON" : JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  Object.assign(process.env, { FCM_BASE_URL: base, GOOGLE_OAUTH_BASE_URL: base });
});
afterAll(() => {
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});
beforeEach(() => {
  [requests, tokenAnswers, sendAnswers] = [[], [], []];
});
afterEach(() => void vi.restoreAllMocks());

it("signs in with the service account and sends the message", async () => {
  expect(await firebase(account({ client_email: "sender@example.com" }))!.send("address-1", "c2VjcmV0", 14340)).toEqual({ ok: true });

  const [signIn] = at(TOKEN);
  const form = new URLSearchParams(signIn!.body);
  expect(signIn).toMatchObject({ method: "POST", headers: { "content-type": expect.stringContaining("application/x-www-form-urlencoded") } });
  expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
  const [header, claims, signature] = form.get("assertion")!.split(".") as [string, string, string];
  expect(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, signature, "base64url")).toBe(true);
  const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
  expect(json(header)).toEqual({ alg: "RS256", typ: "JWT", kid: "key-1" });
  const { iat, ...rest } = json(claims);
  expect(rest).toEqual({ iss: "sender@example.com", scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", exp: iat + 3600 });
  expect(Math.abs(iat - Date.now() / 1000)).toBeLessThan(60);

  const [send] = at(SEND);
  expect(send).toMatchObject({ method: "POST", headers: { authorization: "Bearer token-1", "content-type": "application/json" } });
  expect(JSON.parse(send!.body)).toEqual({ message: { fid: "address-1", data: { m: "c2VjcmV0" }, android: { priority: "HIGH", ttl: "14340s" } } });
});

it("keeps the access token until 5 minutes before it ends, and gets a new one after a 401", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const google = firebase(account())!;
    await google.send("address-1", "bQ==", 60);
    vi.setSystemTime(Date.now() + 54 * 60_000);
    await google.send("address-1", "bQ==", 60);
    expect(at(TOKEN)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await google.send("address-1", "bQ==", 60);
    expect(at(TOKEN)).toHaveLength(2);

    sendAnswers = [googleError(401, "UNAUTHENTICATED")];
    expect(await google.send("address-1", "bQ==", 60)).toEqual({ ok: true });
    expect(at(TOKEN)).toHaveLength(3);
    expect(at(SEND).at(-1)!.headers.authorization).toBe("Bearer token-3");
  } finally {
    vi.useRealTimers();
  }
});

it("takes the time Google itself needed off the time the message has left, and sends nothing once that is over", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const slowSignIn: Answer = { status: 200, body: { access_token: "token", expires_in: 3600 }, seconds: 8 };
    tokenAnswers = [slowSignIn, slowSignIn];
    sendAnswers = [{ ...googleError(401, "UNAUTHENTICATED"), seconds: 5 }];
    expect(await firebase(account())!.send("address-1", "bQ==", 60)).toEqual({ ok: true });
    expect(at(SEND).map((r) => JSON.parse(r.body).message.android.ttl)).toEqual(["52s", "39s"]);

    tokenAnswers = [slowSignIn];
    expect(await firebase(account())!.send("address-1", "bQ==", 8)).toEqual({ ok: false, reason: "failed", code: "too late" });
    expect(at(SEND)).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it("another key never uses an old key's access token", async () => {
  await firebase(account({ client_email: "same@example.com" }))!.send("address-1", "bQ==", 60);
  await firebase(account({ client_email: "same@example.com", private_key_id: "key-2" }))!.send("address-1", "bQ==", 60);
  expect(at(TOKEN)).toHaveLength(2);
});

const invalidGrant = (error_description: string): Answer => ({ status: 400, body: { error: "invalid_grant", error_description } });
it.each<[string, { token?: Answer[]; send?: Answer[] }, { reason: string; code: string }]>([
  ["an address Firebase dropped", { send: [fcmError(404, "UNREGISTERED")] }, { reason: "gone", code: "HTTP 404 UNREGISTERED" }],
  ["an address of another project", { send: [fcmError(403, "SENDER_ID_MISMATCH")] }, { reason: "gone", code: "HTTP 403 SENDER_ID_MISMATCH" }],
  ["a second 401", { send: [googleError(401, "UNAUTHENTICATED"), googleError(401, "UNAUTHENTICATED")] }, { reason: "key_refused", code: "HTTP 401 UNAUTHENTICATED" }],
  ["a key without the role", { send: [googleError(403, "PERMISSION_DENIED")] }, { reason: "key_refused", code: "HTTP 403 PERMISSION_DENIED" }],
  ["a deleted key", { token: [invalidGrant("Invalid JWT Signature.")] }, { reason: "key_refused", code: "HTTP 400 invalid_grant" }],
  ["a disabled account", { token: [{ status: 401, body: { error: "disabled_client" } }] }, { reason: "key_refused", code: "HTTP 401 disabled_client" }],
  ["our own clock being wrong", { token: [invalidGrant("Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe.")] }, { reason: "failed", code: "clock" }],
  ["the sign-in server being down", { token: [{ status: 503 }] }, { reason: "failed", code: "HTTP 503" }],
  ["a sign-in answer without a token", { token: [{ status: 200, body: {} }] }, { reason: "failed", code: "HTTP 200" }],
  ["a refused message", { send: [fcmError(400, "INVALID_ARGUMENT")] }, { reason: "failed", code: "HTTP 400 INVALID_ARGUMENT" }],
  ["a 404 that isn't about the address", { send: [{ status: 404 }] }, { reason: "failed", code: "HTTP 404" }],
  ["too many messages", { send: [fcmError(429, "QUOTA_EXCEEDED")] }, { reason: "failed", code: "HTTP 429 QUOTA_EXCEEDED" }],
  ["Firebase being down", { send: [fcmError(503, "UNAVAILABLE")] }, { reason: "failed", code: "HTTP 503 UNAVAILABLE" }],
  ["words where a code belongs", { send: [googleError(500, "Lab 4 report is late")] }, { reason: "failed", code: "HTTP 500" }],
  ["a dropped connection", { send: [{ status: -1 }] }, { reason: "failed", code: "no answer" }],
])("tells apart: %s", async (_, answers, result) => {
  tokenAnswers = answers.token ?? [];
  sendAnswers = answers.send ?? [];
  expect(await firebase(account())!.send("address-1", "bQ==", 60)).toEqual({ ok: false, ...result });
});

it("gives up on a Firebase that never answers after 10 seconds", async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => timeout(ms / 100));
  sendAnswers = [{ status: 0 }];
  expect(await firebase(account())!.send("address-1", "bQ==", 60)).toEqual({ ok: false, reason: "failed", code: "timeout" });
  expect(spy.mock.calls).toEqual([[10_000], [10_000]]);
});

it("an unreadable key switches it off, says so once and never prints it", () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(firebase("")).toBeNull();
  expect(said).not.toHaveBeenCalled();
  for (const bad of ["not base64 of JSON", account({ project_id: undefined }), account({ client_email: "" }), account({ private_key: "PRIVATE-WORDS" })]) expect(firebase(bad)).toBeNull();
  expect(said).toHaveBeenCalledTimes(1);
  expect(said.mock.calls[0]![0]).toContain("phone reminders are off: FIREBASE_SERVICE_ACCOUNT can't be read");
  expect(JSON.parse(said.mock.calls[0]![0] as string)).toEqual({ ts: expect.any(String), level: "error", msg: expect.any(String) });
});
