// The PDF reader's own process (#134), started by read-file.ts: a PDF on stdin, its JSON answer on stdout, and on a second line the pages that are pictures (#234). It parses a
// file someone else made, so it has a small heap, a time limit and no secrets, and nothing it does can stop the worker.
import { buffer } from "node:stream/consumers";
import { getDocumentProxy, inspectPages } from "unpdf";

const PAGE_BY_PAGE = process.argv[2] === "pages"; // a lecture file (#259), not a Class File (F10)
const MAX_PAGES = PAGE_BY_PAGE ? 200 : 40;
const MAX_CHARS = PAGE_BY_PAGE ? 300_000 : 60_000;
const LITTLE_TEXT = 300; // characters without spaces: a title above a scanned table, not a page of text
const LARGE_PICTURE = 0.25; // of the page: a table, not a logo
const LOOK_MS = 20_000;
const COLUMN_GAP = "  ";
type Word = { str: string; x: number; y: number; width: number; fontSize: number }; // points, from the bottom left

/**
 * The way most of a page's text runs, in quarter turns: a page shown upright is often stored sideways, with its text
 * running up. Turning the text back puts its rows and columns right again.
 */
function upright(words: (Word & { turn: number })[]): Word[] {
  const letters = [0, 0, 0, 0];
  for (const w of words) letters[w.turn]! += w.str.length;
  const turn = letters.indexOf(Math.max(...letters));
  return words.map((w) => ({ ...w, ...[{ x: w.x, y: w.y }, { x: w.y, y: -w.x }, { x: -w.x, y: -w.y }, { x: -w.y, y: w.x }][turn] }));
}

/**
 * One page as plain text with every word where it stands on the page, like `pdftotext -layout`: a PDF keeps text in
 * any order, and a table is only readable when each cell stays in its row and under its heading.
 */
function pageText(words: Word[]) {
  if (!words.length) return "";
  const charWidths = words.map((w) => w.width / w.str.length).filter((n) => n > 0).sort((a, b) => a - b);
  const charWidth = charWidths[Math.floor(charWidths.length / 2)] ?? 5;
  const left = Math.min(...words.map((w) => w.x));
  const rows: { y: number; words: Word[] }[] = [];
  for (const w of words.sort((a, b) => b.y - a.y)) {
    const row = rows.at(-1);
    if (row && row.y - w.y < w.fontSize / 2) row.words.push(w);
    else rows.push({ y: w.y, words: [w] });
  }
  return rows
    .map((r) => {
      let line = "", end = 0;
      for (const w of r.words.sort((a, b) => a.x - b.x)) {
        const gap = line ? w.x - end : 0;
        const column = Math.round((w.x - left) / charWidth);
        if (!line || gap > w.fontSize) line = (line && line + COLUMN_GAP).padEnd(column);
        else if (gap > w.fontSize / 5) line += " ";
        line += w.str;
        end = w.x + w.width;
      }
      return line.trimEnd();
    })
    .join("\n");
}

const pdf = await getDocumentProxy(new Uint8Array(await buffer(process.stdin)), { verbosity: 0 });
let text = "";
const pages: { page: number; text: string }[] = [];
let page = 0;
const little: number[] = [];
while (page < Math.min(pdf.numPages, MAX_PAGES) && text.length <= MAX_CHARS) {
  // One page at a time, so a long file never holds all its pages in memory.
  const p = await pdf.getPage(++page);
  const { items } = await p.getTextContent();
  const words = items.flatMap((i) => ("str" in i && i.str.trim() ? [{ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, fontSize: Math.hypot(i.transform[2], i.transform[3]), turn: (Math.round(Math.atan2(i.transform[1], i.transform[0]) / (Math.PI / 2)) + 4) % 4 }] : []));
  if (words.reduce((n, w) => n + w.str.replace(/\s/g, "").length, 0) < LITTLE_TEXT) little.push(page);
  const own = pageText(upright(words));
  if (own.trim() && text.length < MAX_CHARS) pages.push({ page, text: own.slice(0, MAX_CHARS - text.length) });
  text += (text && "\n\n") + own;
  p.cleanup();
}
const say = (o: object) => new Promise<void>((done) => process.stdout.write(`${JSON.stringify(o)}\n`, () => done()));
if (!text.trim()) await say({ problem: "no_text", pages: pdf.numPages });
else if (PAGE_BY_PAGE) await say({ pages, truncated: text.length > MAX_CHARS || page < pdf.numPages });
else {
  // Said before looking at pictures: one too big for this process then costs neither the text nor the page.
  await say({ text: text.slice(0, MAX_CHARS), truncated: text.length > MAX_CHARS || page < pdf.numPages, pictures: little });
  const until = Date.now() + LOOK_MS;
  const pictures: number[] = [];
  for (const n of little) if (Date.now() > until || (await inspectPages(pdf, { pages: [n] })).pages[0]!.imageCoverage >= LARGE_PICTURE) pictures.push(n);
  if (little.length) await say({ pictures });
}
process.exit(0);
