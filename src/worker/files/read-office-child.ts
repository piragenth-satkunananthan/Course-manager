// The Word and Excel reader's own process (#135), started by read-file.ts like the PDF one: a .docx or .xlsx on stdin,
// one JSON answer on stdout. Both are zips of XML. Only the parts with text are unpacked, bit by bit, so a zip bomb stops
// at the cap. Macros are never opened, and a link to anything outside the file is never followed.
import { buffer } from "node:stream/consumers";
import { createInflateRaw } from "node:zlib";
import sax from "sax";

const PAGE_BY_PAGE = process.argv[2] === "pages"; // a lecture file (#259, #260), not a Class File (F10)
const MAX_CHARS = PAGE_BY_PAGE ? 300_000 : 60_000;
const MAX_SLIDES = 200;
const PIECE = 2_500; // characters: a Word file doesn't say where its pages end
const MAX_UNPACKED = 50 * 1024 * 1024;

const zip = await buffer(process.stdin);
const parts = new Map<string, { at: number; size: number; packed: boolean }>(); // by lower-case name: Office ignores case
const end = zip.lastIndexOf("PK\x05\x06", undefined, "latin1");
if (end < 0) throw new Error("not a zip"); // a password-protected file isn't one
for (let n = zip.readUInt16LE(end + 10), at = zip.readUInt32LE(end + 16); n > 0; n--) {
  if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("damaged zip");
  const [name, extra, comment] = [28, 30, 32].map((o) => zip.readUInt16LE(at + o)) as [number, number, number];
  parts.set(zip.toString("utf8", at + 46, at + 46 + name).toLowerCase(), { at: zip.readUInt32LE(at + 42), size: zip.readUInt32LE(at + 20), packed: zip.readUInt16LE(at + 10) !== 0 });
  at += 46 + name + extra + comment;
}

let unpacked = 0;
async function* unpack(name: string) {
  const p = parts.get(name.toLowerCase());
  if (!p) throw new Error("part missing");
  const start = p.at + 30 + zip.readUInt16LE(p.at + 26) + zip.readUInt16LE(p.at + 28);
  const data = zip.subarray(start, start + p.size);
  const inflate = createInflateRaw();
  if (p.packed) inflate.end(data);
  for await (const chunk of p.packed ? inflate : [data]) {
    unpacked += chunk.length;
    if (unpacked > MAX_UNPACKED) throw new Error("unpacks to too much");
    yield chunk as Buffer;
  }
}

type Attributes = Record<string, string | undefined>;
/** `path`: the open tags, innermost last. Names are without their prefix, which differs by the program that wrote the file. */
type Handlers = { open?: (tag: string, a: Attributes, path: string[]) => void; text?: (s: string, path: string[]) => void; close?: (tag: string, path: string[]) => void };
async function parse(part: string, on: Handlers) {
  const parser = sax.parser(true, { xmlns: true });
  const path: string[] = [];
  parser.onerror = (e) => {
    throw e;
  };
  parser.onopentag = (t) => {
    path.push((t as sax.QualifiedTag).local);
    on.open?.(path.at(-1)!, Object.fromEntries(Object.values((t as sax.QualifiedTag).attributes).sort((a, b) => Number(!!a.prefix) - Number(!!b.prefix)).map((a) => [a.local, a.value])), path);
  };
  parser.ontext = parser.oncdata = (s) => on.text?.(s, path);
  parser.onclosetag = () => {
    on.close?.(path.at(-1)!, path);
    path.pop();
  };
  const decoder = new TextDecoder();
  for await (const chunk of unpack(part)) parser.write(decoder.decode(chunk, { stream: true }));
  parser.close();
}

const READ = ["officeDocument", "worksheet", "sharedStrings", "styles", "header", "footnotes", "slide", "notesSlide", "diagramData"];
/** The parts to read that `part` ("" for the file itself) points to. What is outside the file is left out. */
async function related(part: string) {
  const [, dir, name] = /^(.*\/)?([^/]*)$/.exec(part)!;
  const rels = `${dir ?? ""}_rels/${name}.rels`;
  const out: { id?: string; type: string; part: string }[] = [];
  if (parts.has(rels.toLowerCase())) await parse(rels, {
    open: (tag, a) => {
      const type = a.Type?.split("/").pop() ?? "";
      if (tag === "Relationship" && READ.includes(type) && a.TargetMode !== "External") out.push({ id: a.Id, type, part: decodeURIComponent(new URL(a.Target!, `file:///${dir ?? ""}`).pathname.slice(1)) });
    },
  });
  return out;
}

let size = 0;
let cut = false;
/** Keeps text until there is enough. The file is still read to its end, because Excel names the merged cells last. */
function keep(s: string) {
  if (size < MAX_CHARS) {
    size += s.length;
    return s;
  }
  cut ||= !!s.trim();
  return "";
}

