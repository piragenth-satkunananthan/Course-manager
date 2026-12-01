// The Note body check (#55): what the server refuses, the plain text it stores for search, and what the editor strips.
import { describe, expect, it } from "vitest";
import { noteBodyProblem, noteText, toStoredDoc } from "@/shared/schemas/note";

const doc = (...content: object[]) => ({ type: "doc", content });
const p = (...content: object[]) => ({ type: "paragraph", content });
const text = (t: string, marks?: object[]) => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const link = (attrs: object) => doc(p(text("here", [{ type: "link", attrs }])));

describe("noteBodyProblem", () => {
  it("accepts headings 2 and 3, lists, bold, a code block and an https or mailto link", () => {
    const ok = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Week 5")] },
      { type: "bulletList", content: [{ type: "listItem", content: [p(text("trees", [{ type: "bold" }]))] }] },
      { type: "codeBlock", attrs: { language: "sql" }, content: [text("select 1")] },
      p(text("docs", [{ type: "link", attrs: { href: "https://example.com" } }]), text(" or "), text("mail", [{ type: "link", attrs: { href: "mailto:a@b.lk" } }])),
    );
    expect(noteBodyProblem(ok)).toBeNull();
  });

  it("refuses a javascript: link, an unknown node, heading level 1 or 4, a link with target or class, 21 levels, over 512 KB", () => {
    expect(noteBodyProblem(link({ href: "javascript:alert(1)" }))).toBe("Links must start with https://, http:// or mailto:");
    expect(noteBodyProblem(doc({ type: "iframe" }))).toBe("This Note has a block that isn't allowed");
    expect(noteBodyProblem(doc({ type: "heading", attrs: { level: 1 }, content: [text("x")] }))).toBe("Headings can be level 2 or 3 only");
    expect(noteBodyProblem(doc({ type: "heading", attrs: { level: 4 }, content: [text("x")] }))).toBe("Headings can be level 2 or 3 only");
    expect(noteBodyProblem(link({ href: "https://a.lk", target: "_blank" }))).toBe("Links can only have an address");
    expect(noteBodyProblem(link({ href: "https://a.lk", class: "x" }))).toBe("Links can only have an address");
    let deep: object = p(text("deep"));
    for (let i = 0; i < 19; i++) deep = { type: "blockquote", content: [deep] };
    expect(noteBodyProblem(doc(deep))).toBe("This Note is nested too deeply"); // doc + 19 quotes + paragraph + text = 22
    expect(noteBodyProblem(doc(p(text("x".repeat(512 * 1024)))))).toBe("This Note is too long to save");
  });
});

describe("noteText and toStoredDoc", () => {
  it("joins the text of every block with a space", () => {
    expect(noteText(doc({ type: "heading", attrs: { level: 2 }, content: [text("Trees")] }, p(text("AVL "), text("rotations", [{ type: "bold" }]))))).toBe("Trees AVL rotations");
    expect(noteText({ type: "doc", content: [{ type: "paragraph" }] })).toBe("");
  });

  it("keeps only the settings the server allows", () => {
    const tiptap = doc({ type: "orderedList", attrs: { start: 3, type: null }, content: [{ type: "listItem", content: [p(text("x", [{ type: "link", attrs: { href: "https://a.lk", target: "_blank", rel: "noopener", class: null } }]))] }] });
    const stored = toStoredDoc(tiptap);
    expect(stored).toEqual(doc({ type: "orderedList", content: [{ type: "listItem", content: [p(text("x", [{ type: "link", attrs: { href: "https://a.lk" } }]))] }] }));
    expect(noteBodyProblem(stored)).toBeNull();
    const pasted = toStoredDoc(doc(p(text("f", [{ type: "link", attrs: { href: "ftp://x" } }, { type: "bold" }])), { type: "codeBlock", attrs: { language: "x".repeat(31) } }));
    expect(pasted).toEqual(doc(p(text("f", [{ type: "bold" }])), { type: "codeBlock" }));
  });
});
