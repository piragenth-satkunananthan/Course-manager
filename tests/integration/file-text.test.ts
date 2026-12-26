// Seam: readFile (#134, #135): real PDF, Word and Excel files through the real child processes. Files come from other people, so a bad one must end
// as a plain answer, never as an error in the worker.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readFile } from "../../src/worker/files/read-file";
import { office, rels } from "../fixtures/office";
import { makePdf } from "../fixtures/pdf";

const row = (y: number, ...cells: [number, string][]) => cells.map(([x, text]) => ({ x, y, text }));
const timetable = [
  ...row(800, [50, "Course"], [150, "Subject"], [330, "Date"], [430, "Time"]),
  // A PDF's own order is whatever its program wrote: here, column by column.
  { x: 50, y: 780, text: "CS2010" }, { x: 50, y: 760, text: "CS2020" },
  { x: 430, y: 780, text: "09.00 - 12.00" }, { x: 430, y: 760, text: "13.30 - 15.30" },
  { x: 150, y: 780, text: "Data Structures" }, // CS2020 has no subject: its cell stays empty
  { x: 330, y: 780, text: "2026-12-14" }, { x: 330, y: 760, text: "2026-12-16" },
];
const child = (body: string) => {
  const file = join(mkdtempSync(join(tmpdir(), "pdf-child-")), "child.mjs");
  writeFileSync(file, body);
  return file;
};

