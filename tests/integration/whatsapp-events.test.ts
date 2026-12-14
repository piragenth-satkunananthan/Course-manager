// Seam: message events as Baileys itself sends them, through its real event buffer, its real edit decryption and our key
// store, into the inbox (#158). Only the connection is missing. Every message here is made up.
import { randomBytes } from "node:crypto";
import { type AuthenticationCreds, makeEventBuffer, messageSecretCrypto, MessageSecretStore, proto, type SignalKeyStoreWithTransaction, type SignalRepositoryWithLIDStore, type WAMessage } from "baileys";
import processMessage from "baileys/lib/Utils/process-message.js";
import pino from "pino";
import { beforeEach, describe, expect, it } from "vitest";
import * as activity from "@/app/api/v1/activity/route";
import * as courses from "@/app/api/v1/courses/route";
import * as archive from "@/app/api/v1/semesters/[id]/archive/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { decrypt, loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { selectDigest } from "@/server/domain/digest";
import { libraryLogger } from "../../src/worker/whatsapp/link";
import { loadCheckThese } from "../../src/worker/scheduler/jobs";
import { loadAuthState } from "../../src/worker/whatsapp/auth-store";
import { Ingest } from "../../src/worker/whatsapp/ingest";
import { client, resetData, seedStudent } from "./api";

const GROUP = "120363000000000001@g.us";
const KAVIN = "111@lid";
const OTHER = "222@lid";
const key = loadKey(); // the same key the Activity API reads with
const quiet = pino({ level: "silent" });
const me = { id: "94770000000@s.whatsapp.net", lid: "999@lid" };
const t0 = 1763700000;

let a: ReturnType<typeof client>;
let studentId: string;
let ingest: Ingest;
let wa: Awaited<ReturnType<typeof connect>>;
let lookups = 0;
let admins: string[] | null; // null: they can't be looked up
const otherIds = new Map<string, string>(); // the library's own list of who is who

/** What the library does with a message it has decrypted: `messages.upsert` first, then whatever the message means. */
async function connect() {
  const ev = makeEventBuffer(quiet);
  ingest.listen(ev, () => true, {
    admins: async () => {
      lookups++;
      if (!admins) throw new Error("WhatsApp didn't answer");
      return admins;
    },
    otherId: async (id) => otherIds.get(id) ?? null,
  });
  const { keys } = await loadAuthState(studentId, key);
  const secrets = new MessageSecretStore(keys, () => me.id, quiet);
  return {
    ev,
    secrets,
    async receive(message: WAMessage, type: "notify" | "append" = "notify") {
      ev.emit("messages.upsert", { type, messages: [message] });
      await processMessage(message, {
        ev, keyStore: keys as SignalKeyStoreWithTransaction, creds: { me } as AuthenticationCreds, logger: quiet, options: {}, shouldProcessHistoryMsg: false,
        getMessage: async () => undefined, messageSecretStore: secrets, upsertType: type,
        signalRepository: { lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null } } as unknown as SignalRepositoryWithLIDStore,
      });
    },
  };
}

const from = (who: string, id: string, at: number, message: proto.IMessage | undefined, extra: object = {}) =>
  ({ key: { remoteJid: GROUP, id, fromMe: false, participant: who }, messageTimestamp: at, pushName: who === KAVIN ? "Kavin" : "Someone", message, ...extra }) as WAMessage;
const secretOf = new Map<string, Buffer>();
const withSecret = (id: string, content: proto.IMessage) => {
  secretOf.set(id, randomBytes(32));
  return { ...content, messageContextInfo: { messageSecret: secretOf.get(id)! } };
};
const text = (id: string, words: string, at = t0) => from(KAVIN, id, at, withSecret(id, { conversation: words }));
const pdf = (caption?: string) => ({ documentMessage: { fileName: "Lab 4.pdf", mimetype: "application/pdf", fileLength: 1000, mediaKey: randomBytes(32), fileSha256: randomBytes(32), directPath: "/v/lab4", caption } });

