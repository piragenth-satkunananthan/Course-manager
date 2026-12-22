// Google OAuth and the Drive REST calls the app needs (#126, spec #124 D5): connect with PKCE, refresh, revoke, folders
// and a resumable upload. Plain fetch, no Google SDK. The base URLs are env so tests can point them at a fake Google.
import { open } from "node:fs/promises";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const SCOPES = ["openid", "email", DRIVE_SCOPE];
const FOLDER = "application/vnd.google-apps.folder";
const CHUNK = 8 * 1024 * 1024; // a multiple of 256 KiB, as Drive requires for every chunk but the last

const oauthBase = () => process.env.GOOGLE_OAUTH_BASE_URL || "https://oauth2.googleapis.com";
const apiBase = () => process.env.GOOGLE_API_BASE_URL || "https://www.googleapis.com";

/** Google refused the refresh token: revoked by the Student, or expired. Only connecting again fixes it. */
export class DriveDisconnected extends Error {}

/** Drive refused the request for good (a 4xx but 401 and its rate limits); `reason` is Drive's, e.g. storageQuotaExceeded. */
export class DriveRefused extends Error {
  constructor(readonly reason: string, status: number) {
    super(`Drive answered ${status} ${reason}`.trim());
  }
}

export type OAuthClient = { clientId: string; clientSecret: string; redirectUri: string };

/** The OAuth client from the server's .env, or null while the setup step hasn't been done. */
export function oauthClient(): OAuthClient | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, APP_ORIGIN } = process.env;
  return clientId && clientSecret ? { clientId, clientSecret, redirectUri: `${APP_ORIGIN}/api/v1/google-drive/callback` } : null;
}

export function authUrl(c: OAuthClient, state: string, codeChallenge: string) {
  const q = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline", // a refresh token, so recordings upload while the Student is away
    prompt: "consent", // a refresh token every time, also when connecting again
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function tokenCall(body: Record<string, string>) {
  const res = await fetch(`${oauthBase()}/token`, { method: "POST", body: new URLSearchParams(body), signal: AbortSignal.timeout(15_000) });
  const json = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (json.error === "invalid_grant") throw new DriveDisconnected(json.error_description ?? "invalid_grant");
  if (!res.ok) throw new Error(`Google token endpoint answered ${res.status} ${json.error ?? ""}`.trim());
  return json;
}

/** Swaps the code for tokens. The email comes from the id_token, received straight from Google over TLS. */
export async function exchangeCode(c: OAuthClient, code: string, codeVerifier: string) {
  const t = await tokenCall({ grant_type: "authorization_code", code, code_verifier: codeVerifier, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: c.redirectUri });
  const claims = JSON.parse(Buffer.from(t.id_token?.split(".")[1] ?? "", "base64url").toString() || "{}") as { email?: string };
  return { refreshToken: t.refresh_token ?? null, email: claims.email ?? null, driveGranted: (t.scope ?? "").split(" ").includes(DRIVE_SCOPE) };
}

/** A short-lived (1 hour) access token. Throws DriveDisconnected when the connection is gone. */
export async function accessToken(c: OAuthClient, refreshToken: string) {
  return (await tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: c.clientId, client_secret: c.clientSecret })).access_token!;
}

/** True when Google revoked it or it was already invalid; throws when Google couldn't be reached. */
export async function revoke(token: string) {
  const res = await fetch(`${oauthBase()}/revoke`, { method: "POST", body: new URLSearchParams({ token }), signal: AbortSignal.timeout(15_000) });
  if (res.ok || res.status === 400) return true; // 400: already revoked or expired
  throw new Error(`Google revoke answered ${res.status}`);
}

const TRY_LATER = new Set(["rateLimitExceeded", "userRateLimitExceeded"]); // 403s Drive says to retry with backoff

/** Throws DriveRefused for an answer that won't change on a retry, else a plain Error (the caller may try again). */
async function failed(res: Response, what: string): Promise<never> {
  const reason = ((await res.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[] } }).error?.errors?.[0]?.reason ?? "";
  if (res.status >= 400 && res.status < 500 && res.status !== 429 && !TRY_LATER.has(reason)) throw new DriveRefused(reason, res.status);
  throw new Error(`Drive answered ${res.status} ${what}`);
}

async function api(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${apiBase()}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers }, signal: AbortSignal.timeout(30_000) });
  if (res.status === 401) throw new DriveDisconnected("Drive refused the access token");
  return res;
}

