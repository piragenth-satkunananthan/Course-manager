// Seam: Export my data (#61, #62) against Postgres and Azurite: a zip with data.json and every Attachment's bytes,
// only the Student's own rows, no WhatsApp message text or sender name, and missing files listed instead of failing.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as complete from "@/app/api/v1/attachments/[id]/complete/route";
import * as courseNotes from "@/app/api/v1/courses/[id]/notes/route";
import * as noteAttachments from "@/app/api/v1/notes/[id]/attachments/route";
import { blobConfig, deleteBlob } from "@/server/files/blob";
import * as assignments from "@/app/api/v1/assignments/route";
import * as courses from "@/app/api/v1/courses/route";
import * as exportRoute from "@/app/api/v1/export/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { pool } from "@/server/db/client";
import { todayIn } from "@/server/domain/time";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let aCookie: string;
const bIds: string[] = [];
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from("trees and rotations ".repeat(500))]);

/** Downloads the export like the browser does and unpacks it with the system's unzip. */
async function download() {
  const res = await exportRoute.GET(new Request("http://localhost:3100/api/v1/export", { headers: { cookie: aCookie } }), {});
  const dir = mkdtempSync(join(tmpdir(), "export-"));
  writeFileSync(join(dir, "x.zip"), Buffer.from(await res.arrayBuffer()));
  execFileSync("unzip", ["-q", join(dir, "x.zip"), "-d", join(dir, "out")]);
  const read = (name: string) => readFileSync(join(dir, "out", name));
  return { res, data: JSON.parse(read("data.json").toString("utf8")), read, list: execFileSync("unzip", ["-Z1", join(dir, "x.zip")]).toString().trim().split("\n") };
}

beforeAll(async () => {
  await resetData();
  const sa = await seedStudent("a@example.com");
  a = client(sa.cookie);
  aCookie = sa.cookie;
  const sb = await seedStudent("b@example.com");
  const b = client(sb.cookie);
  for (const [who, code] of [[a, "CS2010"], [b, "MA9999"]] as const) {
    const semesterId = (await who(semesters.POST, "POST", "/semesters", { body: { name: `S ${code}`, startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
    const courseId = (await who(courses.POST, "POST", "/courses", { body: { semesterId, code, name: "N", colour: "blue" } })).json.id;
    const assignmentId = (await who(assignments.POST, "POST", "/assignments", { body: { courseId, title: `Lab for ${code}`, dueDate: "2026-12-20" } })).json.id;
    if (who !== a) bIds.push(sb.id, semesterId, courseId, assignmentId);
    const group = (await pool.query("insert into wa_group (student_id, wa_jid, subject) values ($1, $2, 'Class group') returning id", [who === a ? sa.id : sb.id, `${code}@g.us`])).rows[0].id;
    await pool.query(
      "insert into inbox_message (student_id, wa_group_id, semester_id, wa_message_id, kind, sent_at, text_enc, sender_name) values ($1, $2, $3, 'M1', 'text', now(), convert_to('Lab moved to Friday', 'UTF8'), 'Nimal Perera')",
      [who === a ? sa.id : sb.id, group, semesterId],
    );
  }
});

describe("export", () => {
  it("downloads a zip of data.json and every Attachment, with the Student's own rows", async () => {
    const courseId = (await pool.query("select id from course where code = 'CS2010'")).rows[0].id;
    const noteId = (await a(courseNotes.POST, "POST", `/courses/${courseId}/notes`, { params: { id: courseId }, body: { title: "Week 5" } })).json.id;
    const ask = (await a(noteAttachments.POST, "POST", `/notes/${noteId}/attachments`, { params: { id: noteId }, body: { fileName: "விரிவுரை 5.pdf", sizeBytes: PDF.length } })).json;
    await fetch(ask.uploadUrl, { method: "PUT", headers: { "x-ms-blob-type": "BlockBlob" }, body: new Blob([new Uint8Array(PDF)]) });
    await a(complete.POST, "POST", `/attachments/${ask.attachmentId}/complete`, { params: { id: ask.attachmentId } });

    const { res, data, read, list } = await download();
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="course-manager-export-${todayIn()}.zip"`);
    expect(list).toEqual([`files/${ask.attachmentId}-விரிவுரை 5.pdf`, "data.json"]);
    expect(read(`files/${ask.attachmentId}-விரிவுரை 5.pdf`).equals(PDF)).toBe(true);
    expect(data).toMatchObject({ formatVersion: 1, timeZone: "Asia/Colombo", student: { email: "a@example.com" }, missingFiles: [] });
    expect(data.tables.assignment).toMatchObject([{ title: "Lab for CS2010", due_date: "2026-12-20" }]); // database column names
    expect(data.tables.wa_group).toMatchObject([{ subject: "Class group" }]);
    expect(data.tables.note).toMatchObject([{ title: "Week 5" }]);
    expect(data.tables.attachment).toMatchObject([{ id: ask.attachmentId, file_name: "விரிவுரை 5.pdf" }]);

    const text = JSON.stringify(data);
    for (const id of bIds) expect(text).not.toContain(id);
    expect(text).not.toMatch(/MA9999|Nimal Perera|Lab moved to Friday|inbox_message|text_enc/);

    // A file that can't be read is listed, and the rest still downloads.
    await deleteBlob(blobConfig(), (await pool.query("select blob_name from attachment where id = $1", [ask.attachmentId])).rows[0].blob_name);
    const again = await download();
    expect(again.list).toEqual(["data.json"]);
    expect(again.data.missingFiles).toEqual([{ attachmentId: ask.attachmentId, fileName: "விரிவுரை 5.pdf" }]);
  });
});
