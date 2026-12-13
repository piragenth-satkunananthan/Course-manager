// The PDF reader's own process (#134), started by read-pdf.ts: a PDF on stdin, one JSON answer on stdout. It parses a
// file someone else made, so it has a small heap, a time limit and no secrets, and nothing it does can stop the worker.
import { buffer } from "node:stream/consumers";
import { getDocumentProxy } from "unpdf";

const MAX_PAGES = 40;
const MAX_CHARS = 60_000; // F10
const COLUMN_GAP = "  ";
type Word = { str: string; x: number; y: number; width: number; fontSize: number }; // points, from the bottom left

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
let page = 0;
while (page < Math.min(pdf.numPages, MAX_PAGES) && text.length <= MAX_CHARS) {
  // One page at a time, so a long file never holds all its pages in memory.
  const p = await pdf.getPage(++page);
  const { items } = await p.getTextContent();
  const words = items.flatMap((i) => ("str" in i && i.str.trim() ? [{ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, fontSize: Math.hypot(i.transform[2], i.transform[3]) }] : []));
  text += (text && "\n\n") + pageText(words);
  p.cleanup();
}
process.stdout.write(JSON.stringify(text.trim() ? { text: text.slice(0, MAX_CHARS), truncated: text.length > MAX_CHARS || page < pdf.numPages } : { problem: "no_text" }), () => process.exit(0));
