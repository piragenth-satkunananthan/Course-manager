// Seam: a PDF posted in the Class Group (M4, #134), from the WhatsApp event to the changes in the Activity Log, against
// Postgres and Azurite, with a fake download and a fake AI. The PDFs are real and go through the real reader.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as accountDelete from "@/app/api/v1/account/delete/route";
import * as activity from "@/app/api/v1/activity/route";
import * as batchUndo from "@/app/api/v1/ai-batches/[id]/undo/route";
import * as classFile from "@/app/api/v1/class-files/[id]/file/route";
import * as exams from "@/app/api/v1/exams/route";
import * as courses from "@/app/api/v1/courses/route";
import * as settings from "@/app/api/v1/settings/route";
import * as semesterArchive from "@/app/api/v1/semesters/[id]/archive/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { decrypt, loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { blobConfig, firstBytes, workerStorage } from "@/server/files/blob";
import { saveNext } from "../../src/worker/files/saver";
import type { AiContext } from "@/server/ai/context";
import { aiTick, readyGroups } from "../../src/worker/ai/batcher";
import { type AiClient, AiRetryableError } from "../../src/worker/ai/nim-client";
import { Ingest } from "../../src/worker/whatsapp/ingest";
import { makePdf } from "../fixtures/pdf";
import { AZURITE_ENV, workerSas } from "../test-db";
import { storageUsed } from "@/server/data/attachments";
import { client, PASSWORD, resetData, seedStudent } from "./api";

const COURSE_GROUP = "120363000000000001@g.us";
const CLASS_GROUP = "120363000000000002@g.us";
const key = loadKey();
const storage = workerStorage({ ...process.env, ...AZURITE_ENV, ATTACHMENTS_WORKER_SAS: workerSas() })!;
const minutes = (n: number) => new Date(Date.now() + n * 60_000);
const timetable = makePdf([[
  { x: 50, y: 800, text: "CS2010" }, { x: 150, y: 800, text: "Data Structures" }, { x: 330, y: 800, text: "2026-12-14" }, { x: 430, y: 800, text: "09:00" },
]]) as Uint8Array<ArrayBuffer>;

let ingest: Ingest;
let a: ReturnType<typeof client>;
let studentId: string;
let semesterId: string;
let courseId: string;
const post = (id: string, o: { group?: string; name?: string; caption?: string; fromMe?: boolean; bytes?: Uint8Array } = {}) => {
  const bytes = o.bytes ?? timetable;
  return ingest.handle("messages.upsert", {
    type: "notify",
    messages: [{
      key: { remoteJid: o.group ?? CLASS_GROUP, id, fromMe: o.fromMe ?? false, participant: "94770000001@s.whatsapp.net" }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: "Kavin",
      message: { documentMessage: { fileName: o.name ?? "exam timetable.pdf", fileLength: bytes.length, mediaKey: new Uint8Array([9, 9, 9]), fileSha256: createHash("sha256").update(bytes).digest(), directPath: `/v/${id}`, caption: o.caption } },
    }],
  });
};
const reading = (on: boolean) => pool.query(`update "user" set read_class_files = $2 where id = $1`, [studentId, on]);
const files = async () => (await pool.query("select id, course_id, status, read_status, truncated, text_enc from wa_file order by created_at")).rows;
const save = (bytes: Uint8Array = timetable) => saveNext(studentId, { key, storage, download: vi.fn(async () => bytes as Uint8Array<ArrayBuffer>) });
/** Is the group's message ready for the AI by itself at that time? */
const ready = async (at: Date) => (await readyGroups(at)).length === 1;

beforeEach(async () => {
  await resetData();
  const me = await seedStudent("a@example.com");
  studentId = me.id;
  a = client(me.cookie);
  semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
  await pool.query(
    "insert into wa_group (student_id, wa_jid, subject, linked_course_id, linked_semester_id) values ($1, $2, 'CS2010', $3, null), ($1, $4, 'Batch', null, $5)",
    [studentId, COURSE_GROUP, courseId, CLASS_GROUP, semesterId],
  );
  await reading(true);
  ingest = new Ingest(studentId, key);
  await ingest.reloadGroups();
});

