// Seam: Attachments (#57) against Postgres and Azurite: ask → PUT through the link → complete; complete refuses an
// oversize file, a size that doesn't match and a PNG named .pdf, deleting the blob each time; opening is a 302 to a
// read link; deleting a Note, a Course or the account leaves no blobs (an "uploading" one included); a failing store
// keeps the Course and the account; another Student gets 404.
import { beforeAll, describe, expect, it } from "vitest";
import * as accountDelete from "@/app/api/v1/account/delete/route";
import * as attachmentRoute from "@/app/api/v1/attachments/[id]/route";
import * as complete from "@/app/api/v1/attachments/[id]/complete/route";
import * as file from "@/app/api/v1/attachments/[id]/file/route";
import * as courseRoute from "@/app/api/v1/courses/[id]/route";
import * as courseNotes from "@/app/api/v1/courses/[id]/notes/route";
import * as courses from "@/app/api/v1/courses/route";
import * as noteAttachments from "@/app/api/v1/notes/[id]/attachments/route";
import * as notes from "@/app/api/v1/notes/[id]/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { pool } from "@/server/db/client";
import { blobConfig, firstBytes } from "@/server/files/blob";
import { client, PASSWORD, resetData, seedStudent } from "./api";

type C = ReturnType<typeof client>;
const PDF = (n: number) => new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(Math.max(0, n - 9), 0x20)]));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const exists = async (blobName: string) => (await firstBytes(blobConfig(), blobName)) !== null;
const blobOf = async (id: string) => (await pool.query("select blob_name from attachment where id = $1", [id])).rows[0]?.blob_name as string | undefined;

async function setup(email: string) {
  const s = await seedStudent(email);
  const c = client(s.cookie);
  const semesterId = (await c(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  const courseId = (await c(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  const noteId = (await c(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title: "Week 5" } })).json.id;
  return { c, id: s.id, courseId, noteId };
}
async function upload(c: C, noteId: string, fileName: string, bytes: Uint8Array, declared = bytes.length) {
  const ask = await c(noteAttachments.POST, "POST", `/notes/${noteId}/attachments`, { params: { id: noteId }, body: { fileName, sizeBytes: declared } });
  if (ask.status !== 201) return { ask, done: undefined, id: "" };
  const put = await fetch(ask.json.uploadUrl, { method: "PUT", headers: { "x-ms-blob-type": "BlockBlob", "content-type": "application/pdf" }, body: new Blob([bytes as Uint8Array<ArrayBuffer>]) });
  expect(put.status).toBe(201);
  const done = await c(complete.POST, "POST", `/attachments/${ask.json.attachmentId}/complete`, { params: { id: ask.json.attachmentId } });
  return { ask, done, id: ask.json.attachmentId as string };
}

let a: Awaited<ReturnType<typeof setup>>;
let b: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  await resetData();
  a = await setup("a@example.com");
  b = await setup("b@example.com");
});

