// Runs in a browser page: the website's own editor, asked what each key does in each made-up Note.
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { noteBodyProblem, toStoredDoc } from "@/shared/schemas/note";
import { notes, untidy } from "./make-notes";

// The same settings as src/components/app/note-editor.tsx
const extensions = [StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false, autolink: true } })];
const open = (content: object) => new Editor({ element: document.createElement("div"), extensions, content });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function blocksOf(e: Editor) {
  const out: { pos: number; size: number; cuts: number[] }[] = [];
  e.state.doc.descendants((n, pos) => {
    if (!n.isTextblock) return;
    const cuts = new Set([0, 1, n.content.size - 1, n.content.size]);
    n.forEach((_, o) => [o, o + 1].forEach((x) => cuts.add(x)));
    const text = n.textBetween(0, n.content.size, "", "\n");
    const inEmoji = (c: number) => /[\ud800-\udbff]/.test(text[c - 1] ?? "") && /[\udc00-\udfff]/.test(text[c] ?? "");
    out.push({ pos: pos + 1, size: n.content.size, cuts: [...cuts].filter((c) => c >= 0 && c <= n.content.size && !inEmoji(c)).sort((a, b) => a - b) });
  });
  return out;
}
type Node = { type: string; content?: Node[] };
/** The smallest place that differs: inside which block, and which of its children were replaced by what. */
function change(old: Node, now: Node) {
  const inside: number[] = [];
  for (;;) {
    const [x, y] = [old.content ?? [], now.content ?? []];
    let a = 0, z = 0;
    while (a < x.length && a < y.length && same(x[a], y[a])) a++;
    while (z < x.length - a && z < y.length - a && same(x[x.length - 1 - z], y[y.length - 1 - z])) z++;
    const [p, q] = [x[a], y[a]];
    if (x.length - z - a !== 1 || y.length - z - a !== 1 || !p?.content || !q?.content || !same({ ...p, content: 0 }, { ...q, content: 0 })) return { inside, from: a, until: x.length - z, put: y.slice(a, y.length - z) };
    inside.push(a);
    [old, now] = [p, q];
  }
}
const key = (e: Editor, k: string) => {
  const ev = new KeyboardEvent("keydown", { key: k, keyCode: k === "Enter" ? 13 : 8, bubbles: true, cancelable: true } as KeyboardEventInit);
  return !!e.view.someProp("handleKeyDown", (f) => f(e.view, ev));
};

export function run() {
  const problems: string[] = [];
  const cases: object[] = [];
  for (const [name, note] of Object.entries(notes)) {
    const p = noteBodyProblem(note);
    if (p) problems.push(`${name}: ${p}`);
    const e = open(note);
    e.state.doc.check();
    if (!same(toStoredDoc(e.getJSON()), JSON.parse(JSON.stringify(note)))) problems.push(`${name}: the website itself changes it`);
    const blocks = blocksOf(e);
    e.destroy();
    blocks.forEach((b, block) => {
      for (const at of b.cuts) {
        for (const op of ["type", "enter", "enterType", ...(at < b.size ? ["over"] : []), ...(at === 0 ? ["backspace"] : [])]) {
          const e = open(note);
          const to = op === "over" ? (b.cuts[b.cuts.indexOf(at) + 2] ?? b.size) : at; // typed over a selection
          e.commands.setTextSelection({ from: b.pos + at, to: b.pos + to });
          if (op === "type" || op === "over") e.view.dispatch(e.state.tr.insertText("x"));
          else {
            const done = key(e, op !== "backspace" ? "Enter" : "Backspace");
            if (!done) problems.push(`${name} ${block}:${at} ${op} is left to the browser`);
            if (op === "enterType") e.view.dispatch(e.state.tr.insertText("x")); // the letter after Enter
          }
          const after = toStoredDoc(e.getJSON());
          const sel = e.state.selection;
          const cursorBlock = blocksOf(e).findIndex((x) => sel.from >= x.pos && sel.from <= x.pos + x.size);
          const cursor = [cursorBlock, cursorBlock < 0 ? 0 : sel.from - blocksOf(e)[cursorBlock]!.pos];
          e.destroy();
          cases.push({ note: name, block, at, to, op, ...change(note as Node, after as Node), cursor });
        }
      }
    });
  }
  for (const [name, note] of Object.entries(untidy)) if (noteBodyProblem(note)) problems.push(`${name}: ${noteBodyProblem(note)}`);
  return { notes: { ...notes, ...untidy }, cases, problems };
}

/** Notes the phone's editor made: would the server take them, and does the website's editor open them unchanged? */
export function check(docs: { name: string; doc: object }[]) {
  const bad: string[] = [];
  for (const { name, doc } of docs) {
    const p = noteBodyProblem(doc);
    if (p) { bad.push(`${name}: ${p}`); continue; }
    try {
      const e = open(doc);
      e.state.doc.check();
      if (!same(toStoredDoc(e.getJSON()), doc)) bad.push(`${name}: the website changes it`);
      e.destroy();
    } catch (err) { bad.push(`${name}: ${String(err)}`); }
  }
  return bad;
}
