// Seam: questions about lecture files (#258): an Attachment in storage, through the worker and its real readers, to what
// the chat's look-up returns. Against Postgres and Azurite.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/app/api/v1/assistant/messages/route"; // first: the tools and the changes import each other
import * as attachmentRoute from "@/app/api/v1/attachments/[id]/route";
import * as settingsRoute from "@/app/api/v1/settings/route";
import { runTool, startAsk } from "@/server/assistant/tools";
import { createCourse } from "@/server/data/courses";
import { createNote, getNote, updateNote } from "@/server/data/notes";
import { createSemester, setCurrentSemester } from "@/server/data/semesters";
import { pool } from "@/server/db/client";
import { workerPutBlob, workerStorage } from "@/server/files/blob";
import { kindOf } from "@/server/files/rules";
import { CourseCreate } from "@/shared/schemas/course";
import { readNextLectureFile } from "../../src/worker/files/lecture-files";
import { readPages } from "../../src/worker/files/read-file";
import { office, rels } from "../fixtures/office";
import { makePdf } from "../fixtures/pdf";
import { AZURITE_ENV, workerSas } from "../test-db";
import { client, resetData, seedStudent } from "./api";

const line = (text: string, y = 800) => ({ x: 50, y, text });
const word = (...paragraphs: string[]) => office("word/document.xml", { "word/document.xml": `<w:document xmlns:w="w"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("")}</w:body></w:document>` });
const P = 'xmlns:p="p" xmlns:a="a" xmlns:r="r"';
const para = (t: string) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`;
const slide = (body: string, attrs = "") => `<p:sld ${P} ${attrs}><p:cSld><p:spTree>${body}</p:spTree></p:cSld></p:sld>`;
/** Slides in the order given, though their files are numbered the other way round. */
const deck = (slides: string[], extra: Record<string, string> = {}) => {
  const n = slides.length;
  return office("ppt/presentation.xml", {
    "ppt/presentation.xml": `<p:presentation ${P}><p:sldIdLst>${slides.map((_, i) => `<p:sldId r:id="s${i}" id="${256 + i}"/>`).join("")}</p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels(...slides.map((_, i): [string, string, string] => [`s${i}`, "slide", `slides/slide${n - i}.xml`])),
    ...Object.fromEntries(slides.map((s, i) => [`ppt/slides/slide${n - i}.xml`, s])), ...extra,
  });
};