describe("which files are read", () => {
  it("a PDF from someone else in the Class Group, once", async () => {
    await post("F1");
    await post("F1"); // delivered again
    await post("F2", { fromMe: true });
    await post("F3", { name: "marks.xlsx" }); // Office files come in #135
    expect(await files()).toMatchObject([{ course_id: null, status: "pending", read_status: "waiting" }]);
  });

  it("follows the switch in Settings", async () => {
    await reading(false);
    expect((await a(settings.GET, "GET", "/settings")).json).toMatchObject({ readClassFiles: false });
    expect((await a(settings.PATCH, "PATCH", "/settings", { body: { readClassFiles: "yes" } })).status).toBe(400);
    expect((await a(settings.PATCH, "PATCH", "/settings", { body: { readClassFiles: true } })).json).toMatchObject({ readClassFiles: true, autoChangesPaused: false });
    await post("F1");
    expect(await files()).toHaveLength(1);
  });

  it("none while reading is off, which is how it starts", async () => {
    expect((await pool.query("select column_default from information_schema.columns where table_name = 'user' and column_name = 'read_class_files'")).rows).toEqual([{ column_default: "false" }]);
    await reading(false);
    await post("F1", { caption: "Exam on Monday" });
    expect(await files()).toEqual([]);
    expect(await ready(minutes(6))).toBe(true); // an ordinary message
  });

  it("a Course Group's file is saved, never read", async () => {
    await post("F1", { group: COURSE_GROUP });
    expect(await save()).toBe("saved");
    expect(await files()).toMatchObject([{ status: "saved", read_status: null, text_enc: null }]);
  });
});

describe("reading", () => {
  it("stores the file, and its text encrypted", async () => {
    await post("F1");
    expect(await save()).toBe("saved");
    const [f] = await files();
    expect(f).toMatchObject({ status: "saved", read_status: "read", truncated: false });
    expect(f.text_enc.toString("latin1")).not.toContain("CS2010");
    expect(decrypt(f.text_enc, key)).toMatch(/^CS2010 +Data Structures +2026-12-14 +09:00$/);
    expect(await firstBytes(blobConfig(), `${studentId}/${f.id}`)).toMatchObject({ size: timetable.length });
    expect((await pool.query("select count(*)::int as n from attachment")).rows[0].n).toBe(0); // no Note
  });

  it("never logs the file's name or text", async () => {
    const lines: string[] = [];
    const spies = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...x) => void lines.push(x.join(" "))));
    await post("F1");
    await save();
    await post("F2", { bytes: new Uint8Array(Buffer.from("%PDF-1.4 CS2010 damaged")) });
    await save(new Uint8Array(Buffer.from("%PDF-1.4 CS2010 damaged")));
    spies.forEach((s) => s.mockRestore());
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toMatch(/CS2010|timetable/);
  });

  it.each([["a scan", makePdf([[]]), "no_text"], ["a damaged file", new Uint8Array(Buffer.from("%PDF-1.4 nonsense")), "failed"]])("says it couldn't read %s, and keeps it", async (_, bytes, status) => {
    await post("F1", { bytes });
    expect(await save(bytes)).toBe("saved");
    expect(await files()).toMatchObject([{ status: "saved", read_status: status, text_enc: null }]);
    expect((await pool.query("select kind, payload->>'fileName' as name from activity_event")).rows).toEqual([{ kind: "file_unread", name: "exam timetable.pdf" }]);
  });

  it("stops when reading is switched off before the file is downloaded", async () => {
    await post("F1", { caption: "Exam on Monday" });
    await reading(false);
    const download = vi.fn();
    expect(await saveNext(studentId, { key, storage, download })).toBe("skipped");
    expect(download).not.toHaveBeenCalled();
    expect(await ready(minutes(6))).toBe(true);
  });
});

