// Seam: a PDF posted in a Course Group, from the WhatsApp event to the Attachment on the "From WhatsApp" Note (M3,
// #119), against Postgres and Azurite with a fake download. The worker's link can create and read, nothing else.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as accountDelete from "@/app/api/v1/account/delete/route";
import * as activity from "@/app/api/v1/activity/route";
import * as file from "@/app/api/v1/attachments/[id]/file/route";
import * as courseNotes from "@/app/api/v1/courses/[id]/notes/route";
import * as courseRoute from "@/app/api/v1/courses/[id]/route";
import * as courses from "@/app/api/v1/courses/route";
import * as noteAttachments from "@/app/api/v1/notes/[id]/attachments/route";
import * as notes from "@/app/api/v1/notes/[id]/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { blobConfig, firstBytes, workerPutBlob, workerStorage } from "@/server/files/blob";
import { saveNext } from "../../src/worker/files/saver";
import { Ingest } from "../../src/worker/whatsapp/ingest";
import { AZURITE_ENV, workerSas } from "../test-db";
import { client, PASSWORD, resetData, seedStudent } from "./api";

const COURSE_GROUP = "120363000000000001@g.us";
const CLASS_GROUP = "120363000000000002@g.us";
const key = loadKey();
const storage = workerStorage({ ...process.env, ...AZURITE_ENV, ATTACHMENTS_WORKER_SAS: workerSas() })!;
const pdf = (text: string) => new Uint8Array(Buffer.from(`%PDF-1.7\n${text}`)) as Uint8Array<ArrayBuffer>;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest();
const exists = async (name: string) => (await firstBytes(blobConfig(), name)) !== null;

let ingest: Ingest;
let a: ReturnType<typeof client>;
let studentId: string;
let courseId: string;
let semesterId: string;
const post = (id: string, bytes: Uint8Array, o: { group?: string; name?: string; caption?: string; fromMe?: boolean; size?: number } = {}) =>
  ingest.handle("messages.upsert", {
    type: "notify",
    messages: [{
      key: { remoteJid: o.group ?? COURSE_GROUP, id, fromMe: o.fromMe ?? false, participant: "94770000001@s.whatsapp.net" }, messageTimestamp: 1765600000, pushName: "Kavin",
      message: { documentMessage: { fileName: o.name ?? "lecture5.pdf", mimetype: "application/pdf", fileLength: o.size ?? bytes.length, mediaKey: new Uint8Array([9, 9, 9]), fileSha256: sha(bytes), directPath: `/v/${id}`, caption: o.caption } },
    }],
  });
const files = async () => (await pool.query("select id, status, attempts, next_attempt_at, media_enc from wa_file order by created_at")).rows;
const courseNoteList = async () => (await a(courseNotes.GET, "GET", `/courses/${courseId}/notes`, { params: { id: courseId } })).json;
const attachmentsOf = async (noteId: string) => (await a(notes.GET, "GET", `/notes/${noteId}`, { params: { id: noteId } })).json.attachments;
const eventsNow = async () => (await a(activity.GET, "GET", "/activity", { query: { filter: "attention" } })).json.items;
const run = (download: Parameters<typeof saveNext>[1]["download"], now?: Date) => saveNext(studentId, { key, storage, download }, now);
const giving = (b: Uint8Array<ArrayBuffer>) => vi.fn(async () => b);

beforeEach(async () => {
  await resetData();
  const me = await seedStudent("a@example.com");
  studentId = me.id;
  a = client(me.cookie);
  semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  await pool.query(
    "insert into wa_group (student_id, wa_jid, subject, linked_course_id, linked_semester_id) values ($1, $2, 'CS2010', $3, null), ($1, $4, 'Batch', null, $5)",
    [studentId, COURSE_GROUP, courseId, CLASS_GROUP, semesterId],
  );
  ingest = new Ingest(studentId, key);
  await ingest.reloadGroups();
});

