// Seam: a photo posted in a Class Group (#140), from the WhatsApp event to Possibly Missed, against Postgres and Azurite, with
// a fake download, a fake Azure and a fake AI.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as activity from "@/app/api/v1/activity/route";
import * as fileCourses from "@/app/api/v1/class-files/[id]/courses/route";
import * as courses from "@/app/api/v1/courses/route";
import * as exams from "@/app/api/v1/exams/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as link from "@/app/api/v1/whatsapp/groups/[id]/link/route";
import * as photos from "@/app/api/v1/whatsapp/groups/[id]/photos/route";
import type { AiContext } from "@/server/ai/context";
import { loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { blobConfig, firstBytes, workerStorage } from "@/server/files/blob";
import { aiTick } from "../../src/worker/ai/batcher";
import type { AiClient } from "../../src/worker/ai/nim-client";
import { PhotoRefused, type PhotoText } from "../../src/worker/files/read-photo";
import { saveNext, storePhotos } from "../../src/worker/files/saver";
import { Ingest } from "../../src/worker/whatsapp/ingest";
import { AZURITE_ENV, workerSas } from "../test-db";
import { makePdf } from "../fixtures/pdf";
import { client, resetData, seedStudent } from "./api";

const GROUP = "120363000000000002@g.us";
const key = loadKey();
const storage = workerStorage({ ...process.env, ...AZURITE_ENV, ATTACHMENTS_WORKER_SAS: workerSas() })!;
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const EXAM = "CS2010 Data Structures 14 December 2026 09:00";

let ingest: Ingest;
let a: ReturnType<typeof client>;
let studentId: string;
let groupId: string;
let semesterId: string;
let courseId: string;

const post = (id: string, o: { caption?: string; asFile?: boolean; size?: number; wrap?: (m: object) => object; bytes?: Uint8Array } = {}) => {
  const bytes = o.bytes ?? jpeg;
  const media = { mimetype: "image/jpeg", fileLength: o.size ?? bytes.length, mediaKey: new Uint8Array([9, 9, 9]), fileSha256: createHash("sha256").update(bytes).digest(), directPath: `/v/${id}`, caption: o.caption };
  const message = o.asFile ? { documentMessage: { ...media, fileName: "notice.jpg" } } : { imageMessage: media };
  return ingest.handle("messages.upsert", { type: "notify", messages: [{ key: { remoteJid: GROUP, id, fromMe: false, participant: "94770000001@s.whatsapp.net" }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: "Kavin", message: o.wrap ? o.wrap(message) : message }] });
};
const from = (id: string) => ({ remoteJid: GROUP, id, fromMe: false, participant: "94770000001@s.whatsapp.net" });
const revoke = (id: string) => ingest.handle("messages.update", [{ key: from(id), update: { message: null, messageStubType: 1, key: from(`${id}-r`) } }]);
const edit = (id: string, text: string) => ingest.handle("messages.update", [{ key: from(id), update: { message: { editedMessage: { message: { conversation: text } } }, messageTimestamp: Math.floor(Date.now() / 1000) } }]);
const on = (is: boolean) => a(photos.PUT, "PUT", `/whatsapp/groups/${groupId}/photos`, { params: { id: groupId }, body: { on: is } });
const read = vi.fn<(b: Uint8Array) => Promise<PhotoText>>();
const save = () => saveNext(studentId, { key, storage, download: async () => jpeg, readPhoto: read });
const files = async () => (await pool.query("select id, status, read_status, ocr_pages, text_enc is not null as text, photo_enc is not null as photo from wa_file order by created_at")).rows;
const stored = async (id: string) => (await firstBytes(blobConfig(), `${studentId}/${id}`)) !== null;
const asked: AiContext[] = [];
const ai = (answer: (c: AiContext, id: string) => { decision?: string; reason?: string; operations?: object[] }): AiClient =>
  ({
    model: "fake",
    complete: async (chat: { content: string }[]) => {
      const c = JSON.parse(chat[1]!.content) as AiContext;
      asked.push(c);
      const id = c.messages[0]!.id;
      const { decision = "applied", reason = "exam", operations = [] } = answer(c, id);
      return { content: JSON.stringify({ messages: [{ id, decision, reason }], operations, unknownCourses: [] }), inputTokens: 1, outputTokens: 1 };
    },
  }) as unknown as AiClient;
const later = (n: number) => new Date(Date.now() + n * 60_000);
const exam = ai((_, id) => ({ operations: [{ op: "create_exam", courseId, title: "Final exam", date: "2026-12-14", startTime: "09:00", sourceMessageIds: [id] }] }));
const items = async () => (await a(activity.GET, "GET", "/activity")).json.items as { type: string; kind?: string; reason?: string; fileId?: string; text?: string; newCourses?: number }[];

beforeEach(async () => {
  await resetData();
  asked.length = 0;
  read.mockReset().mockResolvedValue({ text: EXAM, pages: 1, truncated: false, unsure: [] });
  const me = await seedStudent("a@example.com");
  studentId = me.id;
  a = client(me.cookie);
  semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
  groupId = (await pool.query("insert into wa_group (student_id, wa_jid, subject, linked_semester_id) values ($1, $2, 'Batch', $3) returning id", [studentId, GROUP, semesterId])).rows[0].id;
  await pool.query(`update "user" set read_class_files = true where id = $1`, [studentId]);
  ingest = new Ingest(studentId, key);
  await ingest.reloadGroups();
});

describe("which photos are read (P2)", () => {
  it("none until the group is switched on, which is how it starts", async () => {
    await post("P1");
    expect(await files()).toEqual([]);
    expect(await items()).toEqual([]);
    expect((await on(true)).json).toMatchObject({ readPhotos: true });
    await post("P2");
    expect(await files()).toMatchObject([{ status: "pending", read_status: "waiting" }]);
  });

  it("linking the group again switches it off", async () => {
    await on(true);
    expect((await a(link.PUT, "PUT", `/whatsapp/groups/${groupId}/link`, { params: { id: groupId }, body: { semesterId } })).json).toMatchObject({ readPhotos: false });
  });

  it("only a Class Group can be switched on, and only the Student's own", async () => {
    await a(link.PUT, "PUT", `/whatsapp/groups/${groupId}/link`, { params: { id: groupId }, body: { courseId } });
    expect((await on(true)).status).toBe(400);
    const other = client((await seedStudent("b@example.com")).cookie);
    expect((await other(photos.PUT, "PUT", `/whatsapp/groups/${groupId}/photos`, { params: { id: groupId }, body: { on: true } })).status).toBe(404);
  });

  it("never one to be seen once", async () => {
    await on(true);
    await post("P1", { wrap: (m) => ({ viewOnceMessageV2: { message: m } }) });
    await post("P2", { wrap: (m) => ({ ephemeralMessage: { message: { viewOnceMessage: { message: m } } } }) });
    await post("P3", { wrap: (m) => ({ imageMessage: { ...(m as { imageMessage: object }).imageMessage, viewOnce: true } }) });
    expect(await files()).toEqual([]);
  });

  it("one over 4 MB is only mentioned", async () => {
    await on(true);
    await post("P1", { size: 5 * 1024 * 1024 });
    expect(await files()).toEqual([]);
    expect(await items()).toMatchObject([{ type: "event", kind: "file_unread" }]);
  });
});

describe("what is found (P3, P4)", () => {
  beforeEach(() => on(true));

  it("is listed to check and never added; then the photo is stored", async () => {
    read.mockResolvedValue({ text: EXAM, pages: 1, truncated: false, unsure: ["09:00"] });
    await post("P1");
    expect(await save()).toBe("saved");
    const [f] = await files();
    expect(f).toMatchObject({ read_status: "read", ocr_pages: 1, text: true, photo: true });
    expect(await stored(f.id)).toBe(false);
    await aiTick(exam, key);
    expect(asked[0]!.messages[0]!.file!.text).toBe(EXAM);
    expect((await a(exams.GET, "GET", "/exams")).json).toEqual([]);
    expect(await items()).toEqual([expect.objectContaining({ type: "possibly_missed", reason: "From a photo, not added. Check it: CS2010 Final exam 2026-12-14 09:00. Hard to read: 09:00.", fileId: f.id, fileName: "Photo.jpg" })]);
    await storePhotos(studentId, { key, storage });
    expect(await stored(f.id)).toBe(true);
    expect(await files()).toMatchObject([{ status: "saved", photo: false }]);
  });

  it("nothing: the photo and its text are erased, and it isn't mentioned", async () => {
    await post("P1");
    await save();
    await aiTick(ai(() => ({ decision: "ignored", reason: "chatter" })), key);
    await storePhotos(studentId, { key, storage });
    const [f] = await files();
    expect(f).toMatchObject({ status: "skipped", text: false, photo: false });
    expect(await stored(f.id)).toBe(false);
    expect(await items()).toEqual([]);
  });

  it("a list of 3 or more Courses the Student doesn't have is kept, to add them from, also after some were added (#256)", async () => {
    read.mockResolvedValueOnce({ text: "ABC30101 | Networks\nABC30102 | Databases\nABC30103 | Security", pages: 1, truncated: false, unsure: [] });
    await post("P1");
    await save();
    await aiTick(ai(() => ({ decision: "ignored", reason: "chatter" })), key);
    await storePhotos(studentId, { key, storage });
    const [f] = await files();
    expect(f).toMatchObject({ status: "saved", text: true });
    expect(await stored(f.id)).toBe(true);
    expect(await items()).toEqual([expect.objectContaining({ type: "class_file", fileId: f.id, newCourses: 3, changes: [] })]);

    const added = await a(fileCourses.POST, "POST", `/class-files/${f.id}/courses`, { params: { id: f.id }, body: { semesterId, courses: [{ code: "ABC30101", name: "Networks" }] } });
    expect(added).toMatchObject({ status: 201, json: { added: 1, reading: true } });
    await aiTick(ai(() => ({ decision: "ignored", reason: "chatter" })), key);
    expect(await files()).toMatchObject([{ status: "saved", text: true }]);
    expect((await items()).filter((i) => i.type === "class_file").map((i) => i.newCourses)).toEqual([2, 3]);
  });

  it("fewer than 3 such Courses: erased like any photo with nothing in it", async () => {
    read.mockResolvedValue({ text: "ABC30101 | Networks\nABC30102 | Databases", pages: 1, truncated: false, unsure: [] });
    await post("P1");
    await save();
    await aiTick(ai(() => ({ decision: "ignored", reason: "chatter" })), key);
    expect(await files()).toMatchObject([{ status: "skipped", text: false, photo: false }]);
    expect(await items()).toEqual([]);
  });

  it("no words in it: the AI isn't asked, and it isn't mentioned", async () => {
    read.mockResolvedValue({ text: " \n", pages: 1, truncated: false, unsure: [] });
    await post("P1");
    await save();
    await aiTick(exam, key);
    expect(asked).toEqual([]);
    expect(await files()).toMatchObject([{ status: "skipped", text: false, photo: false }]);
    expect(await items()).toEqual([]);
  });

  it("its caption is applied as before, by itself and first", async () => {
    await post("P1", { caption: "CS2010 final exam 14 December 9am" });
    await save();
    await aiTick(exam, key, later(10));
    expect(asked[0]!.messages[0]).not.toHaveProperty("file");
    expect((await a(exams.GET, "GET", "/exams")).json).toHaveLength(1);
    await aiTick(ai(() => ({ reason: "already there" })), key, later(11));
    expect(asked.at(-1)!.messages[0]).toMatchObject({ text: "CS2010 final exam 14 December 9am", file: { text: EXAM } });
    expect((await items()).filter((i) => i.type === "possibly_missed")).toEqual([]);
  });

  it("the words Azure wasn't sure of are only stored encrypted", async () => {
    read.mockResolvedValue({ text: EXAM, pages: 1, truncated: false, unsure: ["09:0O"] });
    await post("P1");
    await save();
    await aiTick(exam, key);
    expect((await items())[0]!.reason).toContain("09:0O");
    expect((await pool.query("select decision_reason from inbox_message")).rows[0].decision_reason).not.toContain("09:0O");
  });

  it("read again when the Student asks", async () => {
    await post("P1");
    await save();
    await aiTick(exam, key);
    await pool.query("update inbox_message set status = 'pending', reread_requested_at = now()");
    await pool.query("update wa_file set batch_id = null");
    await aiTick(exam, key);
    expect(asked).toHaveLength(2);
    expect((await pool.query("select status from inbox_message")).rows).toEqual([{ status: "done" }]);
  });

  it("an edited caption takes the photo along; deleting the message erases both", async () => {
    await post("P1", { caption: "exam" });
    await save();
    await edit("P1", "the exam list");
    await revoke("P1");
    await aiTick(exam, key, later(10));
    expect(asked).toEqual([]);
    expect(await files()).toMatchObject([{ status: "skipped", text: false, photo: false }]);
  });

  it("an edited caption after it was listed: listed once", async () => {
    await post("P1", { caption: "exam list" });
    await save();
    await aiTick(ai(() => ({ decision: "ignored", reason: "chatter" })), key, later(10));
    await aiTick(exam, key, later(11));
    await edit("P1", "the exam list, everyone");
    await aiTick(ai(() => ({ decision: "ignored", reason: "chatter" })), key, later(20));
    await aiTick(exam, key, later(21));
    expect((await items()).filter((i) => i.reason?.startsWith("From a photo"))).toHaveLength(1);
  });

  it("deleted for everyone before it was stored: nothing is kept", async () => {
    await post("P1");
    await save();
    await aiTick(exam, key);
    await revoke("P1");
    await storePhotos(studentId, { key, storage });
    const [f] = await files();
    expect(f).toMatchObject({ status: "skipped", text: false, photo: false });
    expect(await stored(f.id)).toBe(false);
  });
});

describe("a scanned PDF", () => {
  const pdf = makePdf([[], [], []]) as Uint8Array<ArrayBuffer>;
  const postPdf = (caption?: string) => ingest.handle("messages.upsert", { type: "notify", messages: [{ key: from("S1"), messageTimestamp: Math.floor(Date.now() / 1000), pushName: "Kavin", message: { documentMessage: { fileName: "exams.pdf", fileLength: pdf.length, mediaKey: new Uint8Array([9]), fileSha256: createHash("sha256").update(pdf).digest(), directPath: "/v/S1", caption } } }] });
  const savePdf = () => saveNext(studentId, { key, storage, download: async () => pdf, readPhoto: read });

  it("isn't sent while the group is off: couldn't read, as before", async () => {
    await postPdf();
    expect(await savePdf()).toBe("saved");
    expect(read).not.toHaveBeenCalled();
    expect(await items()).toMatchObject([{ type: "event", kind: "file_unread" }]);
  });

  it("is read when it is on: listed to check, and says when it was longer than what was read", async () => {
    await on(true);
    read.mockResolvedValue({ text: EXAM, pages: 2, truncated: false, unsure: [] }); // Azure doesn't say that there was a third
    await postPdf();
    await savePdf();
    const [f] = await files();
    expect(await stored(f.id)).toBe(true);
    await aiTick(exam, key);
    expect((await a(exams.GET, "GET", "/exams")).json).toEqual([]);
    expect(await items()).toMatchObject([{ type: "possibly_missed", fileId: f.id, reason: expect.stringContaining("Only its first part was read.") }]);
  });

  it("with nothing in it is listed as read, and kept", async () => {
    await on(true);
    await postPdf();
    await savePdf();
    await aiTick(ai(() => ({ decision: "ignored", reason: "chatter" })), key);
    expect(await items()).toMatchObject([{ type: "class_file", fileName: "exams.pdf" }]);
    expect(await files()).toMatchObject([{ status: "saved" }]);
  });

  it("its caption is applied by itself, straight away", async () => {
    await on(true);
    await postPdf("CS2010 final exam 14 December 9am");
    await savePdf();
    await aiTick(exam, key, later(6));
    expect(asked[0]!.messages[0]).not.toHaveProperty("file");
    expect((await a(exams.GET, "GET", "/exams")).json).toHaveLength(1);
  });
});

describe("a PDF with text and scanned pages (#234)", () => {
  const typed = [{ x: 50, y: 800, text: "Exam timetable, Year 2" }];
  const pdf = makePdf([typed, typed, [], []], { pictures: { 2: [500, 700], 3: [500, 700], 4: [500, 700] } }) as Uint8Array<ArrayBuffer>;
  const postPdf = (caption?: string) => ingest.handle("messages.upsert", { type: "notify", messages: [{ key: from("M1"), messageTimestamp: Math.floor(Date.now() / 1000), pushName: "Kavin", message: { documentMessage: { fileName: "exams.pdf", fileLength: pdf.length, mediaKey: new Uint8Array([9]), fileSha256: createHash("sha256").update(pdf).digest(), directPath: "/v/M1", caption } } }] });
  const savePdf = () => saveNext(studentId, { key, storage, download: async () => pdf, readPhoto: read });
  const unread = async () => (await items()).filter((i) => i.kind === "file_unread").map((i) => i.text);

  it("the first 2 such pages are read along with its text, listed to check, and the rest are named", async () => {
    await on(true);
    await postPdf();
    expect(await savePdf()).toBe("saved");
    expect(read).toHaveBeenCalledExactlyOnceWith(expect.anything(), [2, 3]);
    expect(await unread()).toEqual(["Couldn't read the pictures on page 4 of exams.pdf. Check them yourself."]);
    await aiTick(exam, key);
    expect(asked[0]!.messages[0]!.file!.text).toMatch(/Exam timetable, Year 2[^]*CS2010 Data Structures/);
    expect((await a(exams.GET, "GET", "/exams")).json).toEqual([]);
    expect((await items()).filter((i) => i.type === "possibly_missed")).toMatchObject([{ reason: "From a photo, not added. Check it: CS2010 Final exam 2026-12-14 09:00." }]);
  });

  it("with the group off its text is applied as before, and the pages are named", async () => {
    await postPdf();
    await savePdf();
    expect(read).not.toHaveBeenCalled();
    expect(await unread()).toEqual(["Couldn't read the pictures on pages 2, 3 and 4 of exams.pdf. Check them yourself."]);
    await aiTick(exam, key);
    expect((await a(exams.GET, "GET", "/exams")).json).toHaveLength(1);
  });

  it("refused by Azure, or nothing in the pictures: its text is applied as before", async () => {
    await on(true);
    read.mockResolvedValue({ text: " ", pages: 2, truncated: false, unsure: [] });
    await postPdf("the exam list");
    await savePdf();
    await aiTick(exam, key, later(6));
    expect(asked[0]!.messages[0]!.file!.text).toContain("Year 2");
    expect((await a(exams.GET, "GET", "/exams")).json).toHaveLength(1);
  });

  it("doesn't wait for Azure for ever: after 3 tries its text is read alone", async () => {
    await on(true);
    read.mockRejectedValue(new Error("photo reader: 503"));
    await postPdf();
    const tryAt = (min: number) => saveNext(studentId, { key, storage, download: async () => pdf, readPhoto: read }, later(min));
    expect([await tryAt(0), await tryAt(2), await tryAt(20)]).toEqual(["retry", "retry", "saved"]);
    expect(await unread()).toEqual(["Couldn't read the pictures on pages 2, 3 and 4 of exams.pdf. Check them yourself."]);
    await aiTick(exam, key, later(21));
    expect((await a(exams.GET, "GET", "/exams")).json).toHaveLength(1);
  });

  it("switched off while Azure reads it: only its own text is kept and applied", async () => {
    await on(true);
    read.mockImplementation(async () => (await on(false), { text: EXAM, pages: 2, truncated: false, unsure: [] }));
    await postPdf();
    await savePdf();
    await aiTick(exam, key);
    expect(asked[0]!.messages[0]!.file!.text).not.toContain("CS2010");
    expect((await a(exams.GET, "GET", "/exams")).json).toHaveLength(1);
  });
});

describe("switched off again", () => {
  beforeEach(() => on(true));

  it("before the download: not fetched, not sent", async () => {
    await post("P1");
    await on(false);
    expect(await save()).toBe("skipped");
    expect(read).not.toHaveBeenCalled();
  });

  it("during the download: not sent", async () => {
    await post("P1");
    expect(await saveNext(studentId, { key, storage, download: async () => (await on(false), jpeg), readPhoto: read })).toBe("skipped");
    expect(read).not.toHaveBeenCalled();
  });

  it("while Azure reads it: not kept", async () => {
    read.mockImplementation(async () => (await on(false), { text: EXAM, pages: 1, truncated: false, unsure: [] }));
    await post("P1");
    expect(await save()).toBe("skipped");
    expect(await files()).toMatchObject([{ status: "skipped", ocr_pages: 1, text: false, photo: false }]);
  });

  it("before the AI reads its text: not sent to it, and erased", async () => {
    await post("P1");
    await save();
    await on(false);
    await aiTick(exam, key);
    expect(asked).toEqual([]);
    await storePhotos(studentId, { key, storage });
    expect(await files()).toMatchObject([{ status: "skipped", text: false, photo: false }]);
  });
});

describe("when Azure can't read it (P5)", () => {
  beforeEach(() => on(true));

  it("says so, and doesn't try again when Azure refused it", async () => {
    read.mockRejectedValue(new PhotoRefused("photo reader: 403"));
    await post("P1");
    await save();
    expect(await files()).toMatchObject([{ status: "skipped", photo: false }]);
    expect(await items()).toMatchObject([{ type: "event", kind: "file_unread" }]);
  });

  it("tries again when Azure doesn't answer", async () => {
    read.mockRejectedValue(new Error("photo reader: 503"));
    await post("P1");
    expect(await save()).toBe("retry");
    expect(await files()).toMatchObject([{ status: "pending" }]);
  });

  it("stops at 450 pages a month, and starts again in the next", async () => {
    await post("P0");
    await save();
    await pool.query("update wa_file set ocr_pages = 450");
    await post("P1", { bytes: new Uint8Array([...jpeg, 1]) });
    await saveNext(studentId, { key, storage, download: async () => new Uint8Array([...jpeg, 1]), readPhoto: read });
    expect(read).toHaveBeenCalledTimes(1);
    await pool.query("update wa_file set ocr_at = now() - interval '40 days'");
    await post("P2", { bytes: new Uint8Array([...jpeg, 2]) });
    await saveNext(studentId, { key, storage, download: async () => new Uint8Array([...jpeg, 2]), readPhoto: read });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