describe("a PDF", () => {
  it("keeps the rows and columns of a table", async () => {
    const r = await readFile(makePdf([timetable]), "pdf");
    if (!("text" in r)) throw new Error("not read");
    const lines = r.text.split("\n");
    expect(lines.map((l) => l.trim().split(/ {2,}/))).toEqual([
      ["Course", "Subject", "Date", "Time"],
      ["CS2010", "Data Structures", "2026-12-14", "09.00 - 12.00"],
      ["CS2020", "2026-12-16", "13.30 - 15.30"],
    ]);
    expect(lines[2]!.indexOf("2026-12-16")).toBe(lines[1]!.indexOf("2026-12-14")); // under its heading, past the empty cell
    expect(r.truncated).toBe(false);
  });

  it("reads a page stored sideways the same as an upright one", async () => {
    expect(await readFile(makePdf([timetable], { sideways: true }), "pdf")).toEqual(await readFile(makePdf([timetable]), "pdf"));
  });

  it("reads the first 40 pages and at most 60,000 characters, and says there was more", async () => {
    const long = await readFile(makePdf(Array.from({ length: 41 }, (_, i) => [{ x: 50, y: 800, text: `page ${i + 1}.` }])), "pdf");
    expect(long).toMatchObject({ truncated: true, text: expect.stringContaining("page 40.") });
    expect(long).not.toMatchObject({ text: expect.stringContaining("page 41.") });
    const dense = await readFile(makePdf(Array.from({ length: 20 }, () => Array.from({ length: 60 }, (_, i) => ({ x: 20, y: 810 - i * 13, text: "x".repeat(90) })))), "pdf");
    expect(dense).toMatchObject({ truncated: true });
    expect("text" in dense && dense.text.length).toBe(60_000);
  });

  it("says why a file can't be read: no text, a password, or not a PDF", async () => {
    expect(await readFile(makePdf([[], [], []]), "pdf")).toEqual({ problem: "no_text", pages: 3 });
    expect(await readFile(new Uint8Array(readFileSync("tests/fixtures/password.pdf")), "pdf")).toEqual({ problem: "failed" });
    expect(await readFile(new Uint8Array(Buffer.from("%PDF-1.4 nonsense")), "pdf")).toEqual({ problem: "failed" });
  });

  it("names the pages with a large picture and little text (#234)", async () => {
    const title = [{ x: 50, y: 800, text: "Exam timetable" }];
    const full = Array.from({ length: 30 }, (_, i) => ({ x: 50, y: 800 - i * 12, text: "a whole page of real text" }));
    const pdf = makePdf([title, title, full, title, [], []], { pictures: { 1: [60, 60], 2: [500, 700], 3: [500, 400], 5: [500, 700] } });
    expect(await readFile(pdf, "pdf")).toMatchObject({ truncated: false, pictures: [2, 5] }); // not a logo, a page of text, or an empty page
  });

  it("looks at a scan of a whole page, and one too big to look at costs neither the text nor the page", async () => {
    const title = [{ x: 50, y: 800, text: "Exam timetable" }];
    for (const pixels of [3000, 12_000]) expect(await readFile(makePdf([title], { pictures: { 1: [500, 700] }, pixels }), "pdf")).toMatchObject({ text: "Exam timetable", pictures: [1] });
  }, 40_000);

  it.each([
    ["crashes", "process.abort()"],
    ["hangs", "setInterval(() => {}, 1000)"],
  ])("a reader that %s after the text keeps it, and every page it had doubts about", async (_, then) => {
    const body = `process.stdout.write('{"text":"t","truncated":false,"pictures":[1,4]}\\n', () => { ${then} })`;
    expect(await readFile(makePdf([timetable]), "pdf", { script: child(body), timeoutMs: 3_000 })).toEqual({ text: "t", truncated: false, pictures: [1, 4] });
  });

  it.each([
    ["crashes", "process.abort()"],
    ["runs out of memory", "const a = []; for (;;) a.push(new Array(1e6).fill({}))"],
    ["hangs", "setInterval(() => {}, 1000)"],
    ["answers nonsense", "process.stdout.write('{\"text\": 5}')"],
    ["never stops talking", "const x = 'x'.repeat(1e6); const go = () => { while (process.stdout.write(x)); process.stdout.once('drain', go); }; go()"],
  ])("a reader that %s ends as couldn't read, and this process carries on", async (_, body) => {
    expect(await readFile(makePdf([timetable]), "pdf", { script: child(body), timeoutMs: 3_000 })).toEqual({ problem: "failed" });
  });

  it("limits all of the reader's memory, not only its JavaScript heap", async () => {
    // Buffers live outside the heap: without a system limit this one reaches 600 MB and answers.
    const body = "const a = []; for (let i = 0; i < 60; i++) a.push(new Uint8Array(10e6).fill(1)); process.stdout.write(JSON.stringify({ text: String(a.length), truncated: false }))";
    expect(await readFile(makePdf([timetable]), "pdf", { script: child(body) })).toEqual({ problem: "failed" });
    // So that, if the container still runs out, the system stops the reader and not the worker.
    const score = "import { readFileSync } from 'node:fs'; process.stdout.write(JSON.stringify({ text: readFileSync('/proc/self/oom_score_adj', 'utf8'), truncated: false }))";
    expect(await readFile(makePdf([timetable]), "pdf", { script: child(score) })).toEqual({ text: "1000\n", truncated: false });
  });

  it("survives a small PDF that unpacks to hundreds of megabytes", async () => {
    const packed = deflateSync(Buffer.alloc(400e6, "BT /F1 10 Tf (x) Tj ET\n"));
    const head = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>\nendobj\n";
    const bomb = Buffer.concat([Buffer.from(`${head}4 0 obj\n<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`), packed, Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF")]);
    expect(bomb.length).toBeLessThan(5e6);
    expect(await readFile(new Uint8Array(bomb), "pdf")).toEqual({ problem: "failed" });
  }, 30_000); // packing 400 MB takes a few seconds

  it("gives the reader none of the worker's secrets", async () => {
    process.env.READ_PDF_TEST_SECRET = "s3cret";
    const body = "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ text: Object.keys(process.env).join(), truncated: false })))";
    const r = await readFile(makePdf([timetable]), "pdf", { script: child(body) });
    delete process.env.READ_PDF_TEST_SECRET;
    expect("text" in r && r.text).not.toMatch(/SECRET|DATABASE|KEY/);
  });
});

const XL = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const text = (s: string) => `<c t="inlineStr"><is><t>${s}</t></is></c>`;
const excel = (sheet: string, o: { strings?: string; styles?: string; workbook?: string; more?: Record<string, string | Buffer> } = {}) =>
  readFile(office("xl/workbook.xml", {
    "xl/workbook.xml": `<workbook ${XL}>${o.workbook ?? ""}<sheets><sheet name="Week" sheetId="1" r:id="r1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": rels(["r1", "worksheet", "worksheets/sheet1.xml"], ["r2", "sharedStrings", "/xl/sharedStrings.xml"], ["r3", "styles", "styles.xml"]),
    "xl/worksheets/sheet1.xml": `<worksheet ${XL}>${sheet}</worksheet>`,
    "xl/sharedStrings.xml": `<sst ${XL}>${o.strings ?? ""}</sst>`,
    "xl/styles.xml": `<styleSheet ${XL}>${o.styles ?? ""}</styleSheet>`,
    ...o.more,
  }), "xlsx");
const word = (body: string, more: Record<string, string> = {}) =>
  readFile(office("word/document.xml", { "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`, ...more }), "docx");
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const p = (s: string) => `<w:p><w:r><w:t xml:space="preserve">${s}</w:t></w:r></w:p>`;
const tc = (s: string, props = "") => `<w:tc><w:tcPr>${props}</w:tcPr>${s}</w:tc>`;

describe("an Excel file", () => {
  it("reads a real one: dates, times, merged cells, and no hidden sheet", async () => {
    expect(await readFile(new Uint8Array(readFileSync("tests/fixtures/exam-timetable.xlsx")), "xlsx")).toEqual({ truncated: false, text: `Sheet: Y2S2
Final Examination Timetable - Year 2 Semester 2 - December 2026

Date | Day | Start | End | Code | Subject | Venue
2026-12-07 | Monday | 09:00 | 12:00 | SE2010 | Software Engineering | Main Hall
2026-12-08 | Tuesday | 09:00 | 12:00 | CS2010 | Data Structures | Main Hall
2026-12-08 | Tuesday | 13:30 | 15:30 | IS2040 | Information Systems Theory | Hall B
2026-12-10 | Thursday | 13:30 | 16:30 | CS2020 | Databases | Hall B
2026-12-11 | Friday | 09:00 | 12:00 | SE2050 | Software Architecture
2026-12-14 | Monday | 09:00 | 11:00 | IT2030 | Internet Application Development | Lab 3` });
  });

  it("shows numbers the way their cells do", async () => {
    const formats = ["d\\-mmm", "[$-409]h:mm AM/PM;@", "d/m/yy h:mm", "[h]:mm", "0%", "General", '"Room "0', "#,##0.00"];
    const styles = `<numFmts>${formats.map((f, i) => `<numFmt numFmtId="${200 + i}" formatCode="${f.replace(/"/g, "&quot;")}"/>`).join("")}</numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${formats.map((_, i) => `<xf numFmtId="${200 + i}"/>`).join("")}<xf numFmtId="14"/><xf numFmtId="20"/></cellXfs>`;
    const n = (s: number, v: string) => `<c s="${s}"><v>${v}</v></c>`;
    const row = `<sheetData><row>${n(1, "46370")}${n(2, "0.5625")}${n(3, "46370.375")}${n(4, "1.25")}${n(5, "0.4")}${n(6, "0.30000000000000004")}${n(7, "12")}${n(8, "1500")}${n(9, "46370")}${n(10, "0.35416666666666669")}</row></sheetData>`;
    const shown = "13:30 | 2026-12-14 09:00 | 30:00 | 40% | 0.3 | 12 | 1500";
    expect(await excel(row, { styles })).toMatchObject({ text: `Sheet: Week\n2026-12-14 | ${shown} | 2026-12-14 | 08:30` });
    // Old Mac files count days from 1904.
    expect(await excel(`<sheetData><row>${n(9, "44908")}</row></sheetData>`, { styles, workbook: '<workbookPr date1904="1"/>' })).toMatchObject({ text: "Sheet: Week\n2026-12-14" });
  });

  it("reads every kind of cell, and leaves out hidden rows and columns", async () => {
    const strings = "<si><r><t>Data </t></r><r><t>Structures</t></r><rPh><t>no</t></rPh></si><si><t>Lab A\nGroup B</t></si>";
    const r = await excel(`<cols><col min="4" max="4" hidden="1"/></cols><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="str"><v>secret</v></c><c r="E1" t="str"><f>"CS"&amp;2010</f><v>CS2010</v></c><c r="F1" t="b"><v>1</v></c><c r="G1" t="d"><v>2026-12-14</v></c></row>
      <row r="2" hidden="1"><c r="A2" t="str"><v>old row</v></c></row>
      <row r="3"><c r="B3" t="str"><v>A &amp; B</v></c></row></sheetData>`, { strings });
    expect(r).toMatchObject({ text: "Sheet: Week\nData Structures |  | Lab A / Group B | CS2010 | TRUE | 2026-12-14\n\n | A &amp; B".replace("&amp;", "&") });
  });

  it("repeats a merged cell in every row and column it covers, and a title once", async () => {
    const r = await excel(`<sheetData><row r="1"><c r="A1" t="str"><v>Year 2</v></c></row><row r="2"><c r="A2" t="str"><v>Day</v></c><c r="B2" t="str"><v>8-9</v></c><c r="C2" t="str"><v>9-10</v></c></row>
      <row r="3"><c r="A3" t="str"><v>Mon</v></c><c r="B3" t="str"><v>CS2010 Lab</v></c></row><row r="4"><c r="C4" t="str"><v>CS2020</v></c></row></sheetData>
      <mergeCells><mergeCell ref="A1:C1"/><mergeCell ref="A3:A4"/><mergeCell ref="B3:C3"/><mergeCell ref="A9:XFD1048576"/></mergeCells>`);
    expect(r).toMatchObject({ text: "Sheet: Week\nYear 2\nDay | 8-9 | 9-10\nMon | CS2010 Lab | CS2010 Lab\nMon |  | CS2020" });
  });

  it("reads at most 60,000 characters and says there was more", async () => {
    const r = await excel(`<sheetData>${`<row>${text("x".repeat(99))}</row>`.repeat(700)}</sheetData>`);
    expect(r).toMatchObject({ truncated: true });
    expect("text" in r && r.text.length).toBe(60_000);
  });
});

