// Google Drive (#126, spec #124 D5): connecting with OAuth (PKCE and a state check), the encrypted refresh token, the
// Course folders and uploads. The PKCE verifier and state ride in an encrypted, short-lived, HttpOnly cookie.
import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { course, googleDriveLink } from "@/server/db/schema";
import { accessToken, authUrl, DriveDisconnected, ensureFolder, exchangeCode, fileInfo, freeSpace, oauthClient, revoke, startUpload, uploadFile } from "@/server/google/drive";
import { AppError, notFound } from "@/server/http/errors";
import { log } from "@/server/log";
import type { DRIVE_RESULTS, DriveView } from "@/shared/schemas/google-drive";

export const OAUTH_COOKIE = "cm_drive_oauth";
const COOKIE_PATH = "/api/v1/google-drive";
const COOKIE_MAX_AGE = 600;
const ROOT_FOLDER = "Course-manager";

const linkOf = async (studentId: string) => (await db.select().from(googleDriveLink).where(eq(googleDriveLink.studentId, studentId)))[0];
const forgetFolders = (studentId: string) => db.update(course).set({ driveFolderId: null }).where(eq(course.studentId, studentId));

export async function getDrive(studentId: string): Promise<DriveView> {
  const row = await linkOf(studentId);
  return { available: !!oauthClient(), email: row?.email ?? null, connectedAt: row?.connectedAt.toISOString() ?? null, disconnectedAt: row?.disconnectedAt?.toISOString() ?? null, almostFull: !!row?.almostFullAt };
}

const cookie = (value: string, maxAge: number) =>
  `${OAUTH_COOKIE}=${value}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${process.env.APP_ORIGIN?.startsWith("https:") ? "; Secure" : ""}`;

/** Sends the Student to Google's consent screen. */
export async function startConnect(studentId: string) {
  const c = oauthClient();
  // Opened by the browser: send it back to Settings rather than showing a JSON error.
  if (!c) return new Response(null, { status: 303, headers: { location: `${process.env.APP_ORIGIN}/settings?drive=failed#online-classes` } });
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const sealed = encrypt(JSON.stringify({ state, verifier, studentId, exp: Date.now() + COOKIE_MAX_AGE * 1000 }), loadKey()).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return new Response(null, { status: 302, headers: { location: authUrl(c, state, challenge), "set-cookie": cookie(sealed, COOKIE_MAX_AGE), "cache-control": "no-store" } });
}

function unseal(value: string | undefined) {
  try {
    return value ? (JSON.parse(decrypt(Buffer.from(value, "base64url"), loadKey())) as { state: string; verifier: string; studentId: string; exp: number }) : null;
  } catch {
    return null;
  }
}

/** Google's redirect back: checks the state against the cookie, swaps the code, stores the encrypted refresh token. */
export async function finishConnect(studentId: string, query: { code?: string; state?: string; error?: string }, cookieHeader: string | null) {
  const back = (result: keyof typeof DRIVE_RESULTS) =>
    new Response(null, { status: 303, headers: { location: `${process.env.APP_ORIGIN}/settings?drive=${result}#online-classes`, "set-cookie": cookie("", 0), "cache-control": "no-store" } });
  const sealed = unseal(cookieHeader?.split(/;\s*/).find((p) => p.startsWith(`${OAUTH_COOKIE}=`))?.slice(OAUTH_COOKIE.length + 1));
  const c = oauthClient();
  // A missing or mismatched state is someone else's (or an old) sign-in: never store what it brings.
  if (!c || !sealed || sealed.studentId !== studentId || sealed.exp < Date.now() || !query.state || query.state !== sealed.state) return back("failed");
  if (query.error) return back(query.error === "access_denied" ? "denied" : "failed");
  if (!query.code) return back("failed");
  try {
    const t = await exchangeCode(c, query.code, sealed.verifier);
    if (!t.driveGranted) {
      if (t.refreshToken) await revoke(t.refreshToken).catch(() => {});
      return back("no-drive");
    }
    if (!t.refreshToken || !t.email) return back("failed");
    const values = { studentId, refreshTokenEnc: encrypt(t.refreshToken, loadKey()), email: t.email, rootFolderId: null, connectedAt: new Date(), disconnectedAt: null, checkedAt: null, almostFullAt: null };
    // Not revoking a replaced token: for the same Google account that would revoke the new grant too.
    await db.insert(googleDriveLink).values(values).onConflictDoUpdate({ target: googleDriveLink.studentId, set: values });
    // Connecting again (maybe another Google account): the old folders may not be visible to the new token.
    await forgetFolders(studentId);
    return back("connected");
  } catch (e) {
    log.warn("google drive connect failed", { error: e });
    return back("failed");
  }
}

/** Revokes the token at Google, then deletes the connection. Recordings already in Drive stay there (D12). */
export async function disconnectDrive(studentId: string) {
  const row = await linkOf(studentId);
  if (!row) return null;
  try {
    await revoke(decrypt(row.refreshTokenEnc, loadKey()));
  } catch (e) {
    log.warn("google drive revoke failed", { error: e });
    throw new AppError("INTERNAL", "Couldn't reach Google to disconnect. Try again.");
  }
  await db.delete(googleDriveLink).where(eq(googleDriveLink.studentId, studentId));
  await forgetFolders(studentId);
  return null;
}

