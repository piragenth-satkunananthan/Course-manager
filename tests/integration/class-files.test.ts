// Seam: a PDF posted in the Class Group (M4, #134), from the WhatsApp event to the changes in the Activity Log, against
// Postgres and Azurite, with a fake download and a fake AI. The PDFs are real and go through the real reader.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as courses from "@/app/api/v1/courses/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { decrypt, loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { blobConfig, firstBytes, workerStorage } from "@/server/files/blob";
import { saveNext } from "../../src/worker/files/saver";
import { readyGroups } from "../../src/worker/ai/batcher";
import { Ingest } from "../../src/worker/whatsapp/ingest";
import { makePdf } from "../fixtures/pdf";
import { AZURITE_ENV, workerSas } from "../test-db";
import { client, resetData, seedStudent } from "./api";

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
  const courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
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