/** An edit as WhatsApp sends it now: encrypted with the secret of the message it edits. */
function edit(target: string, id: string, at: number, content: proto.IMessage, who = KAVIN, timestampMs = at * 1000, author = KAVIN) {
  const iv = randomBytes(12);
  const plain = proto.Message.encode({ protocolMessage: { type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, key: { remoteJid: GROUP, id: target }, editedMessage: content, timestampMs } }).finish();
  const encPayload = messageSecretCrypto.encryptAddon(plain, secretOf.get(target) ?? randomBytes(32), iv, target, { originalSender: author, addonSender: who }, "Message Edit");
  return from(who, id, at, { secretEncryptedMessage: { targetMessageKey: { remoteJid: GROUP, id: target, participant: author, fromMe: false }, encPayload, encIv: iv, secretEncType: 2 } });
}
const plainEdit = (who: string, id: string, at: number, words: string) =>
  from(who, id, at, { protocolMessage: { type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, key: { remoteJid: GROUP, id: "M1" }, editedMessage: { conversation: words }, timestampMs: at * 1000 } });
const deletion = (target: string, id: string, at: number, who = KAVIN) => from(who, id, at, { protocolMessage: { type: proto.Message.ProtocolMessage.Type.REVOKE, key: { remoteJid: GROUP, id: target } } });
const unreadable = (id: string, message?: proto.IMessage) => from(KAVIN, id, t0, message, { pushName: "Before", messageStubType: proto.WebMessageInfo.StubType.CIPHERTEXT, messageStubParameters: ["No session"] });

const rows = async () => {
  await ingest.saved();
  const { rows } = await pool.query(
    `select m.kind, m.status, m.possibly_missed as missed, m.sender_name as sender, m.revoked_at is not null as revoked, o.wa_message_id as edits, m.text_enc, f.file_name as file
     from inbox_message m left join inbox_message o on o.id = m.edit_of left join wa_file f on f.inbox_message_id = m.id order by m.received_at, m.sent_at`,
  );
  return rows.map(({ text_enc, ...r }) => ({ ...r, text: text_enc && decrypt(text_enc, key) }));
};
/** Only the messages that matter: not the envelopes an edit or delete came in. */
const inbox = async () => (await rows()).filter((r) => r.kind !== "other" || r.missed);

beforeEach(async () => {
  await resetData();
  secretOf.clear();
  otherIds.clear();
  admins = [];
  const student = await seedStudent("a@example.com");
  studentId = student.id;
  a = client(student.cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
  const courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "DS", colour: "blue" } })).json.id;
  await pool.query("insert into wa_group (student_id, wa_jid, subject, linked_course_id) values ($1, $2, 'CS2010 group', $3)", [studentId, GROUP, courseId]);
  ingest = new Ingest(studentId, key);
  await ingest.reloadGroups();
  wa = await connect();
});

describe("an encrypted edit", () => {
  it("is stored beside its original, and nothing is flagged", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(edit("M1", "E1", t0 + 60, { conversation: "Report due Thursday" }));
    expect(await inbox()).toMatchObject([
      { kind: "text", text: "Report due Friday", status: "pending" },
      { kind: "edit", text: "Report due Thursday", status: "pending", edits: "M1", sender: "Kavin", missed: false },
    ]);
  });

  it("is still read after the worker reconnects: the message's secret is in our key store", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.secrets.flush();
    wa = await connect();
    await wa.receive(edit("M1", "E1", t0 + 60, { conversation: "Report due Thursday" }));
    expect(await inbox()).toMatchObject([{ kind: "text" }, { kind: "edit", text: "Report due Thursday" }]);
  });

  it("that can't be read is listed under Possibly Missed, and changes nothing", async () => {
    await wa.receive(from(KAVIN, "M1", t0, { conversation: "Report due Friday" })); // no secret: a message from before the upgrade
    await wa.receive(edit("M1", "E1", t0 + 60, { conversation: "Report due Thursday" }));
    expect(await inbox()).toMatchObject([{ kind: "text", text: "Report due Friday", status: "pending" }, { kind: "other", status: "done", missed: true, text: null }]);
    const { items } = (await a(activity.GET, "GET", "/activity?filter=attention")).json;
    expect(items).toMatchObject([{ type: "possibly_missed", senderName: "Kavin", groupSubject: "CS2010 group", text: null, reason: expect.stringContaining("edited") }]);
    const digest = await loadCheckThese(studentId, new Date(0), false);
    expect(selectDigest([], new Set(), "2026-12-14", digest)?.checkThese).toEqual(["Possibly missed, Kavin in CS2010 group. This message was edited, but the new text can't be read here. Check it in WhatsApp."]);
  });

  it("from someone else is not applied; the sender's own edit still is, and settles the flag", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(edit("M1", "E1", t0 + 60, { conversation: "Report cancelled" }, OTHER));
    expect(await inbox()).toMatchObject([{ kind: "text" }, { kind: "other", missed: true, text: null }]);
    await wa.receive(edit("M1", "E2", t0 + 90, { conversation: "Report due Thursday" }));
    expect(await inbox()).toMatchObject([{ kind: "text" }, { kind: "edit", text: "Report due Thursday" }]);
  });

  it("dated in the future by the sender's phone is stored with the present time, so a later correction still wins", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(edit("M1", "E1", t0 + 60, { conversation: "Report due Thursday" }, KAVIN, Date.UTC(2099, 0, 1)));
    await ingest.saved();
    expect((await pool.query("select sent_at <= now() as ok from inbox_message where kind = 'edit'")).rows).toEqual([{ ok: true }]);
  });

  it("that was read before and is sent again doesn't settle a newer one that couldn't be", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    const read = edit("M1", "E1", t0 + 60, { conversation: "Report due Thursday" });
    await wa.receive(read);
    await wa.receive(edit("M1", "E2", t0 + 90, { conversation: "Report due Monday" }, OTHER));
    await wa.receive(read, "append");
    expect((await rows()).filter((r) => r.missed)).toHaveLength(1);
  });

  it("that can't be read no longer needs checking once its message is deleted", async () => {
    await wa.receive(from(KAVIN, "M1", t0, { conversation: "Report due Friday" }));
    await wa.receive(edit("M1", "E1", t0 + 60, { conversation: "Report due Thursday" }));
    await wa.receive(deletion("M1", "R1", t0 + 90));
    expect((await rows()).filter((r) => r.missed)).toEqual([]);
  });
});

