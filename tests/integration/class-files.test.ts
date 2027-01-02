// Seam: a PDF, Word or Excel file posted in the Class Group (M4, #134, #135), from the WhatsApp event to the changes in the Activity Log, against
// Postgres and Azurite, with a fake download and a fake AI. The files are real and go through the real reader.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as accountDelete from "@/app/api/v1/account/delete/route";
import * as activity from "@/app/api/v1/activity/route";
import * as batchUndo from "@/app/api/v1/ai-batches/[id]/undo/route";
import * as classFile from "@/app/api/v1/class-files/[id]/file/route";
import * as classFileCourses from "@/app/api/v1/class-files/[id]/courses/route";
import * as classFileDelete from "@/app/api/v1/class-files/[id]/route";
import { exportArchive, exportData } from "@/server/data/export";
import * as exam1 from "@/app/api/v1/exams/[id]/route";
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
import { aiTick, readyGroups, resetAfterRestart } from "../../src/worker/ai/batcher";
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
const stored = async (id: string) => (await firstBytes(blobConfig(), `${studentId}/${id}`)) !== null;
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
    await post("F3", { name: "slides.pptx" });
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

  it.each(["exam-timetable.xlsx", "assessments.docx"])("reads %s", async (name) => {
    const bytes = new Uint8Array(readFileSync(`tests/fixtures/${name}`));
    await post("F1", { name, bytes });
    expect(await save(bytes)).toBe("saved");
    const [f] = await files();
    expect(f).toMatchObject({ status: "saved", read_status: "read", truncated: false });
    expect(decrypt(f.text_enc, key)).toMatch(/^.*CS2010.* \| /m);
  });

  it.each([["an old Excel file", "marks.xls"], ["an old Word file", "notice.doc"], ["a Word file with a password", "notice.docx"]])("says it couldn't read %s, and keeps it", async (_, name) => {
    const bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3]);
    await post("F1", { name, bytes });
    expect(await save(bytes)).toBe("saved");
    expect(await files()).toMatchObject([{ status: "saved", read_status: "failed", text_enc: null }]);
    expect((await pool.query("select kind, payload->>'fileName' as name from activity_event")).rows).toEqual([{ kind: "file_unread", name }]);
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
  const archive = () => a(semesterArchive.POST, "POST", `/semesters/${semesterId}/archive`, { params: { id: semesterId } });

  it("counts towards the 3 GB of files", async () => {
    await post("F1");
    await save();
    expect(await storageUsed(studentId)).toBe(timetable.length);
    await pool.query("update wa_file set size_bytes = 2000000000");
    await pool.query("insert into inbox_message (student_id, wa_group_id, wa_message_id, kind, sent_at) select $1, id, 'big', 'other', now() from wa_group where wa_jid = $2", [studentId, CLASS_GROUP]);
    await pool.query("insert into wa_file (student_id, inbox_message_id, file_name, size_bytes, sha256, status, read_status) select $1, id, 'big.pdf', 1221225472, 'x', 'saved', 'read' from inbox_message where wa_message_id = 'big'", [studentId]);
    const other = makePdf([[{ x: 50, y: 800, text: "another file" }]]) as Uint8Array<ArrayBuffer>;
    await post("F2", { bytes: other });
    expect(await save(other)).toBe("full");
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

describe("repeats, long files and other kinds (#138)", () => {
  const events = async () => (await pool.query("select kind, payload->>'fileName' as name from activity_event order by created_at")).rows;
  const revoke = (id: string) => ingest.handle("messages.delete", { keys: [{ remoteJid: CLASS_GROUP, id, fromMe: false }] });

  it("skips the same file in any Class Group of the Semester, and reads its caption at once", async () => {
    const OTHER = "120363000000000009@g.us";
    await pool.query("insert into wa_group (student_id, wa_jid, subject, linked_semester_id) values ($1, $2, 'Batch 2', $3)", [studentId, OTHER, semesterId]);
    await ingest.reloadGroups();
    await post("F1");
    await post("F2", { group: OTHER, name: "again.pdf", caption: "Timetable again" });
    expect(await files()).toHaveLength(1);
    expect((await readyGroups(minutes(3))).length).toBe(1);
    await save();
    await post("F3");
    await post("F4", { bytes: makePdf([[{ x: 50, y: 800, text: "CS2010 corrected" }]]) });
    expect(await files()).toHaveLength(2); // a corrected version is a new file
  });

  it("reads it again when the first one was deleted for everyone or never arrived, not when the Student erased it", async () => {
    await post("F1");
    await save();
    await revoke("F1");
    await post("F2");
    expect(await files()).toHaveLength(2);
    await pool.query("update wa_file set status = 'failed' where status = 'pending'");
    await post("F3");
    expect(await files()).toHaveLength(3);
    await pool.query("insert into ai_batch (student_id, wa_group_id) select student_id, id from wa_group limit 1");
    await pool.query("update wa_file set status = 'skipped', batch_id = (select id from ai_batch limit 1) where status = 'pending'");
    await post("F4");
    expect(await files()).toHaveLength(3);
  });

  it("lists a file over 20 MB and a photo sent as a file, only while reading is on", async () => {
    const send = (id: string, fileName: string, mimetype: string, fileLength: number) => ingest.handle("messages.upsert", {
      type: "notify",
      messages: [{ key: { remoteJid: CLASS_GROUP, id, fromMe: false, participant: "94770000001@s.whatsapp.net" }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: "K", message: { documentMessage: { fileName, mimetype, fileLength, mediaKey: new Uint8Array([9]), fileSha256: new Uint8Array([1]), directPath: "/v/1" } } }],
    });
    await send("B1", "timetable.pdf", "application/pdf", 21 * 1024 * 1024);
    await send("P1", "timetable.jpg", "image/jpeg", 1000);
    await send("S1", "slides.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", 21 * 1024 * 1024);
    expect(await events()).toEqual([{ kind: "file_too_large", name: "timetable.pdf" }, { kind: "file_unread", name: "timetable.jpg" }]);
    expect(await files()).toEqual([]);
    await reading(false);
    await send("P2", "timetable.jpg", "image/jpeg", 1000);
    expect(await events()).toHaveLength(2);
  });

  it("the Student can delete a file, also one that couldn't be read; nobody else can", async () => {
    const scan = makePdf([[]]) as Uint8Array<ArrayBuffer>;
    await post("F1", { bytes: scan });
    await save(scan);
    const [f] = await files();
    const unread = async () => (await a(activity.GET, "GET", "/activity")).json.items.find((i: { kind?: string }) => i.kind === "file_unread").payload.fileId;
    expect(await unread()).toBe(f.id);
    const del = (who: typeof a) => who(classFileDelete.DELETE, "DELETE", `/class-files/${f.id}`, { params: { id: f.id } });
    expect((await del(client((await seedStudent("b@example.com")).cookie))).status).toBe(404);
    expect(await stored(f.id)).toBe(true);
    expect((await del(a)).status).toBe(204);
    expect(await stored(f.id)).toBe(false);
    expect(await unread()).toBeNull();
    expect(await storageUsed(studentId)).toBe(0);
    expect((await del(a)).status).toBe(404);
  });

  it("Export holds the files, never their text", async () => {
    await post("F1");
    await save();
    const [f] = await files();
    const zip = Buffer.from(await new Response(await exportArchive(studentId)).arrayBuffer()).toString("latin1");
    expect(zip).toContain(`files/${f.id}-exam timetable.pdf`);
    const data = await exportData(studentId);
    expect(data.classFiles).toEqual([{ id: f.id, fileName: "exam timetable.pdf", sizeBytes: timetable.length, createdAt: expect.any(Date) }]);
    expect(JSON.stringify(data)).not.toContain("text_enc");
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

  describe("Courses the Student doesn't have (#256)", () => {
    const list = makePdf([[
      { x: 50, y: 800, text: "ABC30101" }, { x: 150, y: 800, text: "Software Engineering" },
      { x: 50, y: 780, text: "ABC30102" }, { x: 150, y: 780, text: "Computer Networks" },
      { x: 50, y: 760, text: "CS2010" }, { x: 150, y: 760, text: "Data Structures" },
    ]]) as Uint8Array<ArrayBuffer>;
    const found = (id: string, semester = semesterId, who = a) => who(classFileCourses.GET, "GET", `/class-files/${id}/courses`, { params: { id }, query: { semesterId: semester } });
    const add = (id: string, body: object, who = a) => who(classFileCourses.POST, "POST", `/class-files/${id}/courses`, { params: { id }, body });
    const codes = async () => ((await a(courses.GET, "GET", "/courses")).json as { code: string; name: string; colour: string }[]).map((c) => `${c.code} ${c.name} ${c.colour}`);
    const SE = { code: "ABC30101", name: "Software Engineering" };
    let fileId: string;
    beforeEach(async () => {
      await post("F1", { bytes: list, name: "modules.pdf" });
      await save(list);
      await aiTick(ai(() => ({ decision: "ignored" })), key, minutes(1));
      fileId = (await fileEntry()).fileId;
    });

    it("are counted and listed, without the ones this Semester has; nothing is added by itself", async () => {
      expect(await fileEntry()).toMatchObject({ otherRows: 2, newCourses: 2, changes: [] });
      expect((await found(fileId)).json).toEqual([SE, { code: "ABC30102", name: "Computer Networks" }]);
      expect(await codes()).toEqual(["CS2010 Data Structures blue"]);
    });

    it("the ticked ones are added, each in its own colour, and the file is read again for their classes", async () => {
      const res = await add(fileId, { semesterId, courses: [SE, { code: "ABC30102", name: "Networks" }] });
      expect(res).toMatchObject({ status: 201, json: { added: 2, reading: true } });
      expect(await codes()).toEqual(["ABC30101 Software Engineering violet", "ABC30102 Networks pink", "CS2010 Data Structures blue"]);
      expect((await found(fileId)).json).toEqual([]);
      await aiTick(ai(() => ({ decision: "ignored" })), key, minutes(2));
      expect(seen.at(-1)!.courses.map((c) => c.code).sort()).toEqual(["ABC30101", "ABC30102", "CS2010"]);
      expect(seen.at(-1)!.messages[0]!.file!.text).toContain("ABC30101");
    });

    it("all or none", async () => {
      expect((await add(fileId, { semesterId, courses: [SE, { code: "CS2010", name: "Again" }] })).status).toBe(400);
      expect((await add(fileId, { semesterId, courses: [{ code: "ABC30101", name: " " }] })).status).toBe(400);
      expect((await add(fileId, { semesterId, courses: [] })).status).toBe(400);
      expect(await codes()).toHaveLength(1);
    });

    it("into another Semester: added there, and the file isn't read again", async () => {
      const next = (await a(semesters.POST, "POST", "/semesters", { body: { name: "Next", startDate: "2027-01-11", endDate: "2027-07-12" } })).json.id;
      await pool.query("update semester set is_current = (id = $1) where student_id = $2", [semesterId, studentId]);
      expect((await found(fileId, next)).json).toHaveLength(3);
      expect((await add(fileId, { semesterId: next, courses: [SE] })).json).toEqual({ added: 1, reading: false });
      await pool.query("update semester set archived_at = now() where id = $1", [next]);
      expect((await add(fileId, { semesterId: next, courses: [{ code: "ABC30102", name: "Networks" }] })).status).toBe(409);
    });

    it("adds them also when the file can't be read again", async () => {
      await reading(false);
      expect((await add(fileId, { semesterId, courses: [SE] })).json).toEqual({ added: 1, reading: false });
    });

    it("only from the Student's own file, while it is kept, into their own Semester", async () => {
      const other = client((await seedStudent("b@example.com")).cookie);
      const theirs = (await other(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
      expect((await found(fileId, theirs, other)).status).toBe(404);
      expect((await add(fileId, { semesterId: theirs, courses: [SE] }, other)).status).toBe(404);
      expect((await found(fileId, theirs)).status).toBe(404);
      expect((await add(fileId, { semesterId: theirs, courses: [SE] })).status).toBe(404);
      await a(classFileDelete.DELETE, "DELETE", `/class-files/${fileId}`, { params: { id: fileId } });
      expect((await found(fileId)).status).toBe(404);
      expect((await add(fileId, { semesterId, courses: [SE] })).status).toBe(404);
    });
  });

  it("deleting the message for everyone undoes its changes, except one the Student edited, and keeps the file", async () => {
    await post("F1");
    await save();
    await aiTick(ai(() => ({ operations: [exam("Final"), exam("Practical", "2026-12-15")] })), key, minutes(1));
    const all = (await a(exams.GET, "GET", "/exams")).json as { id: string; title: string; version: number }[];
    const final = all.find((e) => e.title === "Final")!;
    expect((await a(exam1.PATCH, "PATCH", `/exams/${final.id}`, { params: { id: final.id }, body: { location: "Hall 9", expectedVersion: final.version } })).status).toBe(200);
    await ingest.handle("messages.delete", { keys: [{ remoteJid: CLASS_GROUP, id: "F1", fromMe: false }] });
    await aiTick(ai(() => ({})), key, minutes(2));
    expect(await examTitles()).toEqual(["Final"]);
    const [f] = await files();
    expect(f.status).toBe("saved");
    expect(await stored(f.id)).toBe(true);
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
    const bytes = makePdf([[{ x: 50, y: 800, text: "SE3010  15 Dec" }]]);
    await post("F1", { bytes, caption: "Also the Computer-Graphics report is due Friday" });
    await save(bytes);
    const unknown = (name: string) => ({ name, messageIds: [], proposedOperations: [] });
    await aiTick(ai(() => ({ decision: "unknown_course", unknownCourses: [unknown("SE3010"), unknown("Computer Graphics")] })), key, minutes(1));
    expect((await pool.query("select name from unknown_course_mention")).rows).toEqual([{ name: "Computer Graphics" }]);
  });

  it("flags a deadline in the caption when the AI only says it is for an unknown Course", async () => {
    await post("F1", { caption: "Report due Friday" });
    await save();
    await aiTick(ai(() => ({ decision: "unknown_course" })), key, minutes(1));
    expect(await log("attention")).toMatchObject([{ type: "possibly_missed", text: 'Report due Friday\nFile: "exam timetable.pdf"' }]);
  });

  it("keeps a caption flagged when its late file has nothing to add", async () => {
    await post("F1", { caption: "Report due Friday" });
    await aiTick(ai(() => ({ decision: "possibly_missed" })), key, minutes(16));
    await save();
    await aiTick(ai(() => ({ decision: "ignored" })), key, minutes(17));
    expect(seen).toHaveLength(2);
    expect(await log("attention")).toMatchObject([{ type: "possibly_missed", reason: "t" }]);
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
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(27));
    expect(await examTitles()).toEqual(["Final"]);
  });

  it("takes a file a restart cut off back after its backoff, not on every restart", async () => {
    await post("F1");
    await save();
    void aiTick({ model: "m", complete: () => new Promise(() => undefined) }, key, minutes(1));
    await vi.waitFor(async () => expect((await pool.query("select batch_id from wa_file")).rows[0].batch_id).not.toBeNull());
    await resetAfterRestart(minutes(2));
    expect((await pool.query("select batch_id, attempts from wa_file")).rows).toEqual([{ batch_id: null, attempts: 1 }]);
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(2.5));
    expect(await examTitles()).toEqual([]);
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(3));
    expect(await examTitles()).toEqual(["Final"]);
  });

  it("says the file is Possibly Missed when the AI's answer is no good twice", async () => {
    await post("F1");
    await save();
    await aiTick({ model: "m", complete: async () => ({ content: "no", inputTokens: 1, outputTokens: 1 }) }, key, minutes(1));
    const attention = await log("attention");
    expect(attention).toHaveLength(2);
    expect(attention).toEqual(expect.arrayContaining([expect.objectContaining({ type: "possibly_missed", text: 'File: "exam timetable.pdf"' }), expect.objectContaining({ kind: "ai_output_rejected" })]));
    expect(await ready(minutes(30))).toBe(false);
  });

  it("leaves nothing waiting when the worker stops in the middle and the message is then deleted", async () => {
    await post("F1");
    await save();
    void aiTick({ model: "m", complete: () => new Promise(() => undefined) }, key, minutes(1));
    await vi.waitFor(async () => expect((await pool.query("select batch_id from wa_file")).rows[0].batch_id).not.toBeNull());
    await ingest.handle("messages.delete", { keys: [{ remoteJid: CLASS_GROUP, id: "F1", fromMe: false }] });
    await aiTick(ai(() => ({})), key, minutes(27));
    expect(seen).toEqual([]);
    expect((await pool.query("select kind from inbox_message where status <> 'done'")).rows).toEqual([]);
  });

  it("never logs or stores what the file said when saving its changes fails", async () => {
    const lines: string[] = [];
    const spies = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...x) => void lines.push(x.join(" "))));
    await post("F1");
    await save();
    await aiTick(ai(() => ({ operations: [exam("Secret\u0000title")] })), key, minutes(1)); // Postgres can't store this character
    spies.forEach((x) => x.mockRestore());
    const stored = (await pool.query("select status, error from ai_batch")).rows;
    expect(stored).toMatchObject([{ status: "failed" }]);
    expect(lines.join("\n") + stored[0].error).not.toMatch(/Secret|timetable/);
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

  const editCaption = (text: string, at = 60) =>
    ingest.handle("messages.update", [{ key: { remoteJid: CLASS_GROUP, id: "F1", fromMe: false, participant: "94770000001@s.whatsapp.net" }, update: { message: { editedMessage: { message: { conversation: text } } }, messageTimestamp: Math.floor(Date.now() / 1000) + at } }]);

  it("reads the file again with an edited caption, after withdrawing what the first one did", async () => {
    await post("F1", { caption: "Quiz on Friday" });
    await save();
    await aiTick(ai(() => ({ operations: [exam("Final"), exam("Quiz", "2026-12-11")] })), key, minutes(1));
    await editCaption("Quiz on Thursday");
    await aiTick(ai(() => ({ operations: [exam("Final"), exam("Quiz", "2026-12-10")] })), key, minutes(2));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatchObject({ exams: [], messages: [{ kind: "edit", text: "Quiz on Thursday", editOf: { text: "Quiz on Friday" }, file: { name: "exam timetable.pdf" } }] });
    const dates = ((await a(exams.GET, "GET", "/exams")).json as { title: string; date: string }[]).map((e) => `${e.title} ${e.date}`).sort();
    expect(dates).toEqual(["Final 2026-12-14", "Quiz 2026-12-10"]);
    // Each reading has its own entry, and no change is listed twice.
    expect((await log()).map((i: { type: string; changes: unknown[] }) => [i.type, i.changes?.length])).toEqual([["class_file", 2], ["class_file", 2]]);
    await aiTick(ai(() => ({})), key, minutes(30));
    expect(seen).toHaveLength(2);
  });

  it("reads only the edited caption when it is edited before the file is ready", async () => {
    await post("F1", { caption: "Quiz on Friday" });
    await editCaption("Quiz on Thursday", 30);
    await editCaption("Quiz on Wednesday", 60);
    await save();
    await aiTick(ai(() => ({ operations: [exam("Quiz", "2026-12-09")] })), key, minutes(1));
    await aiTick(ai(() => ({})), key, minutes(30));
    expect(seen.map((c) => c.messages.map((m) => m.text))).toEqual([["Quiz on Wednesday"]]);
  });

  it("drops the file when the message is deleted after its caption was edited", async () => {
    await post("F1", { caption: "Quiz on Friday" });
    await editCaption("Quiz on Thursday");
    await ingest.handle("messages.delete", { keys: [{ remoteJid: CLASS_GROUP, id: "F1", fromMe: false }] });
    expect(await files()).toMatchObject([{ status: "skipped" }]);
    await aiTick(ai(() => ({})), key, minutes(30));
    expect(seen).toEqual([]);
  });

  it("keeps what the file said when its caption is edited after reading was switched off", async () => {
    await post("F1", { caption: "Final exam timetabel" });
    await save();
    await aiTick(ai(() => ({ operations: [exam("Final")] })), key, minutes(1));
    await reading(false);
    await editCaption("Final exam timetable");
    await aiTick(ai(() => ({ decision: "ignored" })), key, minutes(30));
    expect(seen[1]!.messages).toMatchObject([{ kind: "edit", text: "Final exam timetable" }]);
    expect(await examTitles()).toEqual(["Final"]);
  });
});
