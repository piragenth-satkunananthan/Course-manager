// Maps raw Baileys events to inbox records (design file 63); first written in the M0 spike. Pure, so it is unit-tested.
// Structural types instead of Baileys' own, so tests can pass plain literals.
import { getContentType, jidNormalizedUser, normalizeMessageContent, type proto } from "baileys";
import { cleanFileName, extensionOf, fileProblem, MAX_BYTES } from "@/server/files/rules";
import { ATTACHMENT_KINDS, attachmentKind } from "@/shared/attachment-kinds";

type Key = { remoteJid?: string | null; id?: string | null; fromMe?: boolean | null; participant?: string | null; participantAlt?: string | null };
type Content = { conversation?: string | null; extendedTextMessage?: { text?: string | null } | null; editedMessage?: { message?: Content } | null } | null | undefined;
type Msg = { key: Key; message?: Content; messageTimestamp?: number | { toNumber(): number } | null; pushName?: string | null; participant?: string | null; messageStubType?: number | null };
type Update = { key: Key; update: Partial<Msg> };

/**
 * Everything needed to download a file later: WhatsApp's pointer and key. Stored encrypted, never logged. The message's
 * own `url` is left out on purpose: the sender writes it, and it could name any server.
 */
export type WaMedia = { key: { remoteJid: string; id: string; participant?: string }; directPath: string; mediaKey: string; mimetype?: string; image?: true };
export type WaFile = { name: string; size: number; sha256: string; media: WaMedia };

export type WaRecord = {
  group: string;
  id: string;
  sender: string; // the name they chose: never compared
  from: string[]; // who sent it, by one or both of their WhatsApp ids: compared, never stored as it is or logged
  mine?: true; // done by the Student: a delete as group admin, or "delete for me" on their phone
  sentAt: number | null; // unix seconds
  type: "notify" | "append" | "edit" | "unread_edit" | "revoke" | "other" | "undecryptable";
  target?: string; // for an unread edit: the id of the message it edits
  text?: string;
  file?: WaFile; // a PDF or Office file sent as a document, with or without a caption (M3, #119, #120)
  tooLarge?: string; // the name of such a file over 20 MB: told to the Student, not saved
  photo?: { name: string; file?: WaFile; asFile: boolean }; // read only in a Class Group whose photos are switched on (#140); no `file`: too big to read
  contentType?: string; // for a message with no text: what it was (reactionMessage, stickerMessage…), to spot gaps
};

// proto.WebMessageInfo.StubType values (checked against baileys 7.2.1)
const STUB_REVOKE = 1;
const STUB_CIPHERTEXT = 2;
const ENCRYPTED_EDIT = 2; // SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT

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

type Media = { mediaKey?: Uint8Array | null; fileSha256?: Uint8Array | null; directPath?: string | null; mimetype?: string | null; fileLength?: unknown };
function waFileOf(m: Msg, d: Media, name: string, size: number): WaFile {
  const { remoteJid, id, participant } = m.key;
  return {
    name, size, sha256: Buffer.from(d.fileSha256!).toString("hex"),
    media: {
      key: { remoteJid: remoteJid!, id: id!, ...(participant ? { participant } : {}) },
      directPath: d.directPath!, mediaKey: Buffer.from(d.mediaKey!).toString("base64"), ...(d.mimetype ? { mimetype: d.mimetype } : {}),
    },
  };
}
/** A photo sent to be seen once is never read or kept. */
const isViewOnce = (m: Content) => {
  const c = m as proto.IMessage | null | undefined;
  const e = c?.ephemeralMessage?.message ?? c;
  return !!(e?.viewOnceMessage || e?.viewOnceMessageV2 || e?.viewOnceMessageV2Extension || inner(m)?.imageMessage?.viewOnce);
};
const MAX_PHOTO_BYTES = 4 * 1024 * 1024; // what Azure's free plan reads (ADR-0010)
function photoOf(m: Msg, d: Media, name: string, asFile: boolean): WaRecord["photo"] {
  const size = Number(d.fileLength ?? 0);
  if (size > MAX_PHOTO_BYTES || fileProblem(name, size)) return { name, asFile };
  const file = waFileOf(m, d, name, size);
  return { name, asFile, file: asFile ? file : { ...file, media: { ...file.media, image: true } } };
}

