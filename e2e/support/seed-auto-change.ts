// Makes a real Auto Change for end-to-end tests: a message in a linked group, processed by the real AI batch with a
// fake AI that creates one Assignment. Usage: tsx e2e/support/seed-auto-change.ts <email> <courseId> <title> <dueDate> [mode]
// Mode "missed": the AI calls the message possibly missed (no Practical Course). Mode "unknown": `title` is an
// Unknown Course, with one proposed Assignment (#14). Mode "batch": one message, two Assignments (`title` A and B, #22).
// Mode "file": the same two, from a PDF named `title`.pdf posted in the Class Group, read by the real reader (#134).
// Mode "again": no new message; the worker reads what the Student asked to have read again, now due on `dueDate` (#147).
// Mode "timetable": such a PDF with one weekly lecture, Wednesday 13:30 to 15:30 (#137).
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { loadKey } from "@/server/crypto";
import { db, pool } from "@/server/db/client";
import { course, semester, user, waGroup } from "@/server/db/schema";
import { workerStorage } from "@/server/files/blob";
import { aiTick } from "../../src/worker/ai/batcher";
import { saveNext } from "../../src/worker/files/saver";
import { Ingest } from "../../src/worker/whatsapp/ingest";
import { makePdf } from "../../tests/fixtures/pdf";
import { workerSas } from "../../tests/test-db";

const [email, courseId, title, dueDate, mode = "create"] = process.argv.slice(2) as [string, string, string, string, string?];
const key = loadKey();
const [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
// The AI only sees the current Semester's Courses, so make this Course's Semester current.
const [c] = await db.select({ semesterId: course.semesterId }).from(course).where(eq(course.id, courseId));
await db.update(semester).set({ isCurrent: false }).where(eq(semester.studentId, u!.id));
await db.update(semester).set({ isCurrent: true }).where(eq(semester.id, c!.semesterId));
const code = (await db.select({ code: course.code }).from(course).where(eq(course.id, courseId)))[0]!.code;
const inFile = mode === "file" || mode === "timetable";
const row = `Wednesday  13:30 - 15:30  ${code}  Hall B`;
const jid = `${inFile ? c!.semesterId : courseId}@g.us`;
await db.insert(waGroup).values({ studentId: u!.id, waJid: jid, ...(inFile ? { subject: "Class group", linkedSemesterId: c!.semesterId } : { subject: "Course group", linkedCourseId: courseId }) }).onConflictDoNothing();
if (inFile) await db.update(user).set({ readClassFiles: true }).where(eq(user.id, u!.id));
const pdf = makePdf([mode === "timetable" ? [{ x: 50, y: 800, text: row }] : [{ x: 50, y: 800, text: `${code}  ${dueDate}` }, { x: 50, y: 780, text: `ZZ9999  ${dueDate}` }]]) as Uint8Array<ArrayBuffer>;
const document = { fileName: `${title}.pdf`, fileLength: pdf.length, mediaKey: new Uint8Array([1]), fileSha256: createHash("sha256").update(pdf).digest(), directPath: "/x" };
const ingest = new Ingest(u!.id, key);
await ingest.reloadGroups();
if (mode !== "again") await ingest.handle("messages.upsert", {
  type: "notify",
  messages: [{ key: { remoteJid: jid, id: `${title}-${Date.now()}`, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000) + 2, pushName: "Kasun", message: inFile ? { documentMessage: document } : { conversation: `${title} due ${dueDate}` } }],
});
if (inFile) {
  const result = await saveNext(u!.id, { key, storage: workerStorage({ ...process.env, ATTACHMENTS_WORKER_SAS: workerSas() })!, download: async () => pdf });
  if (result !== "saved") throw new Error(`not saved: ${result}`);
}
await aiTick(
  {
    model: "fake/e2e",
    complete: async (chat) => {
      const ctx = JSON.parse(chat[1]!.content) as { messages: { id: string }[] };
      const ids = ctx.messages.map((m) => m.id);
      const assignment = { op: "create_assignment", courseId, title, dueDate, sourceMessageIds: ids };
      const reply =
        mode === "missed"
          ? { messages: ids.map((id) => ({ id, decision: "possibly_missed", reason: `${code} has no Practical Course` })), operations: [], unknownCourses: [] }
          : mode === "timetable"
            ? { messages: ids.map((id) => ({ id, decision: "applied", reason: "e2e" })), operations: [{ op: "set_weekly_classes", courseId, kind: "lecture", classes: [{ quote: [row], weekday: 3, start: "13:30", end: "15:30", location: "Hall B" }], sourceMessageIds: ids }], unknownCourses: [] }
          : mode === "batch" || inFile
            ? { messages: ids.map((id) => ({ id, decision: "applied", reason: "e2e" })), operations: [{ ...assignment, title: `${title} A` }, { ...assignment, title: `${title} B` }], unknownCourses: [] }
          : mode === "unknown"
            ? { messages: ids.map((id) => ({ id, decision: "unknown_course", reason: "e2e" })), operations: [], unknownCourses: [{ name: title, messageIds: ids, proposedOperations: [{ ...assignment, courseId: null, title: `${title} essay` }] }] }
            : { messages: ids.map((id) => ({ id, decision: "applied", reason: "e2e" })), operations: [assignment], unknownCourses: [] };
      return { content: JSON.stringify(reply), inputTokens: 1, outputTokens: 1 };
    },
  },
  key,
  new Date(Date.now() + 3 * 60_000),
);
await pool.end();