describe("intake", () => {
  it("waits for a PDF in a Course Group, once, with its key encrypted; a caption is still read as a message", async () => {
    await post("F1", pdf("one"), { caption: "read this" });
    await post("F1", pdf("one"), { caption: "read this" }); // delivered again
    const [f, ...rest] = await files();
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ status: "pending", attempts: 0 });
    expect(f.media_enc.toString("utf8")).not.toContain("/v/F1");
    expect((await pool.query("select kind, status from inbox_message")).rows).toEqual([{ kind: "text", status: "pending" }]);
  });

  it("takes nothing from the Class Group or from the Student's own posts", async () => {
    await post("F1", pdf("one"), { group: CLASS_GROUP });
    await post("F2", pdf("two"), { fromMe: true });
    expect(await files()).toEqual([]);
  });
});

describe("every kind, and what is refused", () => {
  const ZIP = [0x50, 0x4b, 0x03, 0x04];
  const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

  it.each([["docx", ZIP, "wordprocessingml"], ["xlsx", ZIP, "spreadsheetml"], ["pptx", ZIP, "presentationml"], ["doc", OLE, "msword"], ["xls", OLE, "ms-excel"], ["ppt", OLE, "ms-powerpoint"]] as const)("saves a .%s", async (ext, magic, type) => {
    const bytes = new Uint8Array([...magic, 1, 2, 3]) as Uint8Array<ArrayBuffer>;
    await post("F1", bytes, { name: `notes.${ext}` });
    expect(await run(giving(bytes))).toBe("saved");
    const [att] = await attachmentsOf((await courseNoteList())[0].id);
    expect(att).toMatchObject({ fileName: `notes.${ext}`, contentType: expect.stringContaining(type), from: "Kavin" });
  });

  it("saves the same file again in another Course", async () => {
    const other = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2020", name: "OS", colour: "pink" } })).json.id;
    await pool.query("insert into wa_group (student_id, wa_jid, subject, linked_course_id) values ($1, '120363000000000003@g.us', 'CS2020', $2)", [studentId, other]);
    await ingest.reloadGroups();
    await post("F1", pdf("one"));
    await post("F2", pdf("one"), { group: "120363000000000003@g.us" });
    expect([await run(giving(pdf("one"))), await run(giving(pdf("one")))]).toEqual(["saved", "saved"]);
    expect((await a(courseNotes.GET, "GET", `/courses/${other}/notes`, { params: { id: other } })).json).toMatchObject([{ fromWhatsApp: true, attachmentCount: 1 }]);
  });

  it("says once that a file over 20 MB wasn't saved, and never queues it; nothing for the Class Group", async () => {
    const size = 20 * 1024 * 1024 + 1;
    await post("F1", pdf("one"), { name: "book.pdf", size });
    await post("F1", pdf("one"), { name: "book.pdf", size }); // delivered again
    await post("F2", pdf("one"), { name: "class.pdf", size, group: CLASS_GROUP });
    expect(await files()).toEqual([]);
    expect((await eventsNow()).map((e: { kind: string; payload: object }) => [e.kind, e.payload])).toEqual([["file_too_large", { fileName: "book.pdf" }]]);
  });
});