describe("a Word file", () => {
  it("reads a real one, with its table's rows and merged cells", async () => {
    expect(await readFile(new Uint8Array(readFileSync("tests/fixtures/assessments.docx")), "docx")).toEqual({ truncated: false, text: `FACULTY OF COMPUTING
Year 2 Semester 2 - continuous assessments
Course | Assessment | Hand in by | How
CS2010 / Data Structures | Assignment 2 | 27 November 2026, 11.59 pm | Upload to the course page
CS2010 / Data Structures | Lab report 5 | 4 December 2026, 5.00 pm | Upload to the course page
SE2050 / Software Architecture | Design document | 30 November 2026 | Email to the lecturer
No late submissions are accepted.
Issued by the Examinations Unit` });
  });

  it("reads what a person sees: no deleted, moved or hidden text, a text box once, headers and footnotes", async () => {
    const header = (s: string) => `<w:hdr ${W}>${p(s)}</w:hdr>`;
    const r = await word(`
      <w:p><w:pPr><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>Due</w:t><w:tab/><w:t>27</w:t></w:r><w:del><w:r><w:delText>28</w:delText></w:r></w:del><w:ins><w:r><w:t xml:space="preserve"> Nov</w:t></w:r></w:ins><w:moveFrom><w:r><w:t>moved</w:t></w:r></w:moveFrom><w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r><w:r><w:rPr><w:vanish w:val="0"/></w:rPr><w:br/><w:t>shown</w:t></w:r><w:r><w:instrText>HYPERLINK "http://example.invalid"</w:instrText></w:r></w:p>
      <w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps">${p("In a box")}</mc:Choice><mc:Fallback>${p("In a box")}</mc:Fallback></mc:AlternateContent></w:r></w:p>`, {
      "word/_rels/document.xml.rels": rels(["i", "image", "media/100%.png"], ["h1", "header", "header1.xml"], ["h2", "header", "header2.xml"], ["f", "footnotes", "footnotes.xml"], ["x", "header", "http://example.invalid/h.xml", "External"]),
      "word/header1.xml": header("Year 2"), "word/header2.xml": header("Year 2"),
      "word/footnotes.xml": `<w:footnotes ${W}><w:footnote>${p("* moved to Hall B")}</w:footnote></w:footnotes>`,
    });
    expect(r).toEqual({ truncated: false, text: "Year 2\n\nDue  27 Nov\nshown\nIn a box\n\n* moved to Hall B" });
  });

  it("keeps a timetable grid's columns, with cells merged both ways and a table inside a cell", async () => {
    const r = await word(`<w:tbl>
      <w:tr>${tc(p("Time"))}${tc(p("Mon"))}${tc(p("Tue"))}</w:tr>
      <w:tr>${tc(p("8-9"))}${tc(p("CS2010") + p("Lab 3"), '<w:vMerge w:val="restart"/>')}${tc("<w:p/>")}</w:tr>
      <w:tr>${tc(p("9-10"))}${tc("<w:p/>", "<w:vMerge/>")}${tc(`<w:tbl><w:tr>${tc(p("A"))}${tc(p("B"))}</w:tr></w:tbl><w:p/>`)}</w:tr>
      <w:tr>${tc(p("10-11"))}${tc(p("Lunch"), '<w:gridSpan w:val="2"/>')}</w:tr>
      <w:tr><w:trPr><w:gridBefore w:val="2"/></w:trPr>${tc(p("CS2020"))}</w:tr></w:tbl>`);
    expect(r).toMatchObject({ text: "Time | Mon | Tue\n8-9 | CS2010 / Lab 3\n9-10 | CS2010 / Lab 3 | A | B\n10-11 | Lunch | Lunch\n |  | CS2020" });
  });
});

