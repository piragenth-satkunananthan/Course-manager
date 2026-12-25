// Downloads and decrypts one file from WhatsApp into memory (M3, #119). If it has left WhatsApp's servers, the sender's
// phone is asked to upload it again. Not Baileys' downloadMediaMessage: it has no limit on size or on the whole time.
import { createDecipheriv } from "node:crypto";
import { getMediaKeys, type WAMessage, type WASocket } from "baileys";
import type { Download } from "./saver";

const TIMEOUT_MS = 2 * 60_000;
const HOST = "https://mmg.whatsapp.net"; // always: everything else in the pointer comes from the sender
const MAC_BYTES = 10; // after the encrypted file; the saver checks the whole file's SHA-256 instead

/** Errors say what happened, never the file's address: they are logged. */
async function get(directPath: string | null | undefined, mediaKey: Buffer, size: number, signal: AbortSignal, kind: "document" | "image") {
  // Without the leading slash, "@other.host/x" after the host name would lead to another server.
  if (!directPath?.startsWith("/")) throw new Error("bad file path");
  const res = await fetch(`${HOST}${directPath}`, { headers: { origin: "https://web.whatsapp.com" }, redirect: "error", signal }).catch(() => null);
  if (!res?.ok || !res.body) {
    await res?.body?.cancel();
    throw Object.assign(new Error(res ? `WhatsApp answered ${res.status}` : "download failed"), { status: res?.status });
  }
  const { iv, cipherKey } = await getMediaKeys(mediaKey, kind);
  const decipher = createDecipheriv("aes-256-cbc", cipherKey, iv);
  const encrypted = (Math.floor(size / 16) + 1) * 16; // AES-CBC always pads to the next 16 bytes
  const out = new Uint8Array(size);
  let received = 0;
  let written = 0;
  const write = (b: Buffer) => {
    if (written + b.length > size) throw new Error("the file is bigger than WhatsApp said");
    out.set(b, written);
    written += b.length;
  };
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new Error("download failed");
      });
      if (done) break;
      if (received + value.length > encrypted + MAC_BYTES) throw new Error("the file is bigger than WhatsApp said");
      write(decipher.update(value.subarray(0, Math.max(0, encrypted - received))));
      received += value.length;
    }
    if (received < encrypted) throw new Error("the download was cut short");
    write(decipher.final());
    return out.subarray(0, written);
  } finally {
    await reader.cancel().catch(() => undefined); // closes the connection when we stop early
  }
}

/** `size` is WhatsApp's declared size, already at most 20 MB: never more than that is kept or read. */
export const downloader = (sock: WASocket): Download => async (media, size) => {
  const mediaKey = Buffer.from(media.mediaKey, "base64");
  const kind = media.image ? "image" : "document"; // WhatsApp encrypts them differently
  const content = media.image ? "imageMessage" : "documentMessage";
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop.abort();
      reject(new Error("download timed out")); // asking the sender's phone has no limit of its own
    }, TIMEOUT_MS);
  });
  const read = async () => {
    try {
      return await get(media.directPath, mediaKey, size, stop.signal, kind);
    } catch (e) {
      const { status } = e as { status?: number };
      if (status !== 404 && status !== 410) throw e;
      const message = { key: media.key, message: { [content]: { directPath: media.directPath, mediaKey } } } as unknown as WAMessage;
      const again = await sock.updateMediaMessage(message);
      return get(again.message?.[content]?.directPath, mediaKey, size, stop.signal, kind);
    }
  };
  try {
    return await Promise.race([read(), late]);
  } finally {
    clearTimeout(timer);
  }
};
