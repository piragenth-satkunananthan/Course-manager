import { describe, expect, it } from "vitest";
import { classify } from "../../src/worker/whatsapp/classify";

const G = "120363000000000001@g.us";
const OTHER = "120363000000000999@g.us";
const linked = new Set([G]);
const key = (id: string, jid = G, fromMe = false) => ({ remoteJid: jid, id, fromMe, participant: "94770000001@s.whatsapp.net" });

describe("classify", () => {
  it("records plain and extended text from a linked group, keeping the upsert type", () => {
    const out = classify("messages.upsert", {
      type: "append",
      messages: [
        { key: key("A1"), messageTimestamp: 1763700000, pushName: "Kavin", message: { conversation: "Lab 3 due Friday" } },
        { key: key("A2"), messageTimestamp: 1763700060, message: { extendedTextMessage: { text: "see https://x" } } },
      ],
    }, linked);
    expect(out).toEqual([
      { group: G, id: "A1", sender: "Kavin", from: ["94770000001@s.whatsapp.net"], sentAt: 1763700000, type: "append", text: "Lab 3 due Friday" },
      { group: G, id: "A2", sender: "unknown", from: ["94770000001@s.whatsapp.net"], sentAt: 1763700060, type: "append", text: "see https://x" },
    ]);
  });

  it("drops unlinked chats and my own messages", () => {
    const out = classify("messages.upsert", {
      type: "notify",
      messages: [
        { key: key("B1", OTHER), messageTimestamp: 1, message: { conversation: "family" } },
        { key: key("B2", G, true), messageTimestamp: 1, message: { conversation: "me" } },
      ],
    }, linked);
    expect(out).toEqual([]);
  });

  it("marks non-text, protocol and undecryptable messages without text", () => {
    const out = classify("messages.upsert", {
      type: "notify",
      messages: [
        { key: key("C1"), messageTimestamp: 5, message: { imageMessage: {} } },
        { key: key("C2"), messageTimestamp: 6, message: { protocolMessage: { type: 0 } } },
        { key: key("C3"), messageTimestamp: 7, messageStubType: 2 },
      ],
    }, linked);
    expect(out.map((r) => [r.id, r.type, r.text])).toEqual([
      ["C1", "other", undefined],
      ["C2", "other", undefined],
      ["C3", "undecryptable", undefined],
    ]);
  });

  it("reads text inside WhatsApp's wrappers and from captions (#92)", () => {
    const out = classify("messages.upsert", {
      type: "notify",
      messages: [
        { key: key("D1"), messageTimestamp: 8, message: { ephemeralMessage: { message: { extendedTextMessage: { text: "CA on Friday" } } } } },
        { key: key("D2"), messageTimestamp: 8, message: { viewOnceMessageV2: { message: { conversation: "once" } } } },
        { key: key("D3"), messageTimestamp: 8, message: { imageMessage: { caption: "Timetable for next week" } } },
        { key: key("D4"), messageTimestamp: 8, message: { documentWithCaptionMessage: { message: { documentMessage: { caption: "Lab sheet 5, due Monday" } } } } },
        { key: key("D5"), messageTimestamp: 8, message: { ephemeralMessage: { message: { videoMessage: { caption: "Recording" } } } } },
      ],
    }, linked);
    expect(out.map((r) => [r.id, r.type, r.text])).toEqual([
      ["D1", "notify", "CA on Friday"],
      ["D2", "notify", "once"],
      ["D3", "notify", "Timetable for next week"],
      ["D4", "notify", "Lab sheet 5, due Monday"],
      ["D5", "notify", "Recording"],
    ]);
  });

  it("records the content type of a message that still has no text (#92)", () => {
    const out = classify("messages.upsert", {
      type: "notify",
      messages: [
        { key: key("E1"), messageTimestamp: 9, message: { reactionMessage: { text: "👍" } } },
        { key: key("E2"), messageTimestamp: 9, message: { ephemeralMessage: { message: { stickerMessage: {} } } } },
        { key: key("E3"), messageTimestamp: 9, message: { editedMessage: { message: { conversation: "an edit arriving as a new message" } } } },
      ],
    }, linked);
    expect(out.map((r) => [r.id, r.type, r.contentType])).toEqual([
      ["E1", "other", "reactionMessage"],
      ["E2", "other", "stickerMessage"],
      ["E3", "other", "editedMessage"], // edits are read from messages.update, so it isn't counted twice
    ]);
  });

  it("records an encrypted edit as unread, on the message it edits; other encrypted messages stay other (#158)", () => {
    const envelope = (id: string, secretEncType: number) => ({ key: key(id), messageTimestamp: 9, pushName: "Kavin", message: { secretEncryptedMessage: { targetMessageKey: { id: "D1" }, secretEncType } } });
    const out = classify("messages.upsert", { type: "notify", messages: [envelope("X1", 2), envelope("X2", 1)] }, linked);
    expect(out).toEqual([
      { group: G, id: "X1", sender: "Kavin", from: ["94770000001@s.whatsapp.net"], sentAt: 9, type: "unread_edit", target: "D1" },
      { group: G, id: "X2", sender: "Kavin", from: ["94770000001@s.whatsapp.net"], sentAt: 9, type: "other", contentType: "secretEncryptedMessage" },
    ]);
  });

  it("records an edit on the original key with the edit's own timestamp", () => {
    const out = classify("messages.update", [
      { key: key("D1"), update: { message: { editedMessage: { message: { conversation: "due Thursday" } } }, messageTimestamp: 1763709999 } },
      { key: key("D2"), update: { status: 3 } },
    ], linked);
    expect(out).toEqual([{ group: G, id: "D1", sender: "unknown", from: ["94770000001@s.whatsapp.net"], sentAt: 1763709999, type: "edit", text: "due Thursday" }]);
  });

  it("names who sent an event by both their ids, without the device (#156)", () => {
    const [r] = classify("messages.update", [{ key: { ...key("E1"), participant: "111:7@lid", participantAlt: "94770000001:7@s.whatsapp.net" }, update: { message: null, messageStubType: 1 } }], linked);
    expect(r).toMatchObject({ type: "revoke", from: ["111@lid", "94770000001@s.whatsapp.net"] });
    expect(r!.mine).toBeUndefined();
  });

  it("finds the sender outside the key, as in a copy from the Student's phone (#156)", () => {
    const copy = { key: { remoteJid: G, id: "A1", fromMe: false }, participant: "111:7@lid", message: { conversation: "hi" }, messageTimestamp: 9 };
    expect(classify("messages.upsert", { type: "notify", messages: [copy] }, linked)).toMatchObject([{ id: "A1", from: ["111@lid"] }]);
  });

  it("knows a delete made by the Student: as group admin, or 'delete for me' (#156)", () => {
    const asAdmin = classify("messages.update", [{ key: key("E1", G, true), update: { message: null, messageStubType: 1 } }, { key: key("E2", G, true), update: { status: 3 } }], linked);
    const forMe = classify("messages.delete", { keys: [key("E3")] }, linked);
    expect([...asAdmin, ...forMe].map((r) => [r.id, r.type, r.mine])).toEqual([["E1", "revoke", true], ["E3", "revoke", true]]);
  });

  it("records a revoke from either event form", () => {
    const fromUpdate = classify("messages.update", [{ key: key("E1"), update: { message: null, messageStubType: 1 } }], linked);
    const fromDelete = classify("messages.delete", { keys: [key("E2"), key("E3", OTHER)] }, linked);
    const clearAll = classify("messages.delete", { jid: G, all: true }, linked);
    expect([...fromUpdate, ...fromDelete, ...clearAll].map((r) => [r.id, r.type, r.sentAt])).toEqual([
      ["E1", "revoke", null],
      ["E2", "revoke", null],
      ["*", "revoke", null],
    ]);
  });
});

