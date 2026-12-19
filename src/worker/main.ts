// The worker (design §8): takes the single-instance lock, then starts its loops independently: the scheduler,
// the WhatsApp Link with its request poller, and (#12) the AI processor. A failed startup check stops only its loop.
import { Client } from "pg";
import { loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { recordHealth } from "@/server/data/health";
import { user, waSession } from "@/server/db/schema";
import { resetStale } from "./ai/batcher";
import { startAiLoop } from "./ai/loop";
import { getWorkerNimConfig } from "@/server/data/nim";
import { checkModel, nimClient } from "./ai/nim-client";
import { workerStorage } from "@/server/files/blob";
import { startFileSaver } from "./files/saver";
import { startPoller } from "./poller";
import { raiseAlert } from "./scheduler/alerts";
import { recordSchedulerHealth, tick } from "./scheduler/tick";
import { safeMessage } from "@/server/log";
import { Ingest } from "./whatsapp/ingest";
import { WhatsAppLink } from "./whatsapp/link";

const log = (level: string, msg: string, extra: object = {}) => console.log(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...extra }));

// A dedicated connection, outside any pool, holds the lock for the process's life: WhatsApp drops one of two connections.
const lock = new Client({ connectionString: process.env.DATABASE_URL });
await lock.connect();
const { rows } = await lock.query("select pg_try_advisory_lock(hashtext('course-manager-worker')) as ok");
if (!rows[0]?.ok) {
  log("error", "another worker holds the lock; exiting");
  process.exit(1);
}
// Losing the lock connection, by error or a clean close, means another worker could start: stop at once.
const lockLost = (reason: string) => {
  log("error", "lock connection lost; exiting so Compose restarts the worker", { reason });
  process.exit(1);
};
lock.on("error", (e) => lockLost(e.message));
lock.on("end", () => lockLost("connection closed"));
log("info", "worker started");
// A deploy stops the worker mid-batch; with the lock held nothing else is processing, so those rows go back now, not after 25 minutes.
await resetStale(new Date(), 0);

let whatsapp: WhatsAppLink | null = null;
const stop = async () => {
  await whatsapp?.stop();
  lock.removeAllListeners("end");
  await lock.end();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

// Scheduler loop. Its startup check is the Resend key; without it the loop waits and re-checks every 5 minutes,
// and the other loops (later) keep running (design §8).
function startScheduler() {
  if (!process.env.RESEND_API_KEY) {
    log("error", "scheduler not started: RESEND_API_KEY is not set; checking again in 5 minutes");
    void recordSchedulerHealth("RESEND_API_KEY is not set").catch(() => {});
    setTimeout(startScheduler, 5 * 60_000);
    return;
  }
  log("info", "scheduler started");
  const run = () => tick().catch((e) => log("error", "tick failed", { error: safeMessage(e) }));
  void run();
  setInterval(run, 60_000);
}
startScheduler();

// WhatsApp loop. Startup check: the encryption key loads and there is exactly one Student (v1, design file 58).
async function startWhatsApp() {
  try {
    const key = loadKey();
    const students = await db.select({ id: user.id }).from(user);
    if (students.length !== 1) throw new Error(`expected exactly one Student, found ${students.length}`);
    const studentId = students[0]!.id;
    await db.insert(waSession).values({ studentId }).onConflictDoNothing();
    const ingest = new Ingest(studentId, key);
    await ingest.reloadGroups();
    whatsapp = new WhatsAppLink(studentId, key, ingest);
    await whatsapp.start();
    await startPoller(studentId, whatsapp, ingest);
    const storage = workerStorage();
    if (storage) startFileSaver(studentId, { key, storage, download: () => whatsapp?.downloader() ?? null });
    else log("warn", "file saver not started: ATTACHMENTS_WORKER_SAS is not set; files from groups wait");
    log("info", "whatsapp loop started");
  } catch (e) {
    const detail = (e as Error).message;
    log("error", "whatsapp loop not started; checking again in 5 minutes", { error: detail });
    const now = new Date();
    await recordHealth("wa_socket", false, detail, now).catch(() => {});
    const students = await db.select({ id: user.id }).from(user).catch(() => []);
    if (students.length === 1) await raiseAlert(students[0]!.id, "whatsapp_not_started", { error: detail }, now).catch(() => {});
    setTimeout(startWhatsApp, 5 * 60_000);
  }
}
void startWhatsApp();

// AI loop (ai/loop.ts): a refused key or a missing model stops only it, alerts, and re-checks every 5 minutes.
try {
  const key = loadKey();
  // The Student's saved key and model (Settings, #81), else the server's; read fresh each tick.
  startAiLoop({
    key,
    client: async () => {
      const c = await getWorkerNimConfig();
      return nimClient(c.model, c.apiKey, c.base);
    },
    check: async () => {
      const c = await getWorkerNimConfig();
      await checkModel(c.model, c.apiKey, c.base);
    },
  });
} catch (e) {
  log("error", "ai loop not started: the encryption key doesn't load", { error: (e as Error).message });
}