describe("Attachments", () => {
  it("uploads straight to storage, completes, lists, opens with a 302 and deletes", async () => {
    const { ask, done, id } = await upload(a.c, a.noteId, "C:\\fakepath\\விரிவுரை 5.pdf", PDF(2048));
    expect(ask.json.uploadUrl).toContain("sp=c");
    expect(done).toMatchObject({ status: 200, json: { fileName: "விரிவுரை 5.pdf", contentType: "application/pdf", sizeBytes: 2048 } });
    expect((await a.c(notes.GET, "GET", `/notes/${a.noteId}`, { params: { id: a.noteId } })).json.attachments).toMatchObject([{ id }]);
    expect((await a.c(courseNotes.GET, "GET", `/courses/${a.courseId}/notes`, { params: { id: a.courseId } })).json).toMatchObject([{ attachmentCount: 1 }]);
    expect((await a.c(file.GET, "GET", `/attachments/${id}/file`, { params: { id }, cookie: null })).status).toBe(401); // no session
    const opened = await a.c(file.GET, "GET", `/attachments/${id}/file`, { params: { id } });
    expect(opened.status).toBe(302);
    const location = opened.headers.get("location")!;
    expect(location).toMatch(/sp=r.*rscd=inline/);
    const read = await fetch(location);
    expect(read.headers.get("content-type")).toBe("application/pdf");
    expect(read.headers.get("content-disposition")).toContain("filename*=UTF-8''");
    expect((await b.c(file.GET, "GET", `/attachments/${id}/file`, { params: { id } })).status).toBe(404);
    expect((await b.c(attachmentRoute.DELETE, "DELETE", `/attachments/${id}`, { params: { id } })).status).toBe(404);
    const blob = (await blobOf(id))!;
    expect((await a.c(attachmentRoute.DELETE, "DELETE", `/attachments/${id}`, { params: { id } })).status).toBe(204);
    expect(await exists(blob)).toBe(false);
  });

  it("refuses kinds and sizes before uploading, and checks the real file after", async () => {
    expect((await upload(a.c, a.noteId, "x.svg", PDF(10))).ask).toMatchObject({ status: 400, json: { error: { fieldErrors: { file: "Only PDF, Word, Excel, PowerPoint and photo (PNG or JPG) Attachments can be added" } } } });
    expect((await upload(a.c, a.noteId, "x.pdf", PDF(10), 20971521)).ask.status).toBe(400);
    expect((await b.c(noteAttachments.POST, "POST", `/notes/${a.noteId}/attachments`, { params: { id: a.noteId }, body: { fileName: "x.pdf", sizeBytes: 10 } })).status).toBe(404);
    for (const [bytes, declared, message] of [
      [PNG, PNG.length, "This file isn't a real PDF file"],
      [PDF(500), 400, "The file changed while it was being added. Try again."],
      [PDF(20971521), 20971520, "Attachments must be 20 MB or smaller"],
    ] as const) {
      const { done, id } = await upload(a.c, a.noteId, "lecture.pdf", bytes, declared);
      expect(done).toMatchObject({ status: 400, json: { error: { fieldErrors: { file: message } } } });
      expect(await exists(`${a.id}/${id}`)).toBe(false); // the blob is gone; the hidden row stays for later clean-up
    }
    // #58: a .docx that is really a PDF, and a .jpg that is really a PNG.
    for (const [name, bytes, message] of [
      ["report.docx", PDF(300), "This file isn't a real Word file"],
      ["board.jpg", PNG, "This file isn't a real JPG file"],
    ] as const) {
      const { done, id } = await upload(a.c, a.noteId, name, bytes);
      expect(done).toMatchObject({ status: 400, json: { error: { fieldErrors: { file: message } } } });
      expect((await pool.query("select status from attachment where id = $1", [id])).rows[0].status).toBe("uploading"); // hidden
      expect(await exists(`${a.id}/${id}`)).toBe(false);
    }
    // A blob that never arrived: the row stays "uploading" and isn't listed.
    const ask = await a.c(noteAttachments.POST, "POST", `/notes/${a.noteId}/attachments`, { params: { id: a.noteId }, body: { fileName: "gone.pdf", sizeBytes: 10 } });
    expect((await a.c(complete.POST, "POST", `/attachments/${ask.json.attachmentId}/complete`, { params: { id: ask.json.attachmentId } })).status).toBe(400);
    expect((await pool.query("select status from attachment where id = $1", [ask.json.attachmentId])).rows[0].status).toBe("uploading");
  });

  it("erases blobs with their Note and Course (uploading ones too), and keeps the Course if storage fails", async () => {
    const { id: kept } = await upload(a.c, a.noteId, "a.pdf", PDF(100));
    const half = (await a.c(noteAttachments.POST, "POST", `/notes/${a.noteId}/attachments`, { params: { id: a.noteId }, body: { fileName: "b.pdf", sizeBytes: 100 } })).json;
    await fetch(half.uploadUrl, { method: "PUT", headers: { "x-ms-blob-type": "BlockBlob" }, body: new Blob([PDF(100) as Uint8Array<ArrayBuffer>]) }); // never completed
    const blobs = [(await blobOf(kept!))!, (await blobOf(half.attachmentId))!];
    expect(await exists(blobs[1]!)).toBe(true);
    expect((await a.c(notes.DELETE, "DELETE", `/notes/${a.noteId}`, { params: { id: a.noteId } })).status).toBe(204);
    for (const n of blobs) expect(await exists(n)).toBe(false);

    const noteId = (await a.c(courseNotes.POST, "POST", `/courses/${a.courseId}/notes`, { params: { id: a.courseId }, body: { title: "Week 6" } })).json.id;
    const { id } = await upload(a.c, noteId, "c.pdf", PDF(100));
    const blob = (await blobOf(id!))!;
    const real = process.env.ATTACHMENTS_BLOB_ENDPOINT;
    process.env.ATTACHMENTS_BLOB_ENDPOINT = "http://127.0.0.1:9/devstoreaccount1"; // storage down
    try {
      const failed = await a.c(courseRoute.DELETE, "DELETE", `/courses/${a.courseId}`, { params: { id: a.courseId }, query: { confirmCode: "CS2010" } });
      expect(failed).toMatchObject({ status: 500, json: { error: { message: "Couldn't delete: some Attachments couldn't be erased. Try again." } } });
    } finally {
      process.env.ATTACHMENTS_BLOB_ENDPOINT = real;
    }
    expect((await pool.query("select count(*)::int as n from course where id = $1", [a.courseId])).rows[0].n).toBe(1);
    expect((await a.c(courseRoute.DELETE, "DELETE", `/courses/${a.courseId}`, { params: { id: a.courseId }, query: { confirmCode: "CS2010" } })).status).toBe(204);
    expect(await exists(blob)).toBe(false);
  });

  it("erases every blob before the account goes, and keeps the account if storage fails", async () => {
    const { id } = await upload(b.c, b.noteId, "d.pdf", PDF(100));
    const blob = (await blobOf(id!))!;
    const real = process.env.ATTACHMENTS_BLOB_ENDPOINT;
    process.env.ATTACHMENTS_BLOB_ENDPOINT = "http://127.0.0.1:9/devstoreaccount1";
    try {
      const failed = await b.c(accountDelete.POST, "POST", "/account/delete", { body: { password: PASSWORD } });
      expect(failed).toMatchObject({ status: 500, json: { error: { message: "Couldn't delete your Attachments. Try again." } } });
    } finally {
      process.env.ATTACHMENTS_BLOB_ENDPOINT = real;
    }
    expect((await pool.query(`select count(*)::int as n from "user" where id = $1`, [b.id])).rows[0].n).toBe(1);
    expect((await pool.query("select count(*)::int as n from attachment where student_id = $1", [b.id])).rows[0].n).toBe(1);
    expect((await b.c(accountDelete.POST, "POST", "/account/delete", { body: { password: PASSWORD } })).status).toBe(204);
    expect(await exists(blob)).toBe(false);
  }, 30_000); // real uploads plus two account deletions

  it("allows at most 10 live upload links per Student", async () => {
    const c = await setup("c@example.com");
    const ask = () => c.c(noteAttachments.POST, "POST", `/notes/${c.noteId}/attachments`, { params: { id: c.noteId }, body: { fileName: "x.pdf", sizeBytes: 10 } });
    const statuses = (await Promise.all(Array.from({ length: 14 }, ask))).map((r) => r.status); // all at once
    expect(statuses.filter((s) => s === 201)).toHaveLength(10);
    expect(await ask()).toMatchObject({ status: 400, json: { error: { fieldErrors: { file: "Wait for the Attachments being added to finish, then try again." } } } });
  });
});