describe("saving", () => {
  it("puts the PDF on the Course's From WhatsApp Note, first in the list, saying who posted it, and it opens", async () => {
    await a(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title: "My own" } });
    await post("F1", pdf("one"));
    const download = giving(pdf("one"));
    expect(await run(download)).toBe("saved");
    expect(await run(download)).toBeNull();
    expect(download).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ directPath: "/v/F1", mediaKey: "CQkJ" }), pdf("one").length);
    await a(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title: "Newer" } });

    const list = await courseNoteList();
    expect(list.map((n: { title: string; fromWhatsApp: boolean; attachmentCount: number }) => [n.title, n.fromWhatsApp, n.attachmentCount])).toEqual([["From WhatsApp", true, 1], ["Newer", false, 0], ["My own", false, 0]]);
    const [att] = await attachmentsOf(list[0].id);
    expect(att).toMatchObject({ fileName: "lecture5.pdf", contentType: "application/pdf", from: "Kavin" });
    const opened = await a(file.GET, "GET", `/attachments/${att.id}/file`, { params: { id: att.id } });
    expect(Buffer.from(await (await fetch(opened.headers.get("location")!)).arrayBuffer())).toEqual(Buffer.from(pdf("one")));
    expect(await files()).toMatchObject([{ status: "saved", media_enc: null }]);

    const all = (await a(activity.GET, "GET", "/activity")).json.items;
    expect(all).toMatchObject([{ type: "event", kind: "file_saved", payload: { fileName: "lecture5.pdf", courseCode: "CS2010", courseId, noteId: list[0].id } }]);
    expect((await a(activity.GET, "GET", "/activity", { query: { filter: "attention" } })).json.items).toEqual([]);
  });

  it("makes a new Note for the next file after the Student deletes it", async () => {
    await post("F1", pdf("one"));
    await run(giving(pdf("one")));
    const first = (await courseNoteList())[0].id;
    expect((await a(notes.DELETE, "DELETE", `/notes/${first}`, { params: { id: first } })).status).toBe(204);
    await post("F2", pdf("two"));
    expect(await run(giving(pdf("two")))).toBe("saved");
    const list = await courseNoteList();
    expect(list).toMatchObject([{ fromWhatsApp: true, attachmentCount: 1 }]);
    expect(list[0].id).not.toBe(first);
  });

  it("ends with one ready Attachment when the worker stopped between the upload and 'ready', without downloading again", async () => {
    await post("F1", pdf("one"));
    const [f] = await files();
    // What a crash leaves: the Note, the "uploading" row and the blob.
    const noteId = (await pool.query("insert into note (student_id, course_id, kind, title) values ($1, $2, 'from_whatsapp', 'From WhatsApp') returning id", [studentId, courseId])).rows[0].id;
    const blob = `${studentId}/${f.id}`;
    await pool.query(
      "insert into attachment (id, student_id, note_id, file_name, content_type, size_bytes, blob_name, source, content_sha256) values ($1, $2, $3, 'lecture5.pdf', 'application/pdf', $4, $5, 'whatsapp', $6)",
      [f.id, studentId, noteId, pdf("one").length, blob, sha(pdf("one")).toString("hex")],
    );
    await workerPutBlob(storage, blob, pdf("one"), "application/pdf");
    expect(await attachmentsOf(noteId)).toEqual([]); // hidden until ready
    const download = giving(pdf("one"));
    expect(await run(download)).toBe("saved");
    expect(download).not.toHaveBeenCalled();
    expect(await attachmentsOf(noteId)).toHaveLength(1);
  });

  it("tries again later when a download fails, then gives up; another file isn't held back", async () => {
    await post("F1", pdf("one"));
    await post("F2", pdf("two"));
    const t = Date.now();
    const down = vi.fn(async () => { throw new Error("gone"); });
    expect(await run(down, new Date(t))).toBe("retry");
    expect(await run(giving(pdf("two")), new Date(t))).toBe("saved");
    for (const [min, result] of [[2, "retry"], [13, "retry"], [75, "retry"], [440, "failed"]] as const) expect(await run(down, new Date(t + min * 60_000))).toBe(result);
    expect(await files()).toMatchObject([{ status: "failed", media_enc: null }, { status: "saved" }]);
    expect((await eventsNow()).map((e: { kind: string }) => e.kind)).toEqual(["file_failed"]); // once, not per attempt
  });

  it("counts an attempt that ended the worker, and gives up after the last one", async () => {
    await post("F1", pdf("one"));
    const t = Date.now();
    await run(async () => {
      expect(await files()).toMatchObject([{ attempts: 1, next_attempt_at: new Date(t + 60_000) }]); // before anything can go wrong
      throw new Error("x");
    }, new Date(t));
    await pool.query("update wa_file set attempts = 5, next_attempt_at = now()");
    const download = giving(pdf("one"));
    expect(await run(download, new Date(t + 60_000))).toBe("failed");
    expect(download).not.toHaveBeenCalled();
  });

  it("uploads nothing when the bytes aren't what WhatsApp said, or aren't a PDF", async () => {
    await post("F1", pdf("one"));
    expect(await run(giving(pdf("eno")))).toBe("failed"); // same size, other contents
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]) as Uint8Array<ArrayBuffer>;
    await post("F2", png, { name: "fake.pdf" });
    expect(await run(giving(png))).toBe("failed");
    await post("F3", pdf("three"), { name: "short.pdf" });
    expect(await run(giving(pdf("thre")))).toBe("failed"); // another size
    const all = await files();
    expect(all.map((f) => f.status)).toEqual(["failed", "failed", "failed"]); // none is tried again
    for (const f of all) expect(await exists(`${studentId}/${f.id}`)).toBe(false);
    expect((await eventsNow()).map((e: { kind: string; payload: { fileName: string } }) => [e.kind, e.payload.fileName])).toEqual([["file_failed", "short.pdf"], ["file_failed", "fake.pdf"], ["file_failed", "lecture5.pdf"]]);
    expect((await pool.query("select count(*)::int as n from attachment")).rows[0].n).toBe(0);
  });

  it("skips a repeat on the same Course, and a file deleted for everyone before it was downloaded", async () => {
    await post("F1", pdf("one"));
    await run(giving(pdf("one")));
    await post("F2", pdf("one"), { name: "again.pdf" });
    await post("F3", pdf("three"));
    await ingest.handle("messages.delete", { keys: [{ remoteJid: COURSE_GROUP, id: "F3", fromMe: false }] });
    const download = giving(pdf("one"));
    expect([await run(download), await run(download)]).toEqual(["skipped", null]); // the deleted one is gone
    expect(download).not.toHaveBeenCalled();
    expect((await courseNoteList())[0].attachmentCount).toBe(1);
  });
});