describe("while catching up, when the library merges a message with what follows it", () => {
  it("stores the message, its file and its edit, in order", async () => {
    wa.ev.buffer();
    await wa.receive(from(KAVIN, "M1", t0, withSecret("M1", pdf("Lab 4 due Friday"))), "append");
    await wa.receive(edit("M1", "E1", t0 + 60, pdf("Lab 4 due Thursday")), "append");
    wa.ev.flush();
    expect(await inbox()).toMatchObject([
      { kind: "text", text: "Lab 4 due Friday", file: "Lab 4.pdf" },
      { kind: "edit", text: "Lab 4 due Thursday", edits: "M1", file: null },
    ]);
  });

  it("stores an edit in the older, unencrypted form too", async () => {
    wa.ev.buffer();
    await wa.receive(text("M1", "Report due Friday"), "append");
    await wa.receive(plainEdit(KAVIN, "E1", t0 + 60, "Report due Thursday"), "append");
    wa.ev.flush();
    expect(await inbox()).toMatchObject([{ kind: "text", text: "Report due Friday" }, { kind: "edit", text: "Report due Thursday", edits: "M1" }]);
  });

  it("stores the message, then marks it deleted", async () => {
    wa.ev.buffer();
    await wa.receive(text("M1", "Report due Friday"), "append");
    await wa.receive(deletion("M1", "R1", t0 + 60), "append");
    wa.ev.flush();
    expect(await inbox()).toMatchObject([{ kind: "text", text: "Report due Friday", revoked: true }, { kind: "revoke", edits: "M1" }]);
  });

  it("stores messages even when the connection ends before the library lets them go", async () => {
    wa.ev.buffer();
    await wa.receive(text("M1", "Report due Friday"), "append");
    wa.ev.destroy();
    expect(await inbox()).toMatchObject([{ text: "Report due Friday" }]);
  });
});

describe("a message that can't be decrypted at first", () => {
  // The second form: the group's key arrived with the message, but the message itself couldn't be read.
  it.each([["nothing", undefined], ["only the group's key", { senderKeyDistributionMessage: { groupId: GROUP } }]])("and brought %s is stored with its text and file when it is sent again, once", async (_, content) => {
    await wa.receive(unreadable("M1", content));
    expect(await rows()).toMatchObject([{ kind: "other", status: "done", text: null, file: null }]);
    const again = from(KAVIN, "M1", t0, withSecret("M1", pdf("Lab 4 due Friday")));
    await wa.receive(again);
    await wa.receive(again);
    expect(await rows()).toMatchObject([{ kind: "text", status: "pending", text: "Lab 4 due Friday", file: "Lab 4.pdf", sender: "Kavin" }]);
  });

  it("is never replaced the other way round: a late unreadable copy keeps the text", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(unreadable("M1"));
    expect(await rows()).toMatchObject([{ kind: "text", text: "Report due Friday" }]);
  });

  it("stays deleted if it was deleted before it became readable", async () => {
    await wa.receive(unreadable("M1"));
    await wa.receive(deletion("M1", "R1", t0 + 60));
    await wa.receive(from(KAVIN, "M1", t0, withSecret("M1", pdf("Lab 4 due Friday"))));
    expect((await rows()).filter((r) => r.text || r.file)).toEqual([]);
  });
});