/** The PDF or Office file in a new message; only its name when it's over 20 MB or a photo. Other kinds and incomplete pointers: nothing. */
function fileOf(m: Msg): Pick<WaRecord, "file" | "tooLarge" | "photo"> {
  const image = isEdit(m.message) || isViewOnce(m.message) ? undefined : inner(m.message)?.imageMessage;
  if (image?.mediaKey?.length && image.fileSha256?.length && image.directPath) {
    const ext = image.mimetype === "image/png" ? "png" : !image.mimetype || image.mimetype === "image/jpeg" ? "jpg" : null;
    return ext ? { photo: photoOf(m, image, `Photo.${ext}`, false) } : {};
  }
  const d = isEdit(m.message) ? undefined : inner(m.message)?.documentMessage;
  if (!d?.mediaKey?.length || !d.fileSha256?.length || !d.directPath) return {};
  const raw = d.fileName || d.title || "file";
  const ext = documentExt(raw, d.mimetype);
  if (!ext) {
    const isPhoto = attachmentKind(raw)?.label === "Photo";
    if (!isPhoto && !/^image\/(png|jpeg)$/.test(d.mimetype ?? "")) return {};
    return { photo: photoOf(m, d, cleanFileName(isPhoto ? raw : `${raw}.${d.mimetype === "image/png" ? "png" : "jpg"}`), true) };
  }
  const name = cleanFileName(extensionOf(raw) === ext ? raw : `${raw}.${ext}`);
  const size = Number(d.fileLength ?? 0);
  if (size > MAX_BYTES) return { tooLarge: name };
  if (fileProblem(name, size)) return {};
  return { file: waFileOf(m, d, name, size) };
}
const ts = (t: Msg["messageTimestamp"]) => (t == null ? null : typeof t === "number" ? t : t.toNumber());

type Upsert = { type: "notify" | "append"; messages: Msg[] };
type Delete = { keys: Key[] } | { jid: string; all: true };

/** `payload` is Baileys' event payload for `event`; it comes from outside, so it is narrowed here rather than trusted. */
export function classify(event: string, payload: unknown, linked: ReadonlySet<string>): WaRecord[] {
  const base = (k: Key, m?: Partial<Msg>) => ({
    group: k.remoteJid!,
    id: k.id!,
    sender: m?.pushName || "unknown",
    from: [k.participant || m?.participant, k.participantAlt] // a copy from the Student's phone can name the sender outside the key
      .flatMap((j) => (j ? [jidNormalizedUser(j)] : [])),
  });
  // The sender chooses a message's id, and our own rows for its edits and deletes are named "<id>:…".
  const ours = (k: Key) => !!k.remoteJid && linked.has(k.remoteJid) && !k.id?.includes(":");
  const wanted = (k: Key) => ours(k) && !k.fromMe;

  if (event === "messages.upsert") {
    const p = payload as Upsert;
    return p.messages.filter((m) => wanted(m.key)).map((m): WaRecord => {
      // Baileys sends an encrypted edit as it came, then (when it could read it) once more through messages.update.
      const secret = inner(m.message)?.secretEncryptedMessage;
      if (secret?.secretEncType === ENCRYPTED_EDIT && secret.targetMessageKey?.id) return { ...base(m.key, m), sentAt: ts(m.messageTimestamp), type: "unread_edit", target: secret.targetMessageKey.id };
      const text = textOf(m.message);
      const contentType = text === undefined ? getContentType(isEdit(m.message) ? (m.message as proto.IMessage) : inner(m.message)) : undefined;
      // It can arrive with the group's key and nothing else, so "no content" decides, not "no message".
      const type = text !== undefined ? p.type : !contentType && m.messageStubType === STUB_CIPHERTEXT ? "undecryptable" : "other";
      return { ...base(m.key, m), sentAt: ts(m.messageTimestamp), type, ...(text === undefined ? {} : { text }), ...(contentType ? { contentType } : {}), ...fileOf(m) };
    });
  }

  if (event === "messages.update") {
    return (payload as Update[]).filter((u) => ours(u.key)).flatMap((u): WaRecord[] => {
      // Here fromMe says who made the change, not whose message it is: as admin, the Student can delete anyone's.
      if (u.key.fromMe) return u.update.messageStubType === STUB_REVOKE ? [{ ...base(u.key), sentAt: null, type: "revoke", mine: true }] : [];
      const edited = u.update.message?.editedMessage?.message;
      if (edited) return [{ ...base(u.key), sentAt: ts(u.update.messageTimestamp), type: "edit", text: textOf(edited) ?? "" }];
      if (u.update.messageStubType === STUB_REVOKE) return [{ ...base(u.key), sentAt: null, type: "revoke" }];
      return []; // delivery status and other bookkeeping
    });
  }

  if (event === "messages.delete") {
    const p = payload as Delete;
    if ("all" in p) return linked.has(p.jid) ? [{ group: p.jid, id: "*", sender: "unknown", from: [], sentAt: null, type: "revoke" }] : [];
    return p.keys.filter(wanted).map((k): WaRecord => ({ ...base(k), sentAt: null, type: "revoke", mine: true }));
  }

  return [];
}