describe("deleted messages and the 3 GB limit (#121)", () => {
  const revoke = (id: string) => ingest.handle("messages.delete", { keys: [{ remoteJid: COURSE_GROUP, id, fromMe: false }] });
  /** Fills storage to `bytes` with rows alone, on a Note of its own. */
  const fill = async (bytes: number) => {
    const noteId = (await a(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title: "Big" } })).json.id;
    await pool.query(
      `insert into attachment (student_id, note_id, file_name, content_type, size_bytes, blob_name, status)
       select $1, $2, 'x.pdf', 'application/pdf', least(20971520, $3::bigint - i * 20971520), $1 || '/fill-' || i, 'ready'
       from generate_series(0, ($3::bigint - 1) / 20971520) i`,
      [studentId, noteId, bytes],
    );
    return noteId as string;
  };
  const GB3 = 3 * 1024 ** 3;

  it("drops a file whose message is deleted while it waits or downloads, and keeps a saved one", async () => {
    await post("F1", pdf("one"));
    await run(giving(pdf("one")));
    await revoke("F1");
    expect((await courseNoteList())[0].attachmentCount).toBe(1);

    await post("F2", pdf("two"));
    await revoke("F2");
    expect(await files()).toMatchObject([{ status: "saved" }]);

    await post("F3", pdf("three"));
    const during = run(async () => {
      await revoke("F3");
      return pdf("three");
    });
    expect(await during).toBe("skipped");
    expect(await files()).toMatchObject([{ status: "saved" }]);
    expect((await courseNoteList())[0].attachmentCount).toBe(1);
  });

  it("when full, keeps files waiting without downloading, says so once, and saves them when there is room again", async () => {
    const big = await fill(GB3);
    await post("F1", pdf("one"));
    await post("F2", pdf("two"));
    const t = Date.now();
    const download = vi.fn(async (m: { directPath: string }) => pdf(m.directPath === "/v/F1" ? "one" : "two"));
    const at = (min: number) => run(download, new Date(t + min * 60_000));
    expect([await at(0), await at(0), await at(0)]).toEqual(["full", "full", null]);
    for (const min of [11, 22, 33, 44, 55, 66]) expect([await at(min), await at(min)]).toEqual(["full", "full"]); // never given up
    expect(download).not.toHaveBeenCalled();
    expect((await eventsNow()).map((e: { kind: string }) => e.kind)).toEqual(["storage_full"]);

    await pool.query("delete from attachment where id in (select id from attachment where note_id = $1 and size_bytes = 20971520 limit 1)", [big]);
    expect([await at(77), await at(77)]).toEqual(["saved", "saved"]);
    await pool.query("update attachment set size_bytes = 20971520 where source = 'whatsapp'"); // full again
    await post("F3", pdf("three"));
    expect(await at(78)).toBe("full");
    expect((await eventsNow()).map((e: { kind: string }) => e.kind)).toEqual(["storage_full", "storage_full"]);
  });

  it("fills the last byte, and refuses Add Attachment past it", async () => {
    const noteId = await fill(GB3 - 100);
    const add = (sizeBytes: number) => a(noteAttachments.POST, "POST", `/notes/${noteId}/attachments`, { params: { id: noteId }, body: { fileName: "x.pdf", sizeBytes } });
    expect(await add(101)).toMatchObject({ status: 400, json: { error: { fieldErrors: { file: "Attachments are full (3 GB). Delete some to add more." } } } });
    expect((await add(100)).status).toBe(201);
    expect((await add(1)).status).toBe(400); // the one still being added counts
  });
});

