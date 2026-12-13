// Downloading and decrypting a file encrypted as WhatsApp does, with Baileys' keys (#119); only the network is faked.
import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { getMediaKeys, type WAMessage, type WASocket } from "baileys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloader } from "../../src/worker/files/download";

const mediaKey = randomBytes(32);
const plain = randomBytes(300_000);
const asked: string[] = [];

beforeEach(async () => {
  const { iv, cipherKey, macKey } = await getMediaKeys(mediaKey, "document");
  const c = createCipheriv("aes-256-cbc", cipherKey, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  const encrypted = Buffer.concat([body, createHmac("sha256", macKey!).update(iv).update(body).digest().subarray(0, 10)]);
  asked.length = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    const path = new URL(url).pathname;
    return path === "/ok" ? new Response(encrypted) : new Response(null, { status: path === "/expired" ? 410 : 500 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const media = (directPath: string) => ({ key: { remoteJid: "1@g.us", id: "F1", participant: "2@s.whatsapp.net" }, directPath, mediaKey: mediaKey.toString("base64") });
const socket = (updateMediaMessage = vi.fn()) => ({ updateMediaMessage }) as unknown as WASocket;
/** The sender's phone answering a re-upload request with a new path (and an address we must not follow). */
const reupload = (directPath: string) =>
  vi.fn(async (m: WAMessage) => {
    Object.assign(m.message!.documentMessage!, { directPath, url: "https://evil.example/x" });
    return m;
  });

describe("downloading a file from WhatsApp", () => {
  it("gives back the decrypted bytes, from WhatsApp's own server", async () => {
    expect(Buffer.from(await downloader(socket())(media("/ok"), plain.length)).equals(plain)).toBe(true);
    expect(asked).toEqual(["https://mmg.whatsapp.net/ok"]);
  });

  it("asks the sender's phone to upload an expired file again, then downloads it from WhatsApp's server", async () => {
    const again = reupload("/ok");
    expect(Buffer.from(await downloader(socket(again))(media("/expired"), plain.length)).equals(plain)).toBe(true);
    expect(again).toHaveBeenCalledOnce();
    expect(again.mock.calls[0]![0].key).toEqual({ remoteJid: "1@g.us", id: "F1", participant: "2@s.whatsapp.net" });
    expect(asked).toEqual(["https://mmg.whatsapp.net/expired", "https://mmg.whatsapp.net/ok"]);
  });

  it("refuses a path that would lead to another server, also after a re-upload", async () => {
    await expect(downloader(socket())(media("@evil.example/ok"), plain.length)).rejects.toThrow("bad file path");
    await expect(downloader(socket())(media(".evil.example/ok"), plain.length)).rejects.toThrow("bad file path");
    expect(asked).toEqual([]);
    await expect(downloader(socket(reupload("@evil.example/ok")))(media("/expired"), plain.length)).rejects.toThrow("bad file path");
    expect(asked).toEqual(["https://mmg.whatsapp.net/expired"]);
  });

  it("fails cleanly when the connection drops part-way, and stops the request when the file is too big", async () => {
    let cancelled = false;
    const body = (end: "drop" | "endless") =>
      new ReadableStream<Uint8Array>({
        pull(c) {
          if (end === "drop" && asked.length++ > 2) return c.error(new TypeError("terminated"));
          c.enqueue(new Uint8Array(64 * 1024));
        },
        cancel: () => void (cancelled = true),
      });
    vi.stubGlobal("fetch", async () => new Response(body("drop")));
    await expect(downloader(socket())(media("/ok"), 1_000_000)).rejects.toThrow("download failed");
    vi.stubGlobal("fetch", async () => new Response(body("endless")));
    await expect(downloader(socket())(media("/ok"), 1000)).rejects.toThrow("bigger than WhatsApp said");
    expect(cancelled).toBe(true);
  });

  it("fails on a server error, and on a file bigger than WhatsApp said", async () => {
    await expect(downloader(socket())(media("/broken"), plain.length)).rejects.toThrow(/^WhatsApp answered 500$/); // no address: errors are logged
    await expect(downloader(socket())(media("/ok"), 1000)).rejects.toThrow("bigger than WhatsApp said");
  });
});
