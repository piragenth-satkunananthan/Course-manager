// Maps raw Baileys events to inbox records (design file 63); first written in the M0 spike. Pure, so it is unit-tested.
// Structural types instead of Baileys' own, so tests can pass plain literals.
import { getContentType, normalizeMessageContent, type proto } from "baileys";
import { cleanFileName, extensionOf, fileProblem, MAX_BYTES } from "@/server/files/rules";
import { ATTACHMENT_KINDS } from "@/shared/attachment-kinds";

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
  file?: WaFile; // a PDF or Office file sent as a document, with or without a caption (M3, #119, #120)
  tooLarge?: string; // the name of such a file over 20 MB: told to the Student, not saved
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
/** The extension of a kind we save from groups: PDF and Office files, never photos. By the name, else by WhatsApp's type. */
function documentExt(name: string, mimetype: string | null | undefined) {
  const saved = Object.entries(ATTACHMENT_KINDS).filter(([, k]) => k.label !== "Photo");
  return (saved.find(([ext]) => ext === extensionOf(name)) ?? saved.find(([, k]) => k.contentType === mimetype))?.[0];
}

/** The PDF or Office file in a new message; only its name when it's over 20 MB. Other kinds and incomplete pointers: nothing. */
function fileOf(m: Msg): { file?: WaFile; tooLarge?: string } {
  const d = isEdit(m.message) ? undefined : inner(m.message)?.documentMessage;
  if (!d?.mediaKey?.length || !d.fileSha256?.length || !d.directPath) return {};
  const raw = d.fileName || d.title || "file";
  const ext = documentExt(raw, d.mimetype);
  if (!ext) return {};
  const name = cleanFileName(extensionOf(raw) === ext ? raw : `${raw}.${ext}`);
  const size = Number(d.fileLength ?? 0);
  if (size > MAX_BYTES) return { tooLarge: name };
  if (fileProblem(name, size)) return {};
  const { remoteJid, id, participant } = m.key;
  const file = {
    name, size, sha256: Buffer.from(d.fileSha256).toString("hex"),
    media: {
      key: { remoteJid: remoteJid!, id: id!, ...(participant ? { participant } : {}) },
      directPath: d.directPath, mediaKey: Buffer.from(d.mediaKey).toString("base64"), ...(d.mimetype ? { mimetype: d.mimetype } : {}),
    },
  };
  return { file };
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
      return { ...base(m.key, m), sentAt: ts(m.messageTimestamp), type, ...(text === undefined ? {} : { text }), ...(contentType ? { contentType } : {}), ...fileOf(m) };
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