type Rows = Map<number, Map<number, string>>; // by row and column; empty cells aren't in it
type Merge = { top: number; left: number; bottom: number; right: number };
/**
 * One line per row, with "|" between its cells. A merged cell's value is repeated in every row and column it covers, so
 * each row can be read by itself; a title across the whole table is written once.
 */
function table(rows: Rows, merges: Merge[]) {
  const columns = [...new Set([...rows.values()].flatMap((r) => [...r.keys()]))].sort((a, b) => a - b);
  const titles = new Set([...rows].filter(([, r]) => r.size === 1).map(([n]) => n)); // if its one cell covers every column
  for (const m of merges) {
    const value = rows.get(m.top)?.get(m.left);
    if (value) for (const [n, row] of rows) if (n >= m.top && n <= m.bottom) for (const c of columns) if (c >= m.left && c <= m.right) row.set(c, value);
  }
  let before = -1;
  return [...rows]
    .map(([n, row]) => {
      const gap = before >= 0 && n > before + 1 ? "\n" : "";
      before = n;
      const isTitle = titles.has(n) && row.size === columns.length && new Set(row.values()).size === 1;
      return gap + (isTitle ? row.get(columns[0]!) : columns.slice(0, columns.findLastIndex((c) => row.has(c)) + 1).map((c) => row.get(c) ?? "").join(" | "));
    })
    .join("\n");
}
const oneLine = (s: string) => s.trim().replace(/\s*\n\s*/g, " / ");
const isOn = (value: string | undefined) => value === "1" || value === "true";

/** A part of a Word file as it reads on paper: deleted, moved-away and hidden text is left out. */
async function wordText(part: string) {
  const blocks: string[][] = [[]]; // the page, then each open table cell
  const paragraphs: string[] = []; // more than one is open inside a text box
  const tables: { rows: Rows; merges: Merge[]; down: Map<number, Merge>; row: number; column: number; span: number; vertical?: string }[] = [];
  let skipping = 0;
  let hidden = false;
  const add = (s: string) => {
    if (!skipping && !hidden && paragraphs.length) paragraphs[paragraphs.length - 1] += keep(s);
  };
  // A text box is written twice, the second time for old programs.
  const isSkipped = (tag: string) => tag === "Fallback" || tag === "moveFrom";
  await parse(part, {
    open: (tag, a, path) => {
      const parent = path.at(-2);
      const t = tables.at(-1);
      if (isSkipped(tag)) skipping++;
      else if (tag === "p") paragraphs.push("");
      else if (tag === "r") hidden = false;
      else if (tag === "vanish" && parent === "rPr" && path.at(-3) === "r") hidden = !["0", "false", "off"].includes(a.val ?? "");
      else if (tag === "tab" && parent === "r") add("  ");
      else if ((tag === "br" || tag === "cr") && parent === "r") add("\n");
      else if (tag === "noBreakHyphen") add("-");
      else if (tag === "tbl") tables.push({ rows: new Map(), merges: [], down: new Map(), row: -1, column: 0, span: 1 });
      else if (!t) return;
      else if (tag === "tr") [t.row, t.column] = [t.row + 1, 0];
      else if (tag === "gridBefore") t.column += Number(a.val) || 0;
      else if (tag === "tc") {
        blocks.push([]);
        [t.span, t.vertical] = [1, undefined];
      }
      else if (tag === "gridSpan") t.span = Number(a.val) || 1;
      else if (tag === "vMerge") t.vertical = a.val ?? "continue";
    },
    text: (s, path) => {
      if (path.at(-1) === "t") add(s);
    },
    close: (tag) => {
      if (isSkipped(tag)) skipping--;
      else if (tag === "p") {
        const text = paragraphs.pop()!;
        if (text.trim()) blocks.at(-1)!.push(text.trimEnd());
      } else if (tag === "tc") {
        const t = tables.at(-1)!;
        const cell = oneLine(blocks.pop()!.join("\n"));
        const above = t.vertical === "continue" ? t.down.get(t.column) : undefined;
        if (above) above.bottom = t.row;
        else {
          const m = { top: t.row, left: t.column, bottom: t.row, right: t.column + t.span - 1 };
          if (cell) t.rows.set(t.row, (t.rows.get(t.row) ?? new Map<number, string>()).set(t.column, cell));
          if (t.vertical || t.span > 1) t.merges.push(m);
          t.down.set(t.column, m);
        }
        t.column += t.span;
      } else if (tag === "tbl") {
        const t = tables.pop()!;
        blocks.at(-1)!.push(table(t.rows, t.merges));
      }
    },
  });
  return blocks[0]!.filter(Boolean).join("\n");
}