describe("an Office file that can't be read", () => {
  it("refuses a zip bomb while unpacking it", async () => {
    const bomb = Buffer.concat([Buffer.from(`<worksheet ${XL}><sheetData>`), Buffer.alloc(120e6, "<row></row>\n"), Buffer.from("</sheetData></worksheet>")]);
    const started = Date.now();
    const file = office("xl/workbook.xml", { "xl/workbook.xml": `<workbook ${XL}><sheets><sheet name="A" r:id="r1"/></sheets></workbook>`, "xl/_rels/workbook.xml.rels": rels(["r1", "worksheet", "b.xml"]), "xl/b.xml": bomb });
    expect(file.length).toBeLessThan(5e6);
    const packed = Date.now() - started;
    expect(await readFile(file, "xlsx")).toEqual({ problem: "failed" });
    expect(Date.now() - started - packed).toBeLessThan(55_000); // refused by the cap, not by the time limit
  }, 90_000);

  it("counts all of a file's parts towards the cap, and reads a big file under it", async () => {
    const sheet = (mb: number) => Buffer.concat([Buffer.from(`<worksheet ${XL}>`), Buffer.alloc(mb * 1024 * 1024, "<row> </row>   \n"), Buffer.from(`<sheetData><row>${text("CS2010")}</row></sheetData></worksheet>`)]);
    const of = (...mb: number[]) => office("xl/workbook.xml", {
      "xl/workbook.xml": `<workbook ${XL}><sheets>${mb.map((_, i) => `<sheet name="S${i}" r:id="r${i}"/>`).join("")}</sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": rels(...mb.map((_, i) => [`r${i}`, "worksheet", `s${i}.xml`] as [string, string, string])),
      ...Object.fromEntries(mb.map((n, i) => [`xl/s${i}.xml`, sheet(n)])),
    });
    expect(await readFile(of(24, 24), "xlsx")).toMatchObject({ text: "Sheet: S0\nCS2010\n\nSheet: S1\nCS2010" });
    expect(await readFile(of(26, 26), "xlsx")).toEqual({ problem: "failed" });
  }, 90_000);

  it("says so for old formats, a password, damage, and a file with no text", async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3]);
    for (const ext of ["doc", "xls", "docx", "xlsx"]) expect(await readFile(ole, ext)).toEqual({ problem: "failed" });
    expect(await readFile(readFileSync("tests/fixtures/assessments.docx").subarray(0, 3000), "docx")).toEqual({ problem: "failed" });
    expect(await word("<w:p><w:r><w:t>cut off")).toEqual({ problem: "failed" });
    expect(await word("<w:p/>")).toEqual({ problem: "no_text" });
    expect(await excel("<sheetData/>")).toEqual({ problem: "no_text" });
  });

  it("never opens macros, and doesn't follow a link out of the file", async () => {
    const more = { "xl/vbaProject.bin": Buffer.from("not even a macro"), "xl/externalLinks/externalLink1.xml": "<broken" };
    expect(await excel(`<sheetData><row>${text("CS2010")}</row></sheetData>`, { more })).toMatchObject({ text: "Sheet: Week\nCS2010" });
    const outside = office("xl/workbook.xml", { "xl/workbook.xml": `<workbook ${XL}><sheets><sheet name="A" r:id="r1"/><sheet name="B" r:id="r2"/></sheets></workbook>`, "xl/_rels/workbook.xml.rels": rels(["r1", "worksheet", "file:///etc/hostname", "External"], ["r2", "worksheet", "s.xml"]), "xl/s.xml": `<worksheet ${XL}><sheetData><row>${text("in the file")}</row></sheetData></worksheet>` });
    expect(await readFile(outside, "xlsx")).toMatchObject({ text: "Sheet: B\nin the file" });
  });
});

it("the evaluation cases for Word and Excel hold what the reader really makes of those files", async () => {
  for (const [id, file] of [["file-excel-exam-timetable", "exam-timetable.xlsx"], ["file-word-assessments", "assessments.docx"]] as const) {
    const { thread } = JSON.parse(readFileSync(`tests/ai-eval/synthetic/${id}.json`, "utf8"));
    expect(await readFile(new Uint8Array(readFileSync(`tests/fixtures/${file}`)), file.split(".")[1]!)).toMatchObject({ text: thread[0].file.text });
  }
});

describe("in production", () => {
  it("runs from the worker's built file too", async () => {
    const out = mkdtempSync(join(process.cwd(), "node_modules/.cache-read-file-"));
    execFileSync("npx", ["esbuild", "t=tests/fixtures/read-file-built.ts", "read-pdf-child=src/worker/files/read-pdf-child.ts", "read-office-child=src/worker/files/read-office-child.ts", "--bundle", "--platform=node", "--target=node22", "--format=esm", `--outdir=${out}`, "--packages=external", "--log-level=error"]);
    const read = (ext: string, input: Uint8Array) => JSON.parse(execFileSync("node", [join(out, "t.js"), ext], { input }).toString());
    const all = [read("pdf", makePdf([timetable])), read("xlsx", readFileSync("tests/fixtures/exam-timetable.xlsx")), read("docx", readFileSync("tests/fixtures/assessments.docx"))];
    execFileSync("rm", ["-r", out]);
    for (const r of all) expect(r).toMatchObject({ truncated: false, text: expect.stringContaining("CS2010") });
  });
});
