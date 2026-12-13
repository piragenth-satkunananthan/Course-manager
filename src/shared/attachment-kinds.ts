// The kinds of Attachment allowed (M2, #57/#58; decision 4, option B: PDF, Office files and photos). One table for the
// server (which also checks the first bytes, in files/rules.ts) and the browser (picker, early checks, icons).
// SVG, HTML, video and zip are never allowed.
export type KindLabel = "PDF" | "Word" | "Excel" | "PowerPoint" | "Photo";
type Kind = { contentType: string; label: KindLabel; inline: boolean };

const OOXML = "application/vnd.openxmlformats-officedocument";
export const ATTACHMENT_KINDS: Record<string, Kind> = {
  pdf: { contentType: "application/pdf", label: "PDF", inline: true },
  docx: { contentType: `${OOXML}.wordprocessingml.document`, label: "Word", inline: false },
  xlsx: { contentType: `${OOXML}.spreadsheetml.sheet`, label: "Excel", inline: false },
  pptx: { contentType: `${OOXML}.presentationml.presentation`, label: "PowerPoint", inline: false },
  doc: { contentType: "application/msword", label: "Word", inline: false },
  xls: { contentType: "application/vnd.ms-excel", label: "Excel", inline: false },
  ppt: { contentType: "application/vnd.ms-powerpoint", label: "PowerPoint", inline: false },
  png: { contentType: "image/png", label: "Photo", inline: true },
  jpg: { contentType: "image/jpeg", label: "Photo", inline: true },
  jpeg: { contentType: "image/jpeg", label: "Photo", inline: true },
};
export const NOT_ALLOWED_MESSAGE = "Only PDF, Word, Excel, PowerPoint and photo (PNG or JPG) Attachments can be added";
export const ACCEPT = Object.keys(ATTACHMENT_KINDS).map((e) => `.${e}`).join(",");
export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
export const attachmentKind = (name: string) => ATTACHMENT_KINDS[extensionOf(name)] ?? null;
export const sizeLabel = (n: number) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;
export const labelForType = (contentType: string) => Object.values(ATTACHMENT_KINDS).find((k) => k.contentType === contentType)?.label ?? "PDF";