describe("keeping and erasing", () => {
  const stored = async (id: string) => (await firstBytes(blobConfig(), `${studentId}/${id}`)) !== null;
  const archive = () => a(semesterArchive.POST, "POST", `/semesters/${semesterId}/archive`, { params: { id: semesterId } });

  it("counts towards the 3 GB of files", async () => {
    await post("F1");
    await save();
    expect(await storageUsed(studentId)).toBe(timetable.length);
    await pool.query("update wa_file set size_bytes = 2000000000");
    await pool.query("insert into inbox_message (student_id, wa_group_id, wa_message_id, kind, sent_at) select $1, id, 'big', 'other', now() from wa_group where wa_jid = $2", [studentId, CLASS_GROUP]);
    await pool.query("insert into wa_file (student_id, inbox_message_id, file_name, size_bytes, sha256, status, read_status) select $1, id, 'big.pdf', 1221225472, 'x', 'saved', 'read' from inbox_message where wa_message_id = 'big'", [studentId]);
    await post("F2");
    expect(await save()).toBe("full");
  });

  it("erases the file and its text with the account", async () => {
    await post("F1");
    await save();
    const [f] = await files();
    expect(await stored(f.id)).toBe(true);
    expect((await a(accountDelete.POST, "POST", "/account/delete", { body: { password: PASSWORD } })).status).toBeLessThan(300);
    expect(await stored(f.id)).toBe(false);
  }, 15_000); // hashes the password twice, so it is slow on a busy machine

  it("erases both when the Semester is archived; the changes it made stay", async () => {
    await post("F1");
    await save();
    const [f] = await files();
    expect((await archive()).status).toBe(200);
    expect(await stored(f.id)).toBe(false);
    expect(await files()).toMatchObject([{ status: "skipped", text_enc: null }]);
    expect((await a(classFile.GET, "GET", `/class-files/${f.id}/file`, { params: { id: f.id } })).status).toBe(404);
    expect(await storageUsed(studentId)).toBe(0);
  });

  it("keeps track of a file whose message is deleted before it is saved, so nothing is left in storage", async () => {
    await post("F1");
    expect(await saveNext(studentId, { key, storage, download: async () => {
      await ingest.handle("messages.delete", { keys: [{ remoteJid: CLASS_GROUP, id: "F1", fromMe: false }] });
      return timetable;
    } })).toBe("skipped");
    const [f] = await files();
    expect(f).toMatchObject({ status: "skipped", text_enc: null });
    expect(await stored(f.id)).toBe(false);
  });

  it("stores nothing when the Semester is archived during the download", async () => {
    await post("F1");
    expect(await saveNext(studentId, { key, storage, download: async () => (await archive(), timetable) })).toBe("skipped");
    const [f] = await files();
    expect(f?.text_enc ?? null).toBeNull();
    if (f) expect(await stored(f.id)).toBe(false);
  });

  it("stores nothing when reading is switched off during the download", async () => {
    await post("F1");
    expect(await saveNext(studentId, { key, storage, download: async () => (await reading(false), timetable) })).toBe("skipped");
    const [f] = await files();
    expect(f).toMatchObject({ status: "skipped", text_enc: null });
    expect(await stored(f.id)).toBe(false);
  });
});

