// A PDF or Office file posted in a Course Group, taken in and saved by the real worker code with a fake download (#119).
// Usage: tsx e2e/support/seed-wa-file.ts <email> <courseId> <file name>
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { loadKey } from "@/server/crypto";
import { db, pool } from "@/server/db/client";
import { user, waGroup } from "@/server/db/schema";
import { workerStorage } from "@/server/files/blob";
import { kindOf } from "@/server/files/rules";
import { workerSas } from "../../tests/test-db";
import { saveNext } from "../../src/worker/files/saver";
import { Ingest } from "../../src/worker/whatsapp/ingest";

const [email, courseId, fileName] = process.argv.slice(2) as [string, string, string];
const key = loadKey();
const [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
const jid = `${courseId}@g.us`;
await db.insert(waGroup).values({ studentId: u!.id, waJid: jid, subject: "Course group", linkedCourseId: courseId }).onConflictDoNothing();
const ingest = new Ingest(u!.id, key);
await ingest.reloadGroups();
const bytes = new Uint8Array([...kindOf(fileName)!.magic, ...Buffer.from(`\n${fileName}`)]) as Uint8Array<ArrayBuffer>;
await ingest.handle("messages.upsert", {
  type: "notify",
  messages: [{ key: { remoteJid: jid, id: `${fileName}-${Date.now()}`, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: "Dr. Perera", message: { documentMessage: { fileName, fileLength: bytes.length, mediaKey: new Uint8Array([1]), fileSha256: createHash("sha256").update(bytes).digest(), directPath: "/x" } } }],
});
const result = await saveNext(u!.id, { key, storage: workerStorage({ ...process.env, ATTACHMENTS_WORKER_SAS: workerSas() })!, download: async () => bytes });
await pool.end();
if (result !== "saved") throw new Error(`not saved: ${result}`);