const BUILT_IN: Record<number, string> = { 9: "0%", 10: "0.00%", 14: "d/m/y", 15: "d/m/y", 16: "d/m", 17: "m/y", 18: "h:m", 19: "h:m", 20: "h:m", 21: "h:m", 22: "d/m/y h:m", 45: "m:s", 46: "[h]:m", 47: "m:s" };
/** A number the way its cell shows it, where that matters: Excel stores a date, a time and a percentage as plain numbers. */
function shown(value: string, format: string, day0: number) {
  const n = Number(value);
  if (!value || !Number.isFinite(n)) return value;
  // Without its quoted words, escaped and filling characters, and colours; only the first form, for a positive number.
  const code = format.replace(/"[^"]*"|\\.|[_*].|\[(?!h+\]|m+\]|s+\])[^\]]*\]|am\/pm|a\/p/gi, "").split(";")[0]!.toLowerCase();
  const time = /[hs]/.test(code);
  const date = /[yd]/.test(code) || (!time && code.includes("m"));
  const seconds = Math.round(n * 86_400);
  if (code.includes("[") && n >= 0) return `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}`; // a length of time
  if ((!date && !time) || n < (date ? 1 : 0) || n >= 2_900_000) return code.includes("%") ? `${Number((n * 100).toPrecision(15))}%` : String(Number(n.toPrecision(15)));
  const iso = new Date(day0 + seconds * 1000).toISOString();
  return [date && iso.slice(0, 10), time && iso.slice(11, seconds % 60 ? 19 : 16)].filter(Boolean).join(" ");
}
const columnOf = (ref: string) => [...ref.replace(/[^A-Z]/g, "")].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0);
const rowOf = (ref: string) => Number(ref.replace(/\D/g, ""));

/** Every sheet, row and column a person sees on opening the file. */
async function excelText(workbook: string) {
  const links = await related(workbook);
  const sheets: { name: string; part: string }[] = [];
  let day0 = Date.UTC(1899, 11, 30);
  await parse(workbook, {
    open: (tag, a) => {
      if (tag === "workbookPr" && isOn(a.date1904)) day0 = Date.UTC(1904, 0, 1);
      const sheet = tag === "sheet" && (a.state ?? "visible") === "visible" && links.find((l) => l.id === a.id && l.type === "worksheet");
      if (sheet) sheets.push({ name: a.name ?? "", part: sheet.part });
    },
  });

  const strings: string[] = [];
  const shared = links.find((l) => l.type === "sharedStrings");
  if (shared) await parse(shared.part, {
    open: (tag) => void (tag === "si" && strings.push("")),
    text: (s, path) => {
      if (path.at(-1) === "t" && !path.includes("rPh")) strings[strings.length - 1] += s;
    },
  });

  const formats = new Map(Object.entries(BUILT_IN).map(([id, f]) => [Number(id), f]));
  const styles: number[] = [];
  const styled = links.find((l) => l.type === "styles");
  if (styled) await parse(styled.part, {
    open: (tag, a, path) => {
      if (tag === "numFmt" && path.at(-2) === "numFmts") formats.set(Number(a.numFmtId), a.formatCode ?? "");
      if (tag === "xf" && path.at(-2) === "cellXfs") styles.push(Number(a.numFmtId));
    },
  });

  const out: string[] = [];
  for (const { name, part } of sheets) {
    const rows: Rows = new Map();
    const merges: Merge[] = [];
    const hiddenColumns: [number, number][] = [];
    let row = 0, column = 0, hiddenRow = false, cell: Attributes = {}, value = "";
    await parse(part, {
      open: (tag, a) => {
        if (tag === "col" && isOn(a.hidden)) hiddenColumns.push([Number(a.min), Number(a.max)]);
        else if (tag === "row") [row, column, hiddenRow] = [a.r ? Number(a.r) : row + 1, 0, isOn(a.hidden)];
        else if (tag === "c") [cell, value, column] = [a, "", a.r ? columnOf(a.r) : column + 1];
        else if (tag === "mergeCell" && a.ref) {
          const [from, to = from] = a.ref.split(":") as [string, string?];
          merges.push({ top: rowOf(from), left: columnOf(from), bottom: rowOf(to), right: columnOf(to) });
        }
      },
      text: (s, path) => {
        // <v> holds the value, also a formula's last result; <is><t> holds text written in the cell itself.
        if (path.at(-1) === "v" || (path.at(-1) === "t" && path.includes("is") && !path.includes("rPh"))) value += s;
      },
      close: (tag) => {
        if (tag !== "c" || hiddenRow || hiddenColumns.some(([a, b]) => column >= a && column <= b)) return;
        const text = cell.t === "s" ? (strings[Number(value)] ?? "") : cell.t === "b" ? (value === "1" ? "TRUE" : "FALSE") : !cell.t || cell.t === "n" ? shown(value, formats.get(styles[Number(cell.s ?? 0)] ?? 0) ?? "", day0) : value;
        const kept = keep(oneLine(text));
        if (kept) rows.set(row, (rows.get(row) ?? new Map<number, string>()).set(column, kept));
      },
    });
    if (rows.size) out.push(`Sheet: ${name}\n${table(rows, merges)}`);
  }
  return out.join("\n\n");
}

