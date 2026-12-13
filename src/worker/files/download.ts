// Downloads one file from WhatsApp into memory (M3, #119). If it has left WhatsApp's servers, the sender's phone is
// asked to upload it again.
import { downloadMediaMessage, type WAMessage, type WASocket } from "baileys";
import type { Download } from "./saver";

const TIMEOUT_MS = 2 * 60_000;
const HOST = "mmg.whatsapp.net"; // always: everything else in the pointer comes from the sender

type FileStream = NodeJS.ReadableStream & { destroy(): void };
/** Errors say what happened but never carry Baileys' own message: it holds the file's address, and errors are logged. */
const open = async (m: WAMessage) => {
  // Without the leading slash, "@other.host/x" after the host name would lead to another server.
  if (!m.message?.documentMessage?.directPath?.startsWith("/")) throw new Error("bad file path");
  try {
    return (await downloadMediaMessage(m, "stream", { host: HOST })) as unknown as FileStream;
  } catch (e) {
    const boom = e as { data?: { url?: string } | null; output?: { statusCode?: number } } | null;
    const status = boom?.data?.url ? boom.output?.statusCode : undefined; // only a server's answer has the address
    throw Object.assign(new Error(status ? `WhatsApp answered ${status}` : "download failed"), { status });
  }
};

/** `size` is WhatsApp's declared size, already at most 20 MB: exactly that much is kept, and more is refused. */
export const downloader = (sock: WASocket): Download => async (media, size) => {
  const { key, mediaKey, ...pointer } = media;
  const message = { key, message: { documentMessage: { ...pointer, url: null, mediaKey: Buffer.from(mediaKey, "base64") } } } as unknown as WAMessage;
  let timer: NodeJS.Timeout | undefined;
  let stream: FileStream | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("download timed out")), TIMEOUT_MS)));
  const read = async () => {
    stream = await open(message).catch(async (e) => {
      if (e.status !== 404 && e.status !== 410) throw e;
      // Baileys 7.0.0-rc14 has its own re-upload step, but looks for the status in the wrong place and never runs it.
      return open(await sock.updateMediaMessage(message));
    });
    const bytes = new Uint8Array(size);
    let at = 0;
    for await (const chunk of stream as unknown as AsyncIterable<Buffer>) {
      if (at + chunk.length > size) throw new Error("the file is bigger than WhatsApp said");
      bytes.set(chunk, at);
      at += chunk.length;
    }
    return bytes.subarray(0, at);
  };
  const reading = read();
  reading.catch(() => undefined); // if the timeout wins, this one ends later and isn't awaited
  try {
    return await Promise.race([reading, late]);
  } finally {
    clearTimeout(timer);
    stream?.destroy();
  }
};
