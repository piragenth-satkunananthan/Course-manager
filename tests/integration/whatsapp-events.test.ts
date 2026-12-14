// Seam: message events as Baileys itself sends them, through its real event buffer, its real edit decryption and our key
// store, into the inbox (#158). Only the connection is missing. Every message here is made up.
import { randomBytes } from "node:crypto";
import { type AuthenticationCreds, makeEventBuffer, messageSecretCrypto, MessageSecretStore, proto, type SignalKeyStoreWithTransaction, type SignalRepositoryWithLIDStore, type WAMessage } from "baileys";
import processMessage from "baileys/lib/Utils/process-message.js";
import pino from "pino";
import { beforeEach, describe, expect, it } from "vitest";
import * as activity from "@/app/api/v1/activity/route";
import * as courses from "@/app/api/v1/courses/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { decrypt, loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { selectDigest } from "@/server/domain/digest";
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

/** What the library does with a message it has decrypted: `messages.upsert` first, then whatever the message means. */
async function connect() {
  const ev = makeEventBuffer(quiet);
  ingest.listen(ev, () => true);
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
function edit(target: string, id: string, at: number, content: proto.IMessage, who = KAVIN, timestampMs = at * 1000) {
  const iv = randomBytes(12);
  const plain = proto.Message.encode({ protocolMessage: { type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, key: { remoteJid: GROUP, id: target }, editedMessage: content, timestampMs } }).finish();
  const encPayload = messageSecretCrypto.encryptAddon(plain, secretOf.get(target) ?? randomBytes(32), iv, target, { originalSender: KAVIN, addonSender: who }, "Message Edit");
  return from(who, id, at, { secretEncryptedMessage: { targetMessageKey: { remoteJid: GROUP, id: target, participant: KAVIN, fromMe: false }, encPayload, encIv: iv, secretEncType: 2 } });
}
const deletion = (target: string, id: string, at: number) => from(KAVIN, id, at, { protocolMessage: { type: proto.Message.ProtocolMessage.Type.REVOKE, key: { remoteJid: GROUP, id: target } } });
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
      { kind: "edit", text: "Report due Thursday", status: "pending", edits: "M1", sender: null, missed: false },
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
    await wa.receive(from(KAVIN, "E1", t0 + 60, { protocolMessage: { type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, key: { remoteJid: GROUP, id: "M1" }, editedMessage: { conversation: "Report due Thursday" }, timestampMs: (t0 + 60) * 1000 } }), "append");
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
  const archive = await import("@/app/api/v1/semesters/[id]/archive/route");
  await a(archive.POST, "POST", `/semesters/${id}/archive`, { params: { id } });
  expect((await pool.query("select count(*)::int as n from wa_auth_key where key_type = 'message-secret'")).rows).toEqual([{ n: 0 }]);
});
