// What an Attachment may be (M2, #57/#58; design M2 Attachments, decision 4): the shared kind table, plus the first bytes
// each kind must start with. The content type always comes from the table, never from the browser.
import { attachmentKind, extensionOf, NOT_ALLOWED_MESSAGE } from "@/shared/attachment-kinds";

export const MAX_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 3 * 1024 ** 3; // all Attachments together (M3, D2 of #117)
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // Office Open XML files are zip archives
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // the old Office formats
const MAGIC: Record<string, number[]> = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
  docx: ZIP, xlsx: ZIP, pptx: ZIP,
  doc: OLE, xls: OLE, ppt: OLE,
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  jpg: [0xff, 0xd8, 0xff], jpeg: [0xff, 0xd8, 0xff],
};

export { extensionOf };
export const kindOf = (name: string) => {
  const k = attachmentKind(name);
  return k && { ...k, magic: MAGIC[extensionOf(name)]! };
};
export const matchesMagic = (kind: { magic: number[] }, bytes: Uint8Array) => kind.magic.every((b, i) => bytes[i] === b);

/** Why a file can't be added before it's uploaded, or null. */
export function fileProblem(name: string, size: number) {
  if (!attachmentKind(name)) return NOT_ALLOWED_MESSAGE;
  if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES) return "Attachments must be 20 MB or smaller";
  return null;
}

/** The name shown: no folder path or control characters, runs of spaces folded, at most 200 characters with its extension kept. */
export function cleanFileName(raw: string) {
  let name = raw.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  if (!name) name = "file";
  const chars = [...name];
  if (chars.length <= 200) return name;
  const ext = extensionOf(name);
  const tail = ext ? `.${ext}` : "";
  return chars.slice(0, 200 - tail.length).join("").trimEnd() + tail;
}

/** Content-Disposition with an ASCII fallback and the UTF-8 name (RFC 5987), so Tamil, Sinhala and quoted names work. */
export function contentDisposition(name: string, inline: boolean) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
