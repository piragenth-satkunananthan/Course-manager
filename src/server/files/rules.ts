// What an Attachment may be (M2, #57; design M2 Attachments, decision 4): one table of allowed kinds, each with a fixed
// content type (never the browser's) and the first bytes the file must start with. #57 ships PDF; #58 adds the rest.
export const MAX_BYTES = 20 * 1024 * 1024;

type Kind = { contentType: string; magic: number[]; inline: boolean; label: string };
export const KINDS: Record<string, Kind> = {
  pdf: { contentType: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46, 0x2d], inline: true, label: "PDF" }, // %PDF-
};
export const ALLOWED_LABEL = "PDF";

export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
export const kindOf = (name: string) => KINDS[extensionOf(name)] ?? null;
export const matchesMagic = (kind: Kind, bytes: Uint8Array) => kind.magic.every((b, i) => bytes[i] === b);

/** Why a file can't be added before it's uploaded, or null. */
export function fileProblem(name: string, size: number) {
  if (!kindOf(name)) return `Only ${ALLOWED_LABEL} Attachments can be added`;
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