/** What a slide, its notes or its diagram says: a line per paragraph, and per table row. Null for a hidden slide. */
async function slideText(part: string) {
  const lines: string[] = [];
  let cells: string[] | null = null;
  let line = "", skipping = 0, hidden = false;
  await parse(part, {
    open: (tag, a) => {
      if (tag === "sld") hidden = a.show === "0" || a.show === "false";
      else if (tag === "Fallback" || tag === "fld") skipping++; // fld: the slide's number or the date
      else if (tag === "tr") cells = [];
      else if (tag === "tc") cells?.push("");
      else if (tag === "br") line += "\n";
      else if (tag === "p") line = "";
    },
    text: (s, path) => {
      if (path.at(-1) === "t" && !skipping && !hidden) line += keep(s);
    },
    close: (tag) => {
      if (tag === "Fallback" || tag === "fld") skipping--;
      else if (tag === "p" && line.trim()) {
        if (cells?.length) cells[cells.length - 1] += (cells.at(-1) && " / ") + oneLine(line);
        else lines.push(line.trim());
      } else if (tag === "tr" && cells) {
        if (cells.some(Boolean)) lines.push(cells.join(" | "));
        cells = null;
      }
    },
  });
  return hidden ? null : lines.join("\n");
}

/** Every slide that is shown, numbered as PowerPoint numbers them, with its speaker notes. */
async function slides(presentation: string) {
  const all = await related(presentation);
  const order: string[] = [];
  await parse(presentation, {
    open: (tag, a, path) => {
      const slide = tag === "sldId" && path.at(-2) === "sldIdLst" && all.find((l) => l.id === a.id && l.type === "slide");
      if (slide) order.push(slide.part);
    },
  });
  const pages: { page: number; text: string }[] = [];
  for (const [i, part] of order.slice(0, MAX_SLIDES).entries()) {
    const own = await slideText(part);
    if (own === null) continue;
    const more = await related(part);
    const diagrams: string[] = [];
    for (const d of more.filter((l) => l.type === "diagramData")) diagrams.push((await slideText(d.part)) ?? "");
    const notes = more.find((l) => l.type === "notesSlide");
    const said = notes ? await slideText(notes.part) : "";
    const text = [own, ...diagrams, said && `Speaker notes: ${said}`].filter(Boolean).join("\n");
    if (text) pages.push({ page: i + 1, text });
  }
  cut ||= order.length > MAX_SLIDES;
  return pages;
}

/** Whole lines together, in pieces of about a page. */
function pieces(text: string) {
  const out: string[] = [];
  for (const line of text.split("\n").flatMap((l) => l.match(new RegExp(`[^]{1,${PIECE}}`, "g")) ?? [""]))
    if (out.length && out.at(-1)!.length + line.length < PIECE) out[out.length - 1] += `\n${line}`;
    else out.push(line);
  return out.flatMap((t, i) => (t.trim() ? [{ page: i + 1, text: t.trim() }] : []));
}

const main = (await related("")).find((l) => l.type === "officeDocument")!.part;
const links = await related(main);
const finish = (o: object) => process.stdout.write(JSON.stringify(o), () => process.exit(0));
let text = "";
let pages: { page: number; text: string }[] = [];
if (PAGE_BY_PAGE && links.some((l) => l.type === "slide")) pages = await slides(main);
else if (links.some((l) => l.type === "worksheet")) text = await excelText(main);
else {
  // A title is often in the header and a "*moved" in a footnote. The same header is written again for other pages.
  const read = [];
  for (const part of [...links.filter((l) => l.type === "header").map((l) => l.part), main, ...links.filter((l) => l.type === "footnotes").map((l) => l.part)]) read.push(await wordText(part));
  text = [...new Set(read)].filter(Boolean).join("\n\n");
}
if (PAGE_BY_PAGE) {
  if (!pages.length) pages = pieces(text.slice(0, MAX_CHARS));
  finish(pages.length ? { pages: pages, truncated: cut || text.length > MAX_CHARS } : { problem: "no_text" });
} else finish(text.trim() ? { text: text.slice(0, MAX_CHARS), truncated: cut || text.length > MAX_CHARS } : { problem: "no_text" });
