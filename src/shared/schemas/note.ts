// Notes (M2, #55; design M2 Notes and files). A Note's body is Tiptap JSON, checked by the server on every save against
// a written-out allow-list, so a Tiptap upgrade can't quietly widen what is stored.
import * as z from "zod";
import { Id } from "./common";

/**
 * The node and mark names StarterKit 3.34.0 (pinned in package.json) can produce, read from @tiptap/starter-kit and
 * @tiptap/extension-list in that version. taskList/taskItem are not in StarterKit, so they are refused.
 */
export const NOTE_NODES = ["doc", "paragraph", "text", "heading", "bulletList", "orderedList", "listItem", "codeBlock", "blockquote", "horizontalRule", "hardBreak"] as const;
export const NOTE_MARKS = ["bold", "italic", "strike", "underline", "code", "link"] as const;
export const NOTE_MAX_BYTES = 512 * 1024;
export const NOTE_MAX_DEPTH = 20;
export const LINK_PROTOCOLS = /^(https?:\/\/|mailto:)/i;

type Json = { type?: unknown; attrs?: Record<string, unknown>; content?: unknown; marks?: unknown; text?: unknown };
const NODES = new Set<string>(NOTE_NODES);
const MARKS = new Set<string>(NOTE_MARKS);

/** Why a body can't be stored, or null. Only heading.level (2, 3), codeBlock.language and link.href are allowed settings. */
export function noteBodyProblem(doc: unknown): string | null {
  if (new TextEncoder().encode(JSON.stringify(doc)).length > NOTE_MAX_BYTES) return "This Note is too long to save";
  const walk = (n: Json, depth: number): string | null => {
    if (depth > NOTE_MAX_DEPTH) return "This Note is nested too deeply";
    if (!n || typeof n !== "object" || typeof n.type !== "string" || !NODES.has(n.type)) return "This Note has a block that isn't allowed";
    const attrs = Object.entries(n.attrs ?? {});
    for (const [k, v] of attrs) {
      const ok = (n.type === "heading" && k === "level" && (v === 2 || v === 3)) || (n.type === "codeBlock" && k === "language" && (v === null || (typeof v === "string" && v.length <= 30)));
      if (!ok) return n.type === "heading" && k === "level" ? "Headings can be level 2 or 3 only" : "This Note has a setting that isn't allowed";
    }
    if (n.type === "heading" && !attrs.some(([k]) => k === "level")) return "Headings can be level 2 or 3 only";
    if (n.type === "text" && typeof n.text !== "string") return "This Note has a block that isn't allowed";
    for (const m of (n.marks ?? []) as Json[]) {
      if (!m || typeof m.type !== "string" || !MARKS.has(m.type)) return "This Note has a style that isn't allowed";
      for (const [k, v] of Object.entries(m.attrs ?? {})) {
        if (m.type !== "link" || k !== "href") return "Links can only have an address";
        if (typeof v !== "string" || !LINK_PROTOCOLS.test(v)) return "Links must start with https://, http:// or mailto:";
      }
      if (m.type === "link" && typeof m.attrs?.href !== "string") return "Links must start with https://, http:// or mailto:";
    }
    if (n.content !== undefined && !Array.isArray(n.content)) return "This Note has a block that isn't allowed";
    for (const c of (n.content ?? []) as Json[]) {
      const p = walk(c, depth + 1);
      if (p) return p;
    }
    return null;
  };
  if ((doc as Json)?.type !== "doc") return "This Note has a block that isn't allowed";
  return walk(doc as Json, 1);
}

export const EMPTY_DOC = { type: "doc", content: [{ type: "paragraph" }] };
const NoteBody = z.unknown().superRefine((doc, ctx) => {
  const p = noteBodyProblem(doc);
  if (p) ctx.addIssue({ code: "custom", message: p });
});

/** The plain text of a body, for search: every text joined, with a space between blocks. */
export function noteText(doc: unknown): string {
  const out: string[] = [];
  const walk = (n: Json) => {
    if (n.type === "text" && typeof n.text === "string") out.push(n.text);
    else if (n.type === "hardBreak") out.push(" ");
    for (const c of (n.content ?? []) as Json[]) walk(c);
    if (n.type !== "text" && n.type !== "doc" && n.type !== "hardBreak") out.push(" ");
  };
  if (doc && typeof doc === "object") walk(doc as Json);
  return out.join("").replace(/\s+/g, " ").trim();
}

/** What the editor stores: Tiptap adds settings the server refuses (a link's target, rel, class; a list's start). */
export function toStoredDoc(doc: Json): Json {
  const keep: Record<string, string[]> = { heading: ["level"], codeBlock: ["language"] };
  const attrs = (type: string, a?: Record<string, unknown>) => {
    const k = keep[type];
    if (!k || !a) return undefined;
    const picked = Object.fromEntries(k.filter((x) => x in a && !(x === "language" && typeof a[x] === "string" && a[x].length > 30)).map((x) => [x, a[x]]));
    return Object.keys(picked).length ? picked : undefined;
  };
  const n: Json = { type: doc.type };
  const a = attrs(String(doc.type), doc.attrs);
  if (a) n.attrs = a;
  if (doc.text !== undefined) n.text = doc.text;
  // A pasted link the server would refuse (ftp:, javascript:) loses its link rather than making every save fail.
  const marks = ((doc.marks ?? []) as Json[]).filter((m) => m.type !== "link" || (typeof m.attrs?.href === "string" && LINK_PROTOCOLS.test(m.attrs.href)));
  if (marks.length) n.marks = marks.map((m) => (m.type === "link" ? { type: "link", attrs: { href: m.attrs?.href } } : { type: m.type }));
  if (Array.isArray(doc.content)) n.content = (doc.content as Json[]).map(toStoredDoc);
  return n;
}

const title = z.string().trim().min(1, "Enter a title").max(200, "Use at most 200 characters");
export const NoteCreate = z.strictObject({ title });
export type NoteCreate = z.output<typeof NoteCreate>;
export const NoteUpdate = z.strictObject({ expectedVersion: z.number().int().min(1), title: title.optional(), body: NoteBody.optional() });
export type NoteUpdate = z.output<typeof NoteUpdate>;

export const NoteSummary = z.object({ id: Id, courseId: Id, title: z.string(), attachmentCount: z.number().int(), fromWhatsApp: z.boolean(), updatedAt: z.string() });
export type NoteSummary = z.infer<typeof NoteSummary>;
// Attachments (#57): only "ready" ones are listed or counted.
export const Attachment = z.object({ id: Id, noteId: Id, fileName: z.string(), contentType: z.string(), sizeBytes: z.number().int(), from: z.string().nullable(), createdAt: z.string(),
  questions: z.enum(["waiting", "ready", "partly", "no"]).optional(), // #259: whether the chat can answer from it; only while that is switched on
}); // from: who posted it in the group (#119)
export type Attachment = z.infer<typeof Attachment>;
export const AttachmentRequest = z.strictObject({ fileName: z.string().min(1, "Choose a file").max(1000), sizeBytes: z.number().int() });
export type AttachmentRequest = z.output<typeof AttachmentRequest>;
export const UploadTicket = z.object({ attachmentId: Id, uploadUrl: z.string(), expiresAt: z.string() });
export type UploadTicket = z.infer<typeof UploadTicket>;

export const Note = z.object({ id: Id, courseId: Id, courseCode: z.string(), title: z.string(), body: z.unknown(), version: z.number().int(), updatedAt: z.string(), attachments: z.array(Attachment) });
export type Note = z.infer<typeof Note>;