describe("the worker's link and erasing", () => {
  it("drops a waiting file when its group was unlinked", async () => {
    await post("F1", pdf("one"));
    await pool.query("update wa_group set linked_course_id = null where wa_jid = $1", [COURSE_GROUP]);
    const download = giving(pdf("one"));
    expect(await run(download)).toBe("skipped");
    expect(download).not.toHaveBeenCalled();
    expect(await files()).toMatchObject([{ status: "skipped", media_enc: null }]);
  });

  it("leaves no blob behind when the Course is deleted during the upload", async () => {
    const remove = () => a(courseRoute.DELETE, "DELETE", `/courses/${courseId}`, { params: { id: courseId }, query: { confirmCode: "CS2010" } });
    await post("F1", pdf("one"));
    const [f] = await files();
    let deleting: ReturnType<typeof remove> | undefined;
    const realFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (init?.method === "PUT") {
        deleting = remove(); // pressed while the file is on its way to storage
        await new Promise((r) => setTimeout(r, 300));
      }
      return realFetch(url, init);
    });
    try {
      expect(await run(giving(pdf("one")))).toBe("saved");
    } finally {
      spy.mockRestore();
    }
    expect((await deleting!).status).toBe(204); // it waited for the upload, then erased it
    expect(await exists(`${studentId}/${f.id}`)).toBe(false);
    expect((await pool.query("select count(*)::int as n from attachment")).rows[0].n).toBe(0);
  });

  it("uploads nothing when the Course is deleted during the download", async () => {
    await post("F1", pdf("one"));
    const [f] = await files();
    const result = await run(async () => {
      await a(courseRoute.DELETE, "DELETE", `/courses/${courseId}`, { params: { id: courseId }, query: { confirmCode: "CS2010" } });
      return pdf("one");
    });
    expect(result).toBe("skipped");
    expect(await files()).toEqual([]);
    expect(await exists(`${studentId}/${f.id}`)).toBe(false);
  });

  it("can create and read, but not overwrite or delete", async () => {
    const name = `${studentId}/${crypto.randomUUID()}`;
    await workerPutBlob(storage, name, pdf("one"), "application/pdf");
    await expect(workerPutBlob(storage, name, pdf("two"), "application/pdf")).rejects.toThrow(/Blob write failed/);
    const del = await fetch(`${storage.endpoint}/${storage.container}/${name}?${storage.sas}`, { method: "DELETE", headers: { "x-ms-version": "2022-11-02" } });
    expect(del.status).toBe(403);
    expect(await exists(name)).toBe(true);
  });

  it("erases saved files with the Course", async () => {
    await post("F1", pdf("one"));
    await run(giving(pdf("one")));
    const [f] = await files();
    expect(await exists(`${studentId}/${f.id}`)).toBe(true);
    expect((await a(courseRoute.DELETE, "DELETE", `/courses/${courseId}`, { params: { id: courseId }, query: { confirmCode: "CS2010" } })).status).toBe(204);
    expect(await exists(`${studentId}/${f.id}`)).toBe(false);
    expect(await files()).toEqual([]);
  });

  it("erases saved files with the account", async () => {
    await post("F1", pdf("one"));
    await run(giving(pdf("one")));
    const [f] = await files();
    expect((await a(accountDelete.POST, "POST", "/account/delete", { body: { password: PASSWORD } })).status).toBe(204);
    expect(await exists(`${studentId}/${f.id}`)).toBe(false);
  }, 30_000);
});