/** Account deletion: revoke if Google answers; the row goes with the user row either way. */
export async function revokeDriveQuietly(studentId: string) {
  await disconnectDrive(studentId).catch(() => {});
}

/**
 * A fresh access token, or null when not connected. When Google refuses the refresh token the connection is marked
 * disconnected; `newlyDisconnected` is true only for the call that marked it, so the alert goes out once.
 */
export async function driveAccess(studentId: string, now = new Date()) {
  const c = oauthClient();
  const row = await linkOf(studentId);
  if (!c || !row || row.disconnectedAt) return { token: null, newlyDisconnected: false };
  try {
    return { token: await accessToken(c, decrypt(row.refreshTokenEnc, loadKey())), newlyDisconnected: false };
  } catch (e) {
    if (!(e instanceof DriveDisconnected)) throw e;
    const marked = await db.update(googleDriveLink).set({ disconnectedAt: now }).where(and(eq(googleDriveLink.studentId, studentId), isNull(googleDriveLink.disconnectedAt))).returning();
    return { token: null, newlyDisconnected: marked.length > 0 };
  }
}

/** The Course's folder, Course-manager/<code> <name>, made on first use (and again if the Student binned it). */
export async function ensureCourseFolder(studentId: string, courseId: string, token: string) {
  const [c] = await db.select({ code: course.code, name: course.name, folder: course.driveFolderId }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, courseId)));
  if (!c) throw notFound("Course");
  const [link] = await db.select({ root: googleDriveLink.rootFolderId }).from(googleDriveLink).where(eq(googleDriveLink.studentId, studentId));
  const root = await ensureFolder(token, link?.root ?? null, ROOT_FOLDER, null);
  if (root !== link?.root) await db.update(googleDriveLink).set({ rootFolderId: root }).where(eq(googleDriveLink.studentId, studentId));
  const folder = await ensureFolder(token, root === link?.root ? c.folder : null, `${c.code} ${c.name}`, root);
  if (folder !== c.folder) await db.update(course).set({ driveFolderId: folder }).where(eq(course.id, courseId));
  return folder;
}

/**
 * Uploads a local file into the Course's Drive folder. Throws DriveDisconnected when the connection is gone, with
 * `newlyDisconnected` set when this call found it, so the caller raises the drive_disconnected alert once.
 */
export async function uploadToCourse(studentId: string, courseId: string, path: string, name: string, mimeType = "video/mp4") {
  const token = await courseToken(studentId);
  return uploadFile(token, await ensureCourseFolder(studentId, courseId, token), name, mimeType, path);
}

/** An upload session in the Course's Drive folder, for the recorder to PUT its file to (#127). Throws like uploadToCourse. */
export async function courseUploadSession(studentId: string, courseId: string, name: string, mimeType: string, size: number) {
  const token = await courseToken(studentId);
  return startUpload(token, await ensureCourseFolder(studentId, courseId, token), name, mimeType, size);
}

/** The link of a file this app put in the Course's Drive folder, else null: the recorder's `done` (#127). Throws like uploadToCourse. */
export async function courseFileLink(studentId: string, courseId: string, fileId: string) {
  const token = await courseToken(studentId);
  const [c] = await db.select({ folder: course.driveFolderId }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, courseId)));
  const f = c?.folder ? await fileInfo(token, fileId) : null;
  return f && !f.trashed && f.parents?.includes(c!.folder!) ? f.webViewLink : null;
}

async function courseToken(studentId: string) {
  const { token, newlyDisconnected } = await driveAccess(studentId);
  if (!token) throw Object.assign(new DriveDisconnected("Google Drive isn't connected"), { newlyDisconnected });
  return token;
}

const ALMOST_FULL = 1024 ** 3; // D12: under 1 GB free

/** #129: looks at the free space and keeps whether the Drive is almost full; true only for the check that found it so. */
export async function checkSpace(studentId: string, token: string, now: Date) {
  const free = await freeSpace(token);
  const mine = eq(googleDriveLink.studentId, studentId);
  if (free === null || free >= ALMOST_FULL) return void (await db.update(googleDriveLink).set({ almostFullAt: null }).where(and(mine, isNotNull(googleDriveLink.almostFullAt)))), false;
  return (await db.update(googleDriveLink).set({ almostFullAt: now }).where(and(mine, isNull(googleDriveLink.almostFullAt))).returning({ id: googleDriveLink.studentId })).length > 0;
}

/** Connections not checked in the last 6 hours, for the scheduler's check; or the last hour while almost full, so the warning goes soon after space is freed. */
export const linksToCheck = (now: Date) => {
  const before = (hours: number) => lt(googleDriveLink.checkedAt, new Date(+now - hours * 3_600_000));
  const old = or(isNull(googleDriveLink.checkedAt), before(6), and(isNotNull(googleDriveLink.almostFullAt), before(1)));
  return db.select({ studentId: googleDriveLink.studentId }).from(googleDriveLink).where(and(isNull(googleDriveLink.disconnectedAt), old));
};

export const markChecked = (studentId: string, now: Date) => db.update(googleDriveLink).set({ checkedAt: now }).where(eq(googleDriveLink.studentId, studentId));
