// Sending to a phone through Firebase Cloud Messaging (#192), over plain HTTPS. Data only: a message with words of its own
// would be shown by Google's library, unencrypted. Nothing Google says is kept but its error codes.
import { createPrivateKey, createSign, type KeyObject } from "node:crypto";
import { log } from "@/server/log";

type Reason = "gone" | "key_refused" | "failed";
export type SendResult = { ok: true } | { ok: false; reason: Reason; code: string };
/** `m`: the encrypted text, base64. `ttlSeconds`: the time left at the call. Never throws. */
export type Firebase = { send(address: string, m: string, ttlSeconds: number): Promise<SendResult> };

type Account = { project_id: string; client_email: string; private_key_id?: string; key: KeyObject };

const OAUTH = "https://oauth2.googleapis.com";
// The key itself is refused: deleted, disabled, or never allowed. Any other sign-in failure may pass.
const KEY_REFUSED = ["invalid_grant", "invalid_client", "unauthorized_client", "disabled_client", "deleted_client", "invalid_scope"];

class Failed extends Error {
  constructor(readonly reason: Reason, readonly code: string) {
    super(code);
  }
}

let token: { account: string; value: string; until: number } | null = null; // kept until 5 minutes before it expires
let toldUnreadable = false;

/** `account`: Google's service-account JSON, base64 on one line. Null, so no phone reminders, when it is empty or can't be read. */
export function firebase(account = process.env.FIREBASE_SERVICE_ACCOUNT): Firebase | null {
  if (!account) return null;
  const a = readAccount(account);
  if (a) return { send: (address, m, ttlSeconds) => send(a, address, m, ttlSeconds) };
  if (!toldUnreadable) log.error("phone reminders are off: FIREBASE_SERVICE_ACCOUNT can't be read");
  toldUnreadable = true;
  return null;
}

function readAccount(base64: string): Account | null {
  try {
    const { project_id, client_email, private_key_id, private_key } = JSON.parse(Buffer.from(base64, "base64").toString("utf8"));
    return project_id && client_email ? { project_id, client_email, private_key_id, key: createPrivateKey(private_key) } : null;
  } catch {
    return null;
  }
}

async function send(a: Account, address: string, m: string, ttlSeconds: number): Promise<SendResult> {
  const startedAt = Date.now();
  const url = `${process.env.FCM_BASE_URL || "https://fcm.googleapis.com"}/v1/projects/${a.project_id}/messages:send`;
  const attempt = async () => {
    const authorization = `Bearer ${await accessToken(a)}`;
    const ttl = ttlSeconds - Math.floor((Date.now() - startedAt) / 1000); // a slow sign-in or first try mustn't make it outlive its Deadline
    if (ttl < 1) throw new Failed("failed", "too late");
    return post(url, { authorization, "content-type": "application/json" }, JSON.stringify({ message: { fid: address, data: { m }, android: { priority: "HIGH", ttl: `${ttl}s` } } }));
  };
  try {
    let answer = await attempt();
    if (answer.status === 401) {
      token = null; // it may have been taken back early
      answer = await attempt();
    }
    if (answer.status === 200) return { ok: true };
    if (answer.status === 401) token = null;
    const error = (answer.json as { error?: { status?: unknown; details?: { "@type"?: string; errorCode?: unknown }[] } } | null)?.error;
    const details = Array.isArray(error?.details) ? error.details : [];
    const fcm = details.find((d) => d?.["@type"] === "type.googleapis.com/google.firebase.fcm.v1.FcmError")?.errorCode;
    const reason = fcm === "UNREGISTERED" || fcm === "SENDER_ID_MISMATCH" ? "gone" : answer.status === 401 || (answer.status === 403 && !fcm) ? "key_refused" : "failed";
    return { ok: false, reason, code: codeOf(answer.status, fcm ?? error?.status) };
  } catch (e) {
    return e instanceof Failed ? { ok: false, reason: e.reason, code: e.code } : { ok: false, reason: "failed", code: "error" };
  }
}

async function accessToken(a: Account) {
  const account = `${a.client_email} ${a.private_key_id}`; // a replaced key never uses the old one's token
  if (token?.account === account && Date.now() < token.until) return token.value;
  const iat = Math.floor(Date.now() / 1000);
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT", kid: a.private_key_id })}.${part({ iss: a.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: `${OAUTH}/token`, iat, exp: iat + 3600 })}`;
  const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(a.key, "base64url")}`;
  const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion });
  const { status, json } = await post(`${process.env.GOOGLE_OAUTH_BASE_URL || OAUTH}/token`, { "content-type": "application/x-www-form-urlencoded" }, body.toString());
  const answer = (json ?? {}) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (status === 200 && answer.access_token) {
    token = { account, value: answer.access_token, until: Date.now() + (answer.expires_in ?? 3600) * 1000 - 5 * 60_000 };
    return token.value;
  }
  // Google says "invalid_grant" for a wrong clock of ours too.
  if (answer.error === "invalid_grant" && /reasonable timeframe/.test(answer.error_description ?? "")) throw new Failed("failed", "clock");
  throw new Failed(KEY_REFUSED.includes(answer.error ?? "") ? "key_refused" : "failed", codeOf(status, answer.error));
}

async function post(url: string, headers: Record<string, string>, body: string) {
  try {
    const res = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
    return { status: res.status, json: (await res.json().catch(() => null)) as unknown };
  } catch (e) {
    throw new Failed("failed", (e as Error).name === "TimeoutError" ? "timeout" : "no answer");
  }
}

/** Only a code is kept: words in its place could be anything. */
const codeOf = (status: number, code: unknown) => (typeof code === "string" && /^\w{1,60}$/.test(code) ? `HTTP ${status} ${code}` : `HTTP ${status}`);