describe("who sent it (#156)", () => {
  const PHONE = "94770000001@s.whatsapp.net";
  const reasons = async () => (await pool.query("select payload->>'reason' as reason from activity_event where kind = 'change_kept'")).rows.map((r) => r.reason);

  it("an edit by someone else changes nothing, is listed under Possibly Missed with its text, and the sender's own still works", async () => {
    await wa.receive(from(KAVIN, "M1", t0, withSecret("M1", pdf("Lab 4 due Friday"))));
    await wa.receive(plainEdit(OTHER, "E1", t0 + 60, "Lab 4 cancelled"));
    await wa.receive(plainEdit(OTHER, "E1", t0 + 60, "Lab 4 cancelled"));
    expect(await inbox()).toMatchObject([
      { kind: "text", text: "Lab 4 due Friday", status: "pending", file: "Lab 4.pdf" },
      { kind: "other", text: "Lab 4 cancelled", status: "done", missed: true, edits: null, sender: null },
    ]);
    await wa.receive(plainEdit(KAVIN, "E2", t0 + 60, "Lab 4 due Thursday"));
    expect((await inbox()).filter((r) => r.kind === "edit")).toMatchObject([{ text: "Lab 4 due Thursday", edits: "M1", sender: "Kavin" }]);
  });

  it("an encrypted edit is refused too when its sender only reused the message's id for a message of their own", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(from(OTHER, "M1", t0 + 30, withSecret("M1", { conversation: "mine" })));
    const forged = edit("M1", "E1", t0 + 60, { conversation: "Report cancelled" }, OTHER, undefined, OTHER);
    await wa.receive(forged);
    expect((await rows()).filter((r) => r.kind === "edit")).toEqual([]);
    expect((await rows()).filter((r) => r.missed)).toMatchObject([{ kind: "other", text: "Report cancelled" }]); // listed once
    const digest = await loadCheckThese(studentId, new Date(0), false);
    expect(digest.possiblyMissed).toMatchObject([{ text: null, reason: expect.stringContaining("an edit of someone else's message") }]);
  });

  it.each([["the group's admins don't include them", [] as string[]], ["the admins can't be looked up", null]])("a delete by someone else changes nothing when %s; the sender's own still works", async (_, list) => {
    admins = list;
    await wa.receive(from(KAVIN, "M1", t0, withSecret("M1", pdf("Lab 4 due Friday"))));
    await wa.receive(deletion("M1", "R1", t0 + 60, OTHER));
    expect(await inbox()).toMatchObject([{ kind: "text", revoked: false, file: "Lab 4.pdf" }]);
    expect(await reasons()).toEqual([]); // it had changed nothing yet
    await wa.receive(deletion("M1", "R2", t0 + 90));
    expect(await inbox()).toMatchObject([{ kind: "text", revoked: true, file: null }, { kind: "revoke", edits: "M1" }]);
  });

  it("a refused delete of a message that changed something says once that the change was kept, and why", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(deletion("M1", "R0", t0 + 30, OTHER)); // before the AI read it: nothing to say yet, and no reason to stay silent later
    await ingest.saved();
    const { id: messageId } = (await pool.query("select id from inbox_message where wa_message_id = 'M1'")).rows[0];
    await pool.query("with b as (insert into ai_batch (student_id, wa_group_id) select $1, id from wa_group returning id), c as (insert into auto_change (student_id, batch_id, entity_type, entity_id, op, after_version, summary) select $1, id, 'assignment', gen_random_uuid(), 'create', 1, 'Added Report' from b returning id) insert into auto_change_source (auto_change_id, inbox_message_id) select id, $2 from c", [studentId, messageId]);
    const forged = deletion("M1", "R1", t0 + 60, OTHER);
    await wa.receive(forged);
    await wa.receive(forged);
    await wa.receive(deletion("M1", "R2", t0 + 70, OTHER));
    await ingest.saved();
    expect(await reasons()).toEqual(["It couldn't be confirmed that the sender or a group admin deleted it"]);
  });

  it("a delete by a current group admin works, whichever of their two ids WhatsApp lists", async () => {
    admins = ["94770000002@s.whatsapp.net"];
    await wa.receive(text("M1", "Report due Friday"));
    const byAdmin = deletion("M1", "R1", t0 + 60, OTHER);
    byAdmin.key.participantAlt = "94770000002@s.whatsapp.net";
    await wa.receive(byAdmin);
    expect(await inbox()).toMatchObject([{ kind: "text", revoked: true }, { kind: "revoke" }]);
  });

  it("a delete the Student makes as admin, and 'delete for me', work without any lookup", async () => {
    admins = null;
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(text("M2", "Quiz on Monday"));
    const mine = deletion("M1", "R1", t0 + 60);
    mine.key = { remoteJid: GROUP, id: "R1", fromMe: true };
    await wa.receive(mine);
    wa.ev.emit("messages.delete", { keys: [{ remoteJid: GROUP, id: "M2", fromMe: false }] });
    expect((await inbox()).filter((r) => r.kind === "text")).toMatchObject([{ revoked: true }, { revoked: true }]);
  });

  it("matches one person under two ids: both sent together, or known to the library", async () => {
    const message = text("M1", "Report due Friday");
    message.key.participantAlt = PHONE;
    await wa.receive(message);
    await wa.receive(plainEdit(PHONE, "E1", t0 + 60, "Report due Thursday"));
    otherIds.set(OTHER, "94770000002:0@s.whatsapp.net");
    await wa.receive(from(OTHER, "M2", t0, { conversation: "Quiz on Monday" }));
    await wa.receive(deletion("M2", "R2", t0 + 60, "94770000002@s.whatsapp.net"));
    expect(await inbox()).toMatchObject([{ kind: "text" }, { kind: "edit", text: "Report due Thursday" }, { kind: "text", revoked: true }, { kind: "revoke" }]);
  });

  it("matches them the other way round too: a message by private id, its edit by phone number only", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    otherIds.set(PHONE, KAVIN);
    await wa.receive(plainEdit(PHONE, "E1", t0 + 60, "Report due Thursday"));
    expect(await inbox()).toMatchObject([{ kind: "text" }, { kind: "edit", edits: "M1" }]);
  });

  it("handles a message stored before senders were kept as today", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await ingest.saved();
    await pool.query("update inbox_message set sender_hash = null");
    await wa.receive(plainEdit(OTHER, "E1", t0 + 60, "Report due Thursday"));
    expect(await inbox()).toMatchObject([{ kind: "text" }, { kind: "edit", edits: "M1" }]);
  });

  it("replaces a message that couldn't be read only with a copy from the same sender", async () => {
    await wa.receive(unreadable("M1"));
    await wa.receive(from(OTHER, "M1", t0, { conversation: "Report cancelled" }));
    expect(await rows()).toMatchObject([{ kind: "other", text: null }]);
    await wa.receive(text("M1", "Report due Friday"));
    expect(await rows()).toMatchObject([{ kind: "text", text: "Report due Friday" }]);
  });

  it.each([["names the sender outside the key", KAVIN], ["names no sender", undefined]])("takes the copy of an unreadable message that the Student's own phone sends, when it %s", async (_, participant) => {
    await wa.receive(unreadable("M1"));
    const copy = text("M1", "Report due Friday");
    await wa.receive({ ...copy, participant, key: { remoteJid: GROUP, id: "M1", fromMe: false } } as WAMessage);
    expect(await rows()).toMatchObject([{ kind: "text", text: "Report due Friday" }]);
    await wa.receive(deletion("M1", "R1", t0 + 60, OTHER));
    expect((await inbox())[0]).toMatchObject({ kind: "text", revoked: false }); // whose it is, is still known
  });

  it("a message whose id looks like one of our own rows can't block the sender's delete", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(from(OTHER, "M1:revoke", t0 + 30, { conversation: "hi" }));
    await wa.receive(deletion("M1", "R1", t0 + 60));
    expect(await inbox()).toMatchObject([{ kind: "text", revoked: true }, { kind: "revoke", edits: "M1" }]);
  });

  it("asks again on a new connection when the last one couldn't find out", async () => {
    admins = null;
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(deletion("M1", "R1", t0 + 60, OTHER));
    await ingest.saved();
    admins = [OTHER];
    wa = await connect();
    await wa.receive(deletion("M1", "R2", t0 + 70, OTHER));
    expect((await inbox())[0]).toMatchObject({ kind: "text", revoked: true });
  });

  it("writes no WhatsApp id to the log when the library reports an error", () => {
    const lines: string[] = [];
    const logger = libraryLogger({ write: (line) => void lines.push(line) });
    logger.child({ class: "x" }).error({ key: { participant: KAVIN, participantAlt: PHONE }, author: KAVIN, node: `<message from="${PHONE}"/>`, err: new Error("No session") }, "failed to decrypt message");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("No session");
    expect(lines[0]).toContain("failed to decrypt message");
    expect(lines[0]).not.toMatch(/111@|94770000001/); // with the @: the line also has a time and the machine's name
  });

  it("asks WhatsApp for the admins once for a burst of deletes, also when it doesn't answer", async () => {
    admins = null;
    lookups = 0;
    await wa.receive(text("M1", "Report due Friday"));
    for (const id of ["R1", "R2", "R3"]) await wa.receive(deletion("M1", id, t0 + 60, OTHER));
    await ingest.saved();
    expect(lookups).toBe(1);
  });

  it("stores no WhatsApp id: not as a name, and the sender only scrambled, differently in each group", async () => {
    await pool.query("insert into wa_group (student_id, wa_jid, subject, linked_semester_id) select $1, '120363000000000002@g.us', 'Batch 22', id from semester", [studentId]);
    await ingest.reloadGroups();
    const nameless = { ...text("M1", "Report due Friday"), pushName: undefined } as WAMessage;
    await wa.receive(nameless);
    await wa.receive({ ...nameless, key: { ...nameless.key, remoteJid: "120363000000000002@g.us" } });
    await ingest.saved();
    const { rows } = await pool.query("select sender_name, sender_hash from inbox_message");
    expect(rows.map((r) => r.sender_name)).toEqual(["unknown", "unknown"]);
    expect(JSON.stringify(rows)).not.toContain("111");
    expect(rows[0].sender_hash).not.toEqual(rows[1].sender_hash);
  });

  it("after the Semester is archived, erases the scrambled senders and ignores edits and deletes of its messages", async () => {
    await wa.receive(text("M1", "Report due Friday"));
    await wa.receive(plainEdit(OTHER, "E0", t0 + 30, "Report cancelled"));
    await wa.receive(deletion("M1", "R0", t0 + 30, OTHER));
    await ingest.saved();
    const hashes = (await pool.query("select unnest(sender_hash) as h from inbox_message")).rows.map((r) => r.h as string);
    expect(hashes.length).toBeGreaterThan(0);
    const { id } = (await pool.query("select id from semester")).rows[0];
    await a(archive.POST, "POST", `/semesters/${id}/archive`, { params: { id } });
    const left = JSON.stringify((await pool.query("select * from inbox_message")).rows);
    for (const h of hashes) expect(left).not.toContain(h);
    const before = await inbox();
    await wa.receive(plainEdit(KAVIN, "E1", t0 + 60, "Report due Thursday"));
    await wa.receive(edit("M1", "E2", t0 + 60, { conversation: "Report due Thursday" }));
    await wa.receive(deletion("M1", "R1", t0 + 90));
    expect(await inbox()).toEqual(before);
  });
});