describe("reading page by page", () => {
  it("a PDF: each page by itself, an empty one left out", async () => {
    expect(await readPages(makePdf([[line("Deadlock")], [], [line("Paging")]]), "pdf")).toEqual({ pages: [{ page: 1, text: "Deadlock" }, { page: 3, text: "Paging" }], truncated: false });
  });

  it("a PDF: 200 pages, and says there was more", async () => {
    const r = await readPages(makePdf(Array.from({ length: 201 }, (_, i) => [line(`topic ${i + 1}`)])), "pdf");
    if ("problem" in r) throw new Error("not read");
    expect([r.pages.length, r.pages.at(-1), r.truncated]).toEqual([200, { page: 200, text: "topic 200" }, true]);
  });

  it("a Word file: pieces of about a page, nothing lost", async () => {
    const texts = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${"word ".repeat(50).trim()}`);
    const r = await readPages(word(...texts), "docx");
    if ("problem" in r) throw new Error("not read");
    expect(r.pages.length).toBeGreaterThan(2);
    expect(r.pages.every((p) => p.text.length <= 2_500)).toBe(true);
    expect(r.pages.map((p) => p.text).join("\n")).toBe(texts.join("\n"));
  });

  it("a presentation: slides in their order, tables, speaker notes and diagrams, without hidden slides or slide numbers (#260)", async () => {
    const table = `<a:tbl><a:tr><a:tc><a:txBody>${para("State")}</a:txBody></a:tc><a:tc><a:txBody>${para("Meaning")}</a:txBody></a:tc></a:tr></a:tbl>`;
    const number = `<a:p><a:fld type="slidenum"><a:t>7</a:t></a:fld></a:p>`;
    const r = await readPages(
      deck([slide(para("Processes") + table + number), slide(para("Answers to the exam"), 'show="0"'), slide(para("Threads"))], {
        "ppt/slides/_rels/slide3.xml.rels": rels(["n", "notesSlide", "../notesSlides/n1.xml"], ["d", "diagramData", "../diagrams/data1.xml"], ["x", "slide", "https://example.com/x.xml", "External"]),
        "ppt/notesSlides/n1.xml": `<p:notes ${P}>${para("Ask who has used fork")}${number}</p:notes>`,
        "ppt/diagrams/data1.xml": `<dgm:dataModel xmlns:dgm="d" xmlns:a="a">${para("Ready, running, waiting")}</dgm:dataModel>`,
      }),
      "pptx",
    );
    expect(r).toEqual({
      pages: [{ page: 1, text: "Processes\nState | Meaning\nReady, running, waiting\nSpeaker notes: Ask who has used fork" }, { page: 3, text: "Threads" }],
      truncated: false,
    });
  });

  it("stops a presentation that unpacks to too much, and says when a file has no text or no reader", async () => {
    expect(await readPages(deck([slide(para("x".repeat(51 * 1024 * 1024)))]), "pptx")).toEqual({ problem: "failed" });
    expect(await readPages(makePdf([[], []]), "pdf")).toEqual({ problem: "no_text", pages: 2 });
    expect(await readPages(deck([slide("")]), "pptx")).toEqual({ problem: "no_text" });
    expect(await readPages(new Uint8Array([1]), "ppt")).toEqual({ problem: "failed" });
  });
});

describe("with Attachments", () => {
  const storage = workerStorage({ ...process.env, ...AZURITE_ENV, ATTACHMENTS_WORKER_SAS: workerSas() })!;
  let me: { id: string; cookie: string }, api: ReturnType<typeof client>, semesterId: string, os: string, maths: string, osNote: string;
  const addCourse = async (code: string, name: string) => (await createCourse(me.id, CourseCreate.parse({ semesterId, code, name, colour: "blue" }))).id;
  const turn = (on: boolean) => api(settingsRoute.PATCH, "PATCH", "/settings", { body: { askLectureFiles: on } });
  async function add(noteId: string, fileName: string, bytes: Uint8Array<ArrayBuffer>, studentId = me.id) {
    const id = randomUUID();
    const { contentType } = kindOf(fileName)!;
    await workerPutBlob(storage, `${studentId}/${id}`, bytes, contentType);
    await pool.query("insert into attachment (id, student_id, note_id, file_name, content_type, size_bytes, blob_name, status) values ($1, $2, $3, $4, $5, $6, $7, 'ready')", [id, studentId, noteId, fileName, contentType, bytes.length, `${studentId}/${id}`]);
    return id;
  }
  const readAll = async () => {
    const out = [];
    for (let r = await readNextLectureFile(me.id, storage); r; r = await readNextLectureFile(me.id, storage)) out.push(r);
    return out;
  };
  const look = async (input: object, who = me.id) => {
    const r = await runTool(await startAsk(who, new Date("2026-09-09T04:30:00Z")), "lecture_files", JSON.stringify(input));
    if ("problem" in r) throw new Error(r.problem);
    return r as { data: { found: { source: string; text: string; course: string }[]; files: object; switchedOff?: boolean }; items: { label: string; href: string }[] };
  };
  const sources = async (input: object) => (await look(input)).data.found.map((f) => f.source);
  const pagesStored = async () => Number((await pool.query("select count(*) from attachment_page")).rows[0].count);

  beforeEach(async () => {
    await resetData();
    me = await seedStudent("a@example.com");
    api = client(me.cookie);
    semesterId = (await createSemester(me.id, { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" })).id;
    await setCurrentSemester(me.id, semesterId);
    os = await addCourse("CS2040", "Operating Systems");
    maths = await addCourse("MA2030", "Linear Algebra");
    osNote = (await createNote(me.id, os, { title: "Slides" })).id;
  });

  it("reads nothing while the switch is off, and the chat says where to turn it on", async () => {
    await add(osNote, "Week 3.pdf", makePdf([[line("Deadlock")]]));
    expect(await readAll()).toEqual([]);
    expect((await look({ words: "deadlock" })).data).toMatchObject({ switchedOff: true });
    expect((await getNote(me.id, osNote)).attachments[0]).not.toHaveProperty("questions");
  });

  it("reads each file once and finds its pages, with a link to the page", async () => {
    await turn(true);
    const pdf = await add(osNote, "Week-3_slides.pdf", makePdf([[line("Scheduling")], [line("A deadlock needs four conditions")], [line("Paging")]]));
    await add(osNote, "scan.pdf", makePdf([[]]));
    await add(osNote, "marks.xlsx", new Uint8Array([0x50, 0x4b, 3, 4]));
    expect((await getNote(me.id, osNote)).attachments.map((a) => a.questions)).toEqual(["waiting", "waiting", "waiting"]);
    expect((await readAll()).sort()).toEqual(["no", "no", "ready"]);
    expect((await getNote(me.id, osNote)).attachments.map((a) => a.questions).sort()).toEqual(["no", "no", "ready"]);

    const r = await look({ words: "deadlocks conditions" }); // another form of the word
    expect(r.data).toEqual({ found: [{ source: "Week-3_slides.pdf, page 2", course: "CS2040", text: "A deadlock needs four conditions" }], files: { ready: 1, waiting: 0, cantBeRead: 2 } });
    expect(r.items).toEqual([{ label: "Week-3_slides.pdf, page 2", href: `/courses/${os}/notes/${osNote}?file=${pdf}#page=2` }]);
    expect(await sources({ words: "photosynthesis" })).toEqual([]);
  });

  it("puts the page with the most of the words first, sends at most 6, and keeps to a Course or file when asked", async () => {
    await turn(true);
    const other = (await createNote(me.id, maths, { title: "Maths" })).id;
    await add(osNote, "Week 3.pdf", makePdf([...Array.from({ length: 8 }, () => [line("memory memory memory memory")]), [line("virtual memory and paging")]]));
    await add(other, "Week 4.pdf", makePdf([[line("memory of a matrix")]]));
    await readAll();
    const all = await sources({ words: "virtual memory paging" });
    expect(all[0]).toBe("Week 3.pdf, page 9");
    expect(all).toHaveLength(6);
    expect(await sources({ words: "memory", course: "MA2030" })).toEqual(["Week 4.pdf, page 1"]);
    expect(await sources({ words: "memory", file: "week 4" })).toEqual(["Week 4.pdf, page 1"]);
    expect(await sources({ words: "memory", file: "week 9" })).toEqual([]);
  });

  it("finds Notes too", async () => {
    await turn(true);
    const n = await createNote(me.id, os, { title: "Revision" });
    await updateNote(me.id, n.id, { expectedVersion: n.version, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Banker's algorithm avoids deadlock" }] }] } });
    expect(await look({ words: "deadlock" })).toMatchObject({ data: { found: [{ source: "Revision", text: expect.stringContaining("Banker") }] }, items: [{ href: `/courses/${os}/notes/${n.id}` }] });
  });

  it("erases the text with the Attachment, and all of it when switched off; on again reads again", async () => {
    await turn(true);
    const first = await add(osNote, "a.pdf", makePdf([[line("Deadlock")]]));
    await add(osNote, "b.docx", word("Paging"));
    await readAll();
    expect(await pagesStored()).toBe(2);
    await api(attachmentRoute.DELETE, "DELETE", `/attachments/${first}`, { params: { id: first } });
    expect(await pagesStored()).toBe(1);
    expect((await turn(false)).json.askLectureFiles).toBe(false);
    expect(await pagesStored()).toBe(0);
    await turn(true);
    expect(await readAll()).toEqual(["ready"]);
    expect(await sources({ words: "paging" })).toEqual(["b.docx"]); // a Word file has no page numbers
  });

  it("writes nothing when it was switched off while the file was read", async () => {
    await turn(true);
    await add(osNote, "a.pdf", makePdf([[line("Deadlock")]]));
    expect(await readNextLectureFile(me.id, storage, async () => (await turn(false), { pages: [{ page: 1, text: "Deadlock" }], truncated: false }))).toBe("off");
    expect(await pagesStored()).toBe(0);
  });

  it("gives a file up after 3 tries, and waits for messages that have just come", async () => {
    await turn(true);
    await add(osNote, "a.pdf", makePdf([[line("Deadlock")]]));
    const group = (await pool.query("insert into wa_group (student_id, wa_jid, subject) values ($1, '1@g.us', 'G') returning id", [me.id])).rows[0].id;
    await pool.query("insert into inbox_message (student_id, wa_group_id, semester_id, wa_message_id, kind, sent_at, status) values ($1, $2, $3, 'M', 'text', now(), 'pending')", [me.id, group, semesterId]);
    const broken = vi.fn(async () => Promise.reject(new Error("storage")));
    expect(await readNextLectureFile(me.id, storage, broken)).toBeNull();
    await pool.query("update inbox_message set sent_at = now() - interval '1 hour'"); // Auto Changes are paused
    expect([await readNextLectureFile(me.id, storage, broken), await readNextLectureFile(me.id, storage, broken), await readNextLectureFile(me.id, storage, broken), await readNextLectureFile(me.id, storage, broken)]).toEqual(["retry", "retry", "no", null]);
  });

  it("keeps text Postgres can't store out, and never shows another Student's files", async () => {
    await turn(true);
    await add(osNote, "a.pdf", makePdf([[line("x")]]));
    await readNextLectureFile(me.id, storage, async () => ({ pages: [{ page: 1, text: "dead\u0000lock          here" }], truncated: true }));
    expect((await look({ words: "deadlock" })).data.found).toEqual([{ source: "a.pdf, page 1", course: "CS2040", text: "deadlock  here", onlyItsFirstPartWasRead: true }]);
    const b = await seedStudent("b@example.com");
    await pool.query("update \"user\" set ask_lecture_files = true where id = $1", [b.id]);
    expect((await look({ words: "deadlock" }, b.id)).data).toEqual({ found: [], note: expect.stringContaining("whatsapp"), files: { ready: 0, waiting: 0, cantBeRead: 0 } });
  });
});