/** The folder when it still exists and isn't in the bin, else a new one. drive.file sees only folders this app made. */
export async function ensureFolder(token: string, existingId: string | null, name: string, parentId: string | null) {
  if (existingId) {
    const res = await api(token, `/drive/v3/files/${encodeURIComponent(existingId)}?fields=id,trashed`);
    if (res.ok && !((await res.json()) as { trashed?: boolean }).trashed) return existingId;
    if (!res.ok && res.status !== 404) await failed(res, "for a folder");
  }
  const res = await api(token, "/drive/v3/files?fields=id", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER, ...(parentId ? { parents: [parentId] } : {}) }),
  });
  if (!res.ok) await failed(res, "making a folder");
  return ((await res.json()) as { id: string }).id;
}

/** Bytes free in the Student's Google account (about.get, which drive.file allows); null with no limit (#129). */
export async function freeSpace(token: string) {
  const res = await api(token, "/drive/v3/about?fields=storageQuota(limit,usage)");
  if (!res.ok) await failed(res, "for the free space");
  const { limit, usage } = ((await res.json()) as { storageQuota: { limit?: string; usage?: string } }).storageQuota;
  return limit === undefined ? null : Number(limit) - Number(usage);
}

export type Uploaded = { id: string; webViewLink: string; size: number };

/** A resumable upload session's URL (valid a week): whoever has it can PUT the file, with no token (#127, the recorder). */
export async function startUpload(token: string, folderId: string, name: string, mimeType: string, size: number) {
  const init = await api(token, "/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink,size", {
    method: "POST",
    headers: { "content-type": "application/json; charset=UTF-8", "x-upload-content-type": mimeType, "x-upload-content-length": String(size) },
    body: JSON.stringify({ name, mimeType, parents: [folderId] }),
  });
  if (!init.ok) await failed(init, "starting an upload");
  const session = init.headers.get("location");
  if (!session) throw new Error("Drive gave no upload session");
  return session;
}

/** A file's folders and link, or null when this app can't see it (drive.file: only files the app made). */
export async function fileInfo(token: string, id: string) {
  const res = await api(token, `/drive/v3/files/${encodeURIComponent(id)}?fields=parents,webViewLink,trashed`);
  if (res.status === 404) return null;
  if (!res.ok) await failed(res, "for a file");
  return (await res.json()) as { parents?: string[]; webViewLink: string; trashed?: boolean };
}

/**
 * Uploads a local file in 8 MiB chunks to one resumable session. After a failed chunk (network or 5xx) it asks Drive how
 * much arrived and carries on from there, up to `retries` times in a row; a 404 means the session expired.
 */
export async function uploadFile(token: string, folderId: string, name: string, mimeType: string, path: string, { retries = 5, waitMs = 2_000 } = {}): Promise<Uploaded> {
  const file = await open(path, "r");
  try {
    const size = (await file.stat()).size;
    const session = await startUpload(token, folderId, name, mimeType, size);

    const done = async (res: Response) => {
      const f = (await res.json()) as { id: string; webViewLink: string; size?: string };
      return { id: f.id, webViewLink: f.webViewLink, size: Number(f.size ?? size) };
    };
    // Bytes Drive has, from a 308's Range header ("bytes=0-42" → 43; none → 0).
    const received = (res: Response) => Number(res.headers.get("range")?.match(/-(\d+)$/)?.[1] ?? -1) + 1;

    let offset = 0;
    for (let failures = 0; ; ) {
      const end = Math.min(offset + CHUNK, size);
      const buf = Buffer.alloc(end - offset);
      await file.read(buf, 0, buf.length, offset);
      const res = await fetch(session, { method: "PUT", headers: { "content-range": size ? `bytes ${offset}-${end - 1}/${size}` : "bytes */0" }, body: buf, signal: AbortSignal.timeout(120_000) }).catch(() => null);
      if (res && (res.status === 200 || res.status === 201)) return await done(res);
      if (res?.status === 308) {
        const next = received(res);
        if (next > offset) failures = 0; // only progress resets the count, so a stuck session can't loop forever
        else if (++failures > retries) throw new Error("Drive upload made no progress");
        offset = next;
        continue;
      }
      if (res?.status === 401) throw new DriveDisconnected("Drive refused the access token");
      if (res && res.status === 404) throw new Error("The Drive upload session expired");
      if (res && res.status < 500) throw new Error(`Drive answered ${res.status} to an upload chunk`);
      if (++failures > retries) throw new Error("Drive upload kept failing");
      await new Promise((r) => setTimeout(r, waitMs * failures));
      const status = await fetch(session, { method: "PUT", headers: { "content-range": `bytes */${size}` }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (status && (status.status === 200 || status.status === 201)) return await done(status);
      if (status?.status === 308) offset = received(status);
      else if (status?.status === 404) throw new Error("The Drive upload session expired");
    }
  } finally {
    await file.close();
  }
}