it("adds nothing when a message, its edit and its delete are all sent again", async () => {
  const all = [text("M1", "Report due Friday"), edit("M1", "E1", t0 + 60, { conversation: "Report due Thursday" }), deletion("M1", "R1", t0 + 90)];
  for (const m of all) await wa.receive(m);
  const before = await rows();
  for (const m of all) await wa.receive(m, "append");
  expect(await rows()).toEqual(before);
});

it("stores the secret of a group message, never of one the Student sends privately", async () => {
  await wa.receive(text("M1", "Report due Friday"));
  await wa.receive({ key: { remoteJid: "94771112222@s.whatsapp.net", id: "P1", fromMe: true }, messageTimestamp: t0, message: withSecret("P1", { conversation: "hi" }) } as WAMessage);
  await wa.secrets.flush();
  expect((await pool.query("select key_id from wa_auth_key where key_type = 'message-secret'")).rows).toEqual([{ key_id: `${GROUP}_${KAVIN}_M1` }]);
  expect(await inbox()).toHaveLength(1);
});

it("forgets the messages' secrets when the Semester is archived, with their text (ADR-0006)", async () => {
  await wa.receive(text("M1", "Report due Friday"));
  await wa.secrets.flush();
  await ingest.saved();
  const { id } = (await pool.query("select id from semester")).rows[0];
  await a(archive.POST, "POST", `/semesters/${id}/archive`, { params: { id } });
  expect((await pool.query("select count(*)::int as n from wa_auth_key where key_type = 'message-secret'")).rows).toEqual([{ n: 0 }]);
});