describe("classify: files (M3, #119)", () => {
  const doc = (o: object = {}) => ({ fileName: "lecture 5.pdf", mimetype: "application/pdf", fileLength: 1234, mediaKey: new Uint8Array([1, 2]), fileSha256: new Uint8Array([0xab, 0xcd]), directPath: "/v/x", url: "https://evil.example/x", ...o });
  const one = (message: object) => classify("messages.upsert", { type: "notify", messages: [{ key: key("F1"), messageTimestamp: 5, message }] }, linked)[0]!;

  it("takes a PDF with or without a caption, keeping the caption as the message's text", () => {
    const plain = one({ documentMessage: doc() });
    expect(plain).toMatchObject({ type: "other", file: { name: "lecture 5.pdf", size: 1234, sha256: "abcd", media: { mediaKey: "AQI=", directPath: "/v/x", key: { remoteJid: G, id: "F1", participant: "94770000001@s.whatsapp.net" } } } });
    const captioned = one({ documentWithCaptionMessage: { message: { documentMessage: doc({ caption: "read before Monday" }) } } });
    expect(captioned).toMatchObject({ type: "notify", text: "read before Monday", file: { name: "lecture 5.pdf" } });
  });

  it("never keeps the address the sender wrote in the message", () => {
    expect(JSON.stringify(one({ documentMessage: doc() }))).not.toContain("evil.example");
  });

  it("names a PDF that has no name or extension, and never keeps a folder path", () => {
    expect(one({ documentMessage: doc({ fileName: null }) }).file?.name).toBe("file.pdf");
    expect(one({ documentMessage: doc({ fileName: "Week 5" }) }).file?.name).toBe("Week 5.pdf");
    expect(one({ documentMessage: doc({ fileName: "../../etc/x.pdf" }) }).file?.name).toBe("x.pdf");
  });

  it("takes Word, Excel and PowerPoint files, old and new, by name or by WhatsApp's type", () => {
    for (const ext of ["docx", "xlsx", "pptx", "doc", "xls", "ppt"]) expect(one({ documentMessage: doc({ fileName: `Week 5.${ext}`, mimetype: "application/octet-stream" }) }).file?.name).toBe(`Week 5.${ext}`);
    expect(one({ documentMessage: doc({ fileName: "Marks v2.1", mimetype: "application/vnd.ms-excel" }) }).file?.name).toBe("Marks v2.1.xls");
  });

  it("gives only the name of a file over 20 MB, so it's never downloaded", () => {
    const big = one({ documentMessage: doc({ fileName: "book.pdf", fileLength: 20 * 1024 * 1024 + 1 }) });
    expect(big).toMatchObject({ tooLarge: "book.pdf" });
    expect(big.file).toBeUndefined();
    expect(one({ documentMessage: doc({ fileLength: 20 * 1024 * 1024 }) }).file?.size).toBe(20 * 1024 * 1024);
    expect(one({ documentMessage: doc({ fileName: "film.mp4", mimetype: "video/mp4", fileLength: 1e9 }) }).tooLarge).toBeUndefined();
  });

  it("leaves other kinds, images, voice notes and incomplete pointers alone", () => {
    for (const message of [
      { documentMessage: doc({ fileName: "photo.png", mimetype: "image/png" }) },
      { imageMessage: { mediaKey: new Uint8Array([1]) } },
      { documentMessage: doc({ fileName: "photo.jpg", mimetype: "image/jpeg" }) },
      { documentMessage: doc({ fileName: "app.zip", mimetype: "application/zip" }) },
      { documentMessage: doc({ fileName: "page.html", mimetype: "text/html" }) },
      { videoMessage: { mediaKey: new Uint8Array([1]) } },
      { audioMessage: { mediaKey: new Uint8Array([1]), ptt: true } },
      { documentMessage: doc({ fileLength: 0 }) },
      { documentMessage: doc({ mediaKey: null }) },
      { documentMessage: doc({ directPath: null }) },
    ]) expect(one(message).file).toBeUndefined();
  });
});
