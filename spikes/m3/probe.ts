// M3 test run (#118): the worker's WhatsApp loop, unchanged, plus a probe that downloads every PDF or Office document
// posted in a linked group and reports what happened. Run it INSTEAD of the worker (it takes the same lock), so
// messages are still ingested and nothing is lost. It writes no files and no Blob; it logs names, sizes and timings,
// never contents. Stop it with Ctrl-C, then start the worker again (docs/m3-test-run.md).
import { createHash } from "node:crypto";
import { downloadMediaMessage, normalizeMessageContent, type WAMessage, type WASocket } from "baileys";
import { Client } from "pg";
import pino from "pino";
import { loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { Ingest } from "@/worker/whatsapp/ingest";
import { WhatsAppLink } from "@/worker/whatsapp/link";

const out = (msg: string, extra: object = {}) => console.log(JSON.stringify({ ts: new Date().toISOString(), msg, ...extra }));

const lock = new Client({ connectionString: process.env.DATABASE_URL });
await lock.connect();
if (!(await lock.query("select pg_try_advisory_lock(hashtext('course-manager-worker')) as ok")).rows[0]?.ok) {
  out("the worker is still running: stop it first");
  process.exit(1);
}

const [student] = await db.select({ id: user.id }).from(user);
const key = loadKey();
let link: WhatsAppLink;
const sock = () => (link as unknown as { sock: WASocket | null }).sock;

class ProbeIngest extends Ingest {
  override async handle(event: "messages.upsert" | "messages.update" | "messages.delete", payload: unknown) {
    await super.handle(event, payload); // the real intake first, exactly as the worker does
    if (event !== "messages.upsert") return;
    for (const m of (payload as { messages: WAMessage[] }).messages) {
      const content = normalizeMessageContent(m.message);
      const image = content?.imageMessage;
      if (image && !m.key.fromMe && !this.shouldIgnoreJid(m.key.remoteJid!)) out("image (not saved in M3)", { mimetype: image.mimetype, bytes: Number(image.fileLength ?? 0) });
      const doc = content?.documentMessage;
      if (!doc || m.key.fromMe || this.shouldIgnoreJid(m.key.remoteJid!)) continue;
      void probe(m, doc); // in the background, so intake never waits on a download
    }
  }
}

let peakRss = 0;
setInterval(() => (peakRss = Math.max(peakRss, process.memoryUsage().rss)), 200).unref();

async function probe(m: WAMessage, doc: NonNullable<ReturnType<typeof normalizeMessageContent>>["documentMessage"] & object) {
  const sentAt = Number(m.messageTimestamp ?? 0);
  const info = { fileName: doc.fileName, mimetype: doc.mimetype, declaredBytes: Number(doc.fileLength ?? 0), ageHours: Math.round((Date.now() / 1000 - sentAt) / 360) / 10 };
  const started = Date.now();
  let reuploaded = false;
  try {
    const stream = await downloadMediaMessage(m, "stream", {}, {
      logger: pino({ level: "error" }),
      reuploadRequest: (msg) => ((reuploaded = true), sock()!.updateMediaMessage(msg)),
    });
    const hash = createHash("sha256");
    let bytes = 0;
    let first = "";
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      if (!first) first = chunk.subarray(0, 8).toString("hex");
      hash.update(chunk);
      bytes += chunk.length;
    }
    const shaMatches = !!doc.fileSha256 && Buffer.from(doc.fileSha256).equals(hash.digest());
    out("downloaded", { ...info, bytes, sizeMatches: bytes === info.declaredBytes, shaMatches, firstBytes: first, ms: Date.now() - started, reuploaded, peakRssMb: Math.round(peakRss / 1048576) });
  } catch (e) {
    out("download failed", { ...info, ms: Date.now() - started, reuploaded, error: (e as Error).message });
  }
}

const ingest = new ProbeIngest(student!.id, key);
await ingest.reloadGroups();
link = new WhatsAppLink(student!.id, key, ingest);
await link.start();
out("probe running: post files in a linked group; Ctrl-C to stop");
const stopProbe = async () => {
  link.stop();
  await lock.end();
  out("stopped", { peakRssMb: Math.round(peakRss / 1048576) });
  process.exit(0);
};
process.on("SIGINT", stopProbe);
process.on("SIGTERM", stopProbe);
