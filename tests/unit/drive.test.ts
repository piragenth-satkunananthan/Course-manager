// Seam: the Drive client (#126) against a fake Google: folders, the resumable upload (and resuming after a dropped
// chunk), and a revoked connection reported as DriveDisconnected.
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessToken, DriveDisconnected, ensureFolder, revoke, uploadFile } from "@/server/google/drive";
import { startFakeGoogle } from "../fake-google";

let g: Awaited<ReturnType<typeof startFakeGoogle>>;
const client = { clientId: "id", clientSecret: "secret", redirectUri: "http://localhost/cb" };

beforeAll(async () => {
  g = await startFakeGoogle();
  Object.assign(process.env, { GOOGLE_OAUTH_BASE_URL: g.url, GOOGLE_API_BASE_URL: g.url });
});
afterAll(() => g.close());

const tempFile = async (bytes: number) => {
  const path = join(await mkdtemp(join(tmpdir(), "drive-")), "class.mp4");
  const data = randomBytes(bytes);
  await writeFile(path, data);
  return { path, data };
};

describe("folders", () => {
  it("makes a folder, keeps it while it exists, and makes a new one after it was binned", async () => {
    const root = await ensureFolder("at-1", null, "Course-manager", null);
    const course = await ensureFolder("at-1", null, "CS2010 Data Structures", root);
    expect(g.files.get(course)).toMatchObject({ name: "CS2010 Data Structures", parents: [root] });
    expect(await ensureFolder("at-1", course, "CS2010 Data Structures", root)).toBe(course);
    g.files.get(course)!.trashed = true;
    const again = await ensureFolder("at-1", course, "CS2010 Data Structures", root);
    expect(again).not.toBe(course);
    expect(await ensureFolder("at-1", "gone", "X", root)).not.toBe("gone");
  });
});

describe("the resumable upload", () => {
  it("uploads a 20 MB file in chunks, byte for byte", async () => {
    const { path, data } = await tempFile(20 * 1024 * 1024 + 123);
    const up = await uploadFile("at-1", "folder", "CS2010 2026-12-04 08-00 lecture.mp4", "video/mp4", path);
    expect(up).toMatchObject({ webViewLink: expect.stringContaining(up.id), size: data.length });
    expect(g.files.get(up.id)).toMatchObject({ name: "CS2010 2026-12-04 08-00 lecture.mp4", parents: ["folder"] });
    expect(g.files.get(up.id)!.data!.equals(data)).toBe(true);
  });

  it("carries on from what Drive received after a chunk fails part-way", async () => {
    const { path, data } = await tempFile(9 * 1024 * 1024);
    g.state.failNextChunk = true;
    const up = await uploadFile("at-1", "folder", "a.mp4", "video/mp4", path, { waitMs: 1 });
    expect(g.files.get(up.id)!.data!.equals(data)).toBe(true);
  });
});

describe("the connection", () => {
  it("refreshes until revoked, then reports it disconnected", async () => {
    expect(await accessToken(client, "rt-live")).toMatch(/^at-/);
    expect(await revoke("rt-live")).toBe(true);
    await expect(accessToken(client, "rt-live")).rejects.toBeInstanceOf(DriveDisconnected);
  });

  it("treats Google being down as an error, not a disconnection", async () => {
    g.state.tokenEndpointDown = true;
    const err = await accessToken(client, "rt-other").catch((e) => e);
    g.state.tokenEndpointDown = false;
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(DriveDisconnected);
  });
});
