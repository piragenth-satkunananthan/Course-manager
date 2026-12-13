// Maps raw Baileys events to inbox records (design file 63); first written in the M0 spike. Pure, so it is unit-tested.
// Structural types instead of Baileys' own, so tests can pass plain literals.
import { getContentType, normalizeMessageContent, type proto } from "baileys";
import { cleanFileName, extensionOf, fileProblem } from "@/server/files/rules";

type Key = { remoteJid?: string | null; id?: string | null; fromMe?: boolean | null; participant?: string | null };
type Content = { conversation?: string | null; extendedTextMessage?: { text?: string | null } | null; editedMessage?: { message?: Content } | null } | null | undefined;
type Msg = { key: Key; message?: Content; messageTimestamp?: number | { toNumber(): number } | null; pushName?: string | null; messageStubType?: number | null };
type Update = { key: Key; update: Partial<Msg> };

/**
 * Everything needed to download a file later: WhatsApp's pointer and key. Stored encrypted, never logged. The message's
 * own `url` is left out on purpose: the sender writes it, and it could name any server.
 */
export type WaMedia = { key: { remoteJid: string; id: string; participant?: string }; directPath: string; mediaKey: string; mimetype?: string };
export type WaFile = { name: string; size: number; sha256: string; media: WaMedia };

export type WaRecord = {
  group: string;
  id: string;
  sender: string;
  sentAt: number | null; // unix seconds
  type: "notify" | "append" | "edit" | "revoke" | "other" | "undecryptable";
  text?: string;
  file?: WaFile; // a PDF sent as a document, with or without a caption (M3, #119)
  contentType?: string; // for a message with no text: what it was (reactionMessage, stickerMessage…), to spot gaps
};

// proto.WebMessageInfo.StubType values (checked against baileys 7.0.0-rc14)
const STUB_REVOKE = 1;
const STUB_CIPHERTEXT = 2;

// WhatsApp wraps many messages (disappearing, view-once, documents with captions); Baileys unwraps them (#92).
const inner = (m: Content) => normalizeMessageContent(m as proto.IMessage | undefined);
// Edits come through messages.update, so an edit arriving as a new message is never read as new text.
const isEdit = (m: Content) => !!(m as proto.IMessage | null | undefined)?.editedMessage || !!(m as proto.IMessage | null | undefined)?.protocolMessage;
const textOf = (m: Content): string | undefined => {
  if (isEdit(m)) return undefined;
  const n = inner(m);
  return n?.conversation ?? n?.extendedTextMessage?.text ?? n?.imageMessage?.caption ?? n?.videoMessage?.caption ?? n?.documentMessage?.caption ?? undefined;
};
const PDF = "application/pdf";

/** The PDF in a new message, or undefined. Other kinds, files over 20 MB and incomplete pointers are left alone. */
function fileOf(m: Msg): WaFile | undefined {
  const d = isEdit(m.message) ? undefined : inner(m.message)?.documentMessage;
  if (!d?.mediaKey?.length || !d.fileSha256?.length || !d.directPath) return undefined;
  const raw = d.fileName || d.title || "file.pdf";
  if (d.mimetype !== PDF && extensionOf(raw) !== "pdf") return undefined;
  const name = cleanFileName(extensionOf(raw) === "pdf" ? raw : `${raw}.pdf`);
  const size = Number(d.fileLength ?? 0);
  if (fileProblem(name, size)) return undefined;
  const { remoteJid, id, participant } = m.key;
  return {
    name, size, sha256: Buffer.from(d.fileSha256).toString("hex"),
    media: {
      key: { remoteJid: remoteJid!, id: id!, ...(participant ? { participant } : {}) },
      directPath: d.directPath, mediaKey: Buffer.from(d.mediaKey).toString("base64"), ...(d.mimetype ? { mimetype: d.mimetype } : {}),
    },
  };
}
const ts = (t: Msg["messageTimestamp"]) => (t == null ? null : typeof t === "number" ? t : t.toNumber());

type Upsert = { type: "notify" | "append"; messages: Msg[] };
type Delete = { keys: Key[] } | { jid: string; all: true };

/** `payload` is Baileys' event payload for `event`; it comes from outside, so it is narrowed here rather than trusted. */
export function classify(event: string, payload: unknown, linked: ReadonlySet<string>): WaRecord[] {
  const base = (k: Key, m?: Partial<Msg>) => ({
    group: k.remoteJid!,
    id: k.id!,
    sender: m?.pushName || k.participant || "unknown",
  });
  const wanted = (k: Key) => !!k.remoteJid && linked.has(k.remoteJid) && !k.fromMe;

  if (event === "messages.upsert") {
    const p = payload as Upsert;
    return p.messages.filter((m) => wanted(m.key)).map((m): WaRecord => {
      const text = textOf(m.message);
      const type = !m.message && m.messageStubType === STUB_CIPHERTEXT ? "undecryptable" : text === undefined ? "other" : p.type;
      const contentType = type === "other" ? getContentType(isEdit(m.message) ? (m.message as proto.IMessage) : inner(m.message)) : undefined;
      const file = fileOf(m);
      return { ...base(m.key, m), sentAt: ts(m.messageTimestamp), type, ...(text === undefined ? {} : { text }), ...(contentType ? { contentType } : {}), ...(file ? { file } : {}) };
    });
  }

  if (event === "messages.update") {
    return (payload as Update[]).filter((u) => wanted(u.key)).flatMap((u): WaRecord[] => {
      const edited = u.update.message?.editedMessage?.message;
      if (edited) return [{ ...base(u.key), sentAt: ts(u.update.messageTimestamp), type: "edit", text: textOf(edited) ?? "" }];
      if (u.update.messageStubType === STUB_REVOKE) return [{ ...base(u.key), sentAt: null, type: "revoke" }];
      return []; // delivery status and other bookkeeping
    });
  }

  if (event === "messages.delete") {
    const p = payload as Delete;
    if ("all" in p) return linked.has(p.jid) ? [{ group: p.jid, id: "*", sender: "unknown", sentAt: null, type: "revoke" }] : [];
    return p.keys.filter(wanted).map((k): WaRecord => ({ ...base(k), sentAt: null, type: "revoke" }));
  }

  return [];
}

