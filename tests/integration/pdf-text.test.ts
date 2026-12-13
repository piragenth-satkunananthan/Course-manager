// Seam: readPdf (#134): a real PDF through the real child process. Files come from other people, so a bad one must end
// as a plain answer, never as an error in the worker.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readPdf } from "../../src/worker/files/read-pdf";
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

describe("readPdf", () => {
  it("keeps the rows and columns of a table", async () => {
    const r = await readPdf(makePdf([timetable]));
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
    expect(await readPdf(makePdf([timetable], { sideways: true }))).toEqual(await readPdf(makePdf([timetable])));
  });

  it("reads the first 40 pages and at most 60,000 characters, and says there was more", async () => {
    const long = await readPdf(makePdf(Array.from({ length: 41 }, (_, i) => [{ x: 50, y: 800, text: `page ${i + 1}.` }])));
    expect(long).toMatchObject({ truncated: true, text: expect.stringContaining("page 40.") });
    expect(long).not.toMatchObject({ text: expect.stringContaining("page 41.") });
    const dense = await readPdf(makePdf(Array.from({ length: 20 }, () => Array.from({ length: 60 }, (_, i) => ({ x: 20, y: 810 - i * 13, text: "x".repeat(90) })))));
    expect(dense).toMatchObject({ truncated: true });
    expect("text" in dense && dense.text.length).toBe(60_000);
  });

  it("says why a file can't be read: no text, a password, or not a PDF", async () => {
    expect(await readPdf(makePdf([[]]))).toEqual({ problem: "no_text" });
    expect(await readPdf(new Uint8Array(readFileSync("tests/fixtures/password.pdf")))).toEqual({ problem: "failed" });
    expect(await readPdf(new Uint8Array(Buffer.from("%PDF-1.4 nonsense")))).toEqual({ problem: "failed" });
  });

  it.each([
    ["crashes", "process.abort()"],
    ["runs out of memory", "const a = []; for (;;) a.push(new Array(1e6).fill({}))"],
    ["hangs", "setInterval(() => {}, 1000)"],
    ["answers nonsense", "process.stdout.write('{\"text\": 5}')"],
    ["never stops talking", "const x = 'x'.repeat(1e6); const go = () => { while (process.stdout.write(x)); process.stdout.once('drain', go); }; go()"],
  ])("a reader that %s ends as couldn't read, and this process carries on", async (_, body) => {
    expect(await readPdf(makePdf([timetable]), { script: child(body), timeoutMs: 3_000 })).toEqual({ problem: "failed" });
  });

  it("limits all of the reader's memory, not only its JavaScript heap", async () => {
    // Buffers live outside the heap: without a system limit this one reaches 600 MB and answers.
    const body = "const a = []; for (let i = 0; i < 60; i++) a.push(new Uint8Array(10e6).fill(1)); process.stdout.write(JSON.stringify({ text: String(a.length), truncated: false }))";
    expect(await readPdf(makePdf([timetable]), { script: child(body) })).toEqual({ problem: "failed" });
    // So that, if the container still runs out, the system stops the reader and not the worker.
    const score = "import { readFileSync } from 'node:fs'; process.stdout.write(JSON.stringify({ text: readFileSync('/proc/self/oom_score_adj', 'utf8'), truncated: false }))";
    expect(await readPdf(makePdf([timetable]), { script: child(score) })).toEqual({ text: "1000\n", truncated: false });
  });

  it("survives a small PDF that unpacks to hundreds of megabytes", async () => {
    const packed = deflateSync(Buffer.alloc(400e6, "BT /F1 10 Tf (x) Tj ET\n"));
    const head = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>\nendobj\n";
    const bomb = Buffer.concat([Buffer.from(`${head}4 0 obj\n<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`), packed, Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF")]);
    expect(bomb.length).toBeLessThan(5e6);
    expect(await readPdf(new Uint8Array(bomb))).toEqual({ problem: "failed" });
  }, 30_000); // packing 400 MB takes a few seconds

  it("gives the reader none of the worker's secrets", async () => {
    process.env.READ_PDF_TEST_SECRET = "s3cret";
    const body = "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ text: Object.keys(process.env).join(), truncated: false })))";
    const r = await readPdf(makePdf([timetable]), { script: child(body) });
    delete process.env.READ_PDF_TEST_SECRET;
    expect("text" in r && r.text).not.toMatch(/SECRET|DATABASE|KEY/);
  });

  it("runs from the worker's built file too", async () => {
    const out = mkdtempSync(join(process.cwd(), "node_modules/.cache-read-pdf-"));
    execFileSync("npx", ["esbuild", "t=tests/fixtures/read-pdf-built.ts", "read-pdf-child=src/worker/files/read-pdf-child.ts", "--bundle", "--platform=node", "--target=node22", "--format=esm", `--outdir=${out}`, "--packages=external", "--log-level=error"]);
    const r = JSON.parse(execFileSync("node", [join(out, "t.js")], { input: makePdf([timetable]) }).toString());
    execFileSync("rm", ["-r", out]);
    expect(r).toMatchObject({ truncated: false, text: expect.stringContaining("CS2010") });
  });
});