describe("the caption", () => {
  it("waits for its file, at most 15 minutes, then is read alone", async () => {
    await post("F1", { caption: "Final exam timetable" });
    expect(await ready(minutes(14))).toBe(false);
    expect(await ready(minutes(16))).toBe(true);
  });

  it("stops waiting as soon as the file can't be read", async () => {
    const scan = makePdf([[]]);
    await post("F1", { caption: "Report due Friday", bytes: scan });
    await save(scan);
    expect(await ready(minutes(6))).toBe(true);
  });

  it("doesn't hold back the group's other messages", async () => {
    await post("F1", { caption: "Final exam timetable" });
    await ingest.handle("messages.upsert", { type: "notify", messages: [{ key: { remoteJid: CLASS_GROUP, id: "T1", fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: "K", message: { conversation: "Lab report due Friday" } }] });
    expect(await ready(minutes(6))).toBe(true);
  });
});

describe("the AI's turn", () => {
  let seen: AiContext[];
  beforeEach(() => void (seen = []));
  /** A fake AI that answers each call with these operations, from the batch's only message. */
  const ai = (reply: (ctx: AiContext) => { operations?: object[]; decision?: string; unknownCourses?: object[] }): AiClient => ({
    model: "fake/model",
    complete: async (chat) => {
      const ctx = JSON.parse(chat[1]!.content) as AiContext;
      seen.push(ctx);
      const { operations = [], decision = "applied", unknownCourses = [] } = reply(ctx);
      return { content: JSON.stringify({ messages: ctx.messages.map((m) => ({ id: m.id, decision, reason: "t" })), operations: operations.map((o) => ({ ...o, sourceMessageIds: [ctx.messages[0]!.id] })), unknownCourses }), inputTokens: 1, outputTokens: 1 };
    },
  });
  const exam = (title: string, date = "2026-12-14") => ({ op: "create_exam", courseId, title, date, startTime: "09:00" });
  const examTitles = async () => ((await a(exams.GET, "GET", "/exams")).json as { title: string }[]).map((e) => e.title).sort();
  const log = async (filter?: string) => (await a(activity.GET, "GET", "/activity", { query: filter ? { filter } : {} })).json.items;
  const fileEntry = async () => (await log()).find((i: { type: string }) => i.type === "class_file");

  it("reads the file with its caption in one batch of its own, straight away", async () => {
    await post("F1", { caption: "Final exam timetable" });
    await ingest.handle("messages.upsert", { type: "notify", messages: [{ key: { remoteJid: CLASS_GROUP, id: "T1", fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: "K", message: { conversation: "hello" } }] });
    await save();
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(1));
    expect(seen).toHaveLength(1); // the group's chat is still quiet-waiting
    expect(seen[0]!.messages).toMatchObject([{ text: "Final exam timetable", file: { name: "exam timetable.pdf", text: expect.stringMatching(/CS2010 +Data Structures/), truncated: false } }]);
    expect(await examTitles()).toEqual(["Final"]);
    await aiTick(ai(() => ({})), key, minutes(20));
    expect(seen).toHaveLength(2);
    expect(seen[1]!.messages).toMatchObject([{ text: "hello" }]); // neither the file nor its caption again
  });

  it("reads a late file by itself, after its caption was read alone", async () => {
    await post("F1", { caption: "Final exam timetable" });
    await aiTick(ai(() => ({ decision: "ignored" })), key, minutes(16));
    await save();
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(17));
    expect(seen.map((c) => c.messages.map((m) => [m.text, !!m.file]))).toEqual([[["Final exam timetable", false]], [["", true]]]);
    expect(await examTitles()).toEqual(["Final"]);
  });

  it("shows one entry per file with its changes, Open file and Undo all", async () => {
    const bytes = makePdf([[{ x: 50, y: 800, text: "CS2010  14 Dec" }, { x: 50, y: 780, text: "SE3010  15 Dec" }, { x: 50, y: 760, text: "SE3020  16 Dec" }]]);
    await post("F1", { bytes });
    await save(bytes);
    await aiTick(ai(() => ({ operations: [exam("Final"), exam("Practical", "2026-12-15")] })), key, minutes(1));
    for (const filter of [undefined, "changes"]) {
      const items = await log(filter);
      expect(items).toMatchObject([{ type: "class_file", fileName: "exam timetable.pdf", otherRows: 2, truncated: false, changes: [{ summary: expect.any(String), canUndo: true }, {}] }]);
    }
    expect(await log("attention")).toEqual([]);

    const entry = await fileEntry();
    const open = await a(classFile.GET, "GET", `/class-files/${entry.fileId}/file`, { params: { id: entry.fileId } });
    expect(open.status).toBe(302);
    const other = client((await seedStudent("b@example.com")).cookie);
    expect((await other(classFile.GET, "GET", `/class-files/${entry.fileId}/file`, { params: { id: entry.fileId } })).status).toBe(404);

    expect((await a(batchUndo.POST, "POST", `/ai-batches/${entry.changes[0].batchId}/undo`, { params: { id: entry.changes[0].batchId } })).json.undone).toHaveLength(2);
    expect(await examTitles()).toEqual([]);
  });

  it("applies up to 40 changes; the rest are Possibly Missed, under the file's name", async () => {
    await post("F1");
    await save();
    await aiTick(ai(() => ({ operations: Array.from({ length: 41 }, (_, i) => exam(`Exam ${i}`)) })), key, minutes(1));
    expect(await examTitles()).toHaveLength(40);
    const attention = await log("attention");
    expect(attention.find((i: { type: string }) => i.type === "possibly_missed")).toMatchObject({ text: 'File: "exam timetable.pdf"' });
    expect(attention.some((i: { kind?: string }) => i.kind === "ai_overflow")).toBe(true);
  });

  it("doesn't record the file's other Courses as Unknown Courses, but still records one named in the caption", async () => {
    await post("F1", { caption: "Also the Graphics report is due Friday" });
    await save();
    const unknown = (name: string) => ({ name, messageIds: [], proposedOperations: [] });
    await aiTick(ai(() => ({ decision: "unknown_course", unknownCourses: [unknown("SE3010"), unknown("Graphics")] })), key, minutes(1));
    expect((await pool.query("select name from unknown_course_mention")).rows).toEqual([{ name: "Graphics" }]);
  });

  it("says a file had nothing to change, quietly", async () => {
    await post("F1");
    await save();
    await aiTick(ai(() => ({ decision: "ignored" })), key, minutes(1));
    expect(await fileEntry()).toMatchObject({ fileName: "exam timetable.pdf", changes: [] });
    expect(await log("attention")).toEqual([]);
  });

  it("keeps both the file and its caption through an AI outage", async () => {
    await post("F1", { caption: "Final exam timetable" });
    await save();
    const down: AiClient = { model: "m", complete: async () => { throw new AiRetryableError("503"); } };
    await aiTick(down, key, minutes(1));
    await aiTick(ai(() => ({})), key, minutes(1.5));
    expect(seen).toEqual([]); // waits its turn
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(3));
    expect(seen.map((c) => c.messages)).toMatchObject([[{ text: "Final exam timetable", file: {} }]]);
    expect(await examTitles()).toEqual(["Final"]);
  });

  it("takes the file up again after a crash in the middle of it", async () => {
    await post("F1");
    await save();
    const crash: AiClient = { model: "m", complete: () => new Promise(() => undefined) };
    void aiTick(crash, key, minutes(1));
    await vi.waitFor(async () => expect((await pool.query("select batch_id from wa_file")).rows[0].batch_id).not.toBeNull());
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(12));
    expect(await examTitles()).toEqual(["Final"]);
  });

  it("says it couldn't read the file when the AI's answer is no good twice", async () => {
    await post("F1");
    await save();
    await aiTick({ model: "m", complete: async () => ({ content: "no", inputTokens: 1, outputTokens: 1 }) }, key, minutes(1));
    expect(await log("attention")).toMatchObject([{ type: "event", kind: "file_unread", payload: { fileName: "exam timetable.pdf" } }]);
    expect(await ready(minutes(30))).toBe(false);
  });

  it("sends nothing to the AI once reading is switched off, changes are paused, or the message was deleted", async () => {
    await post("F1");
    await save();
    const quiet = ai(() => ({}));
    await reading(false);
    await aiTick(quiet, key, minutes(1));
    await reading(true);
    await pool.query(`update "user" set auto_changes_paused = true`);
    await aiTick(quiet, key, minutes(1));
    await pool.query(`update "user" set auto_changes_paused = false`);
    await ingest.handle("messages.delete", { keys: [{ remoteJid: CLASS_GROUP, id: "F1", fromMe: false }] });
    await aiTick(quiet, key, minutes(1));
    expect(seen).toEqual([]);
  });

  it("keeps the file's changes when only its caption is edited", async () => {
    await post("F1", { caption: "Final exam timetabel" });
    await save();
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(1));
    await ingest.handle("messages.update", [{ key: { remoteJid: CLASS_GROUP, id: "F1", fromMe: false }, update: { message: { editedMessage: { message: { conversation: "Final exam timetable" } } }, messageTimestamp: Math.floor(Date.now() / 1000) + 60 } }]);
    await aiTick(ai(() => ({ decision: "ignored" })), key, minutes(10));
    expect(await examTitles()).toEqual(["Final"]);
  });
});
