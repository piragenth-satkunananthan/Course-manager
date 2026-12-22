// Seam: the worker's AI processor with a fake AI, the timetable, Undo and the recorder's API, against a real Postgres
// (#128, spec #124 D10): Zoom links from Course Groups go on the right class, taken from the message by code.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as activity from "@/app/api/v1/activity/route";
import * as undo from "@/app/api/v1/auto-changes/[id]/undo/route";
import * as next from "@/app/api/recorder/next/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as course from "@/app/api/v1/courses/[id]/route";
import * as courses from "@/app/api/v1/courses/route";
import * as onlineClasses from "@/app/api/v1/online-classes/route";
import * as semesters from "@/app/api/v1/semesters/route";
import * as timetable from "@/app/api/v1/timetable/route";
import type { AiContext } from "@/server/ai/context";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { undoBatch } from "@/server/data/activity";
import { requestReread } from "@/server/data/reread";
import { deleteSessionChange } from "@/server/data/timetable";
import { pool } from "@/server/db/client";
import { aiTick } from "../../src/worker/ai/batcher";
import type { AiClient } from "../../src/worker/ai/nim-client";
import { Ingest } from "../../src/worker/whatsapp/ingest";
import { client, resetData, seedStudent } from "./api";

const GROUP = "120363000000000001@g.us";
const TOKEN = "recorder-token-for-tests";
// Made up: never a real meeting.
const LINK = "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1";
const OTHER = "https://zoom.us/j/98765432109";
const THIRD = "https://us02web.zoom.us/j/11122233344";
const key = loadKey();
// Semester Mon 2 – Fri 27 Nov 2026; the lecture is on Thursdays 10:00–12:00 (Colombo is UTC+05:30).
const colombo = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`);
const clock = (date: string, time: string) => vi.setSystemTime(colombo(date, time));

let a: ReturnType<typeof client>;
let studentId: string;
let courseId: string;
let lectureId: string;
let ingest: Ingest;
let seq = 0;

beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());

beforeEach(async () => {
  clock("2026-11-12", "07:00");
  await resetData();
  await pool.query("delete from recorder_token");
  await pool.query("insert into recorder_token (token_hash) values ($1)", [createHash("sha256").update(TOKEN).digest("hex")]);
  const me = await seedStudent("a@example.com");
  studentId = me.id;
  a = client(me.cookie);
  const semesterId = (await a(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: "2026-11-02", endDate: "2026-11-27" } })).json.id;
  courseId = (await a(courses.POST, "POST", "/courses", { body: { semesterId, code: "CS2010", name: "Data Structures", colour: "blue" } })).json.id;
  await a(course.PATCH, "PATCH", `/courses/${courseId}`, { params: { id: courseId }, body: { recordOnline: true } });
  lectureId = (await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: 4, startTime: "10:00", endTime: "12:00" } })).json.id;
  await pool.query("insert into wa_group (student_id, wa_jid, subject, linked_course_id) values ($1, $2, 'CS2010 group', $3)", [studentId, GROUP, courseId]);
  ingest = new Ingest(studentId, key);
  await ingest.reloadGroups();
});

/** A message arrives in the Course Group. */
const send = (text: string, sentAt: Date) =>
  ingest.handle("messages.upsert", {
    type: "notify",
    messages: [{ key: { remoteJid: GROUP, id: `M${++seq}`, fromMe: false, participant: "9477@s.whatsapp.net" }, messageTimestamp: Math.floor(+sentAt / 1000), pushName: "Kasun", message: { conversation: text } }],
  });
/** The AI's turn 3 minutes on, with `reply` as its operations (each from every message, unless it says which). */
async function turn(reply: (ctx: AiContext) => object[]) {
  const ai: AiClient = {
    model: "fake/model",
    async complete(chat) {
      const ctx = JSON.parse(chat[1]!.content) as AiContext;
      const operations = reply(ctx).map((o) => ({ sourceMessageIds: ctx.messages.map((m) => m.id), ...o }));
      return { content: JSON.stringify({ messages: ctx.messages.map((m) => ({ id: m.id, decision: "applied", reason: "t" })), operations, unknownCourses: [] }), inputTokens: 1, outputTokens: 1 };
    },
  };
  await pool.query("update inbox_message set received_at = $1 where status = 'pending'", [new Date()]); // the database's clock isn't the faked one
  await aiTick(ai, key, new Date(Date.now() + 3 * 60_000));
}
async function told(text: string, sentAt: Date, reply: (ctx: AiContext) => object[]) {
  await send(text, sentAt);
  await turn(reply);
}
const one = (date = "2026-11-12") => () => [{ op: "set_online_link", courseId, date, start: "10:00" }];
const every = () => [{ op: "set_online_link", courseId, every: true, kind: "lecture" }];

const byHand = async (link: string | null, every = false, date = "2026-11-12") =>
  expect((await a(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId: lectureId, date, startTime: "10:00", endTime: "12:00", every, link } })).status).toBe(204);
const move = (newStart = "14:00", newEnd = "16:00") => ({ op: "reschedule_occurrence", classSessionId: lectureId, date: "2026-11-12", newDate: "2026-11-12", newStart, newEnd });

type Occ = { date: string; startTime: string; onlineLink: string | null; onlineLinkEvery: boolean; onlineLinkFrom: { senderName: string | null; text: string | null; groupSubject: string } | null };
const week = async (monday: string) => (await a(timetable.GET, "GET", "/timetable", { query: { week: monday } })).json as Occ[];
const linksIn = async (...mondays: string[]) => (await Promise.all(mondays.map(week))).flat().map((o) => [o.date, o.onlineLink, o.onlineLinkEvery]);
const changes = async () => (await pool.query("select id, summary, entity_type, undone_at from auto_change order by created_at, summary")).rows;
const lastChange = async () => (await changes()).at(-1)!;
const undoIt = async (id: string) => a(undo.POST, "POST", `/auto-changes/${id}/undo`, { params: { id } });
const missed = async () => (await pool.query("select possibly_missed from inbox_message order by sent_at")).rows.map((r) => r.possibly_missed);
async function recorderNext() {
  const res = await next.GET(new Request("http://localhost:3100/api/recorder/next", { headers: { authorization: `Bearer ${TOKEN}` } }), { params: Promise.resolve({}) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

describe("a Zoom link in a Course Group", () => {
  it("goes on the class it names, encrypted, and the class shows the message it came from", async () => {
    await told(`Today's lecture is online: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", LINK, false]]);
    const [o] = await week("2026-11-09");
    expect(o!.onlineLinkFrom).toEqual({ senderName: "Kasun", sentAt: colombo("2026-11-12", "06:55").toISOString(), text: `Today's lecture is online: ${LINK}`, groupSubject: "CS2010 group" });
    expect(await lastChange()).toMatchObject({ entity_type: "online_link", summary: "CS2010 lecture Thu 12 Nov: Zoom link added" });
    const [row] = (await pool.query("select link_enc, source_message_id from online_class")).rows;
    expect(row.link_enc.toString("latin1")).not.toContain("zoom");
    expect(decrypt(row.link_enc, key)).toBe(LINK);
    expect(row.source_message_id).toBeTruthy();
  });

  it("for all lectures goes on the weekly class; a later link replaces an older one, and an older message changes nothing", async () => {
    await told(`Zoom link for all DS lectures: ${LINK}`, colombo("2026-11-12", "06:30"), every);
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", LINK, true], ["2026-11-19", LINK, true]]);
    expect(await lastChange()).toMatchObject({ summary: "CS2010 lecture Thu 10:00, every week: Zoom link added" });
    await told(`New link for today's lecture: ${OTHER}`, colombo("2026-11-12", "06:40"), one());
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", OTHER, false], ["2026-11-19", LINK, true]]);
    expect(await lastChange()).toMatchObject({ summary: "CS2010 lecture Thu 12 Nov: Zoom link changed" });
    // Sent before the one-class link, read after it: it loses there (most recently sent wins), and repeats the weekly link.
    await told(`Today's lecture: ${THIRD}`, colombo("2026-11-12", "06:35"), one());
    await told(`Zoom link for all DS lectures: ${LINK}`, colombo("2026-11-12", "06:45"), every);
    // The weekly link is the same, and the older one-class link gives way to it.
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", LINK, false], ["2026-11-19", LINK, true]]);
    expect((await changes()).map((c) => c.summary)).toEqual(["CS2010 lecture Thu 10:00, every week: Zoom link added", "CS2010 lecture Thu 12 Nov: Zoom link changed", "CS2010 lecture Thu 12 Nov: Zoom link changed"]);
    expect(await missed()).toEqual([false, false, false, false]);
  });

  it("with no time goes on the Course's next class within 24 hours, else it is Possibly Missed", async () => {
    await told(LINK, colombo("2026-11-12", "06:55"), () => [{ op: "set_online_link", courseId }]);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", LINK, false]]);
    clock("2026-11-13", "09:00");
    await told(`Zoom: ${OTHER}`, colombo("2026-11-13", "08:55"), () => [{ op: "set_online_link", courseId }]);
    expect(await linksIn("2026-11-16")).toEqual([["2026-11-19", null, false]]);
    expect(await missed()).toEqual([false, true]);
  });
});

describe("Undo of a Zoom link", () => {
  it("puts back the link it replaced, or none, like other Auto Changes", async () => {
    await byHand(OTHER);
    clock("2026-11-12", "07:10");
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "07:05"), one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", LINK, false]]);
    expect((await undoIt((await lastChange()).id)).status).toBe(200);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, false]]);
    expect((await week("2026-11-09"))[0]!.onlineLinkFrom).toBeNull();

    await told(`All lectures: ${THIRD}`, colombo("2026-11-12", "07:06"), every);
    await told(`Next week's lecture: ${LINK}`, colombo("2026-11-12", "07:07"), one("2026-11-19"));
    for (const c of (await changes()).filter((x) => !x.undone_at).reverse()) expect((await undoIt(c.id)).status).toBe(200);
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", OTHER, false], ["2026-11-19", null, false]]);
    expect((await pool.query("select date::text from online_class")).rows).toEqual([{ date: "2026-11-12" }]); // the AI's own row is gone
  });

  it("is blocked once the Student changed the link, or the recorder has the class", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    await byHand(OTHER);
    clock("2026-11-12", "07:10");
    const items = (await a(activity.GET, "GET", "/activity", { query: { filter: "changes" } })).json.items as { summary: string; canUndo: boolean; undoBlockedReason: string | null }[];
    expect(items).toMatchObject([{ summary: "CS2010 lecture Thu 12 Nov: Zoom link added", canUndo: false, undoBlockedReason: "You edited this after the change" }]);
    expect((await undoIt((await lastChange()).id)).status).toBe(409);

    await told(`All lectures: ${THIRD}`, colombo("2026-11-12", "07:06"), every);
    await told(`Sorry, today's lecture: ${LINK}`, colombo("2026-11-12", "07:07"), one());
    clock("2026-11-12", "09:55");
    expect((await recorderNext()).json).toMatchObject({ link: LINK });
    expect(await undoIt((await lastChange()).id)).toMatchObject({ status: 409, json: { error: { message: "The recorder already has this class" } } });
  });
});

describe("a deleted message", () => {
  it("takes back the link it gave, like its other changes", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    await ingest.handle("messages.delete", { keys: [{ remoteJid: GROUP, id: `M${seq}`, fromMe: false }] });
    await told("thanks", colombo("2026-11-12", "06:58"), () => []);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", null, false]]);
    expect((await changes())[0].undone_at).toBeTruthy();
  });
});

describe("a cancelled class", () => {
  it("cancels its recording, and its Undo brings the recording back", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    await told("Today's lecture is cancelled", colombo("2026-11-12", "06:58"), () => [{ op: "cancel_occurrence", classSessionId: lectureId, date: "2026-11-12" }]);
    clock("2026-11-12", "09:55");
    expect((await recorderNext()).status).toBe(204);
    expect((await undoIt((await lastChange()).id)).status).toBe(200);
    expect((await recorderNext()).json).toMatchObject({ link: LINK });
  });
});

describe("the most recently sent wins, whatever is read first (#185 review)", () => {
  it("a link the Student set, changed or removed after the message was sent stays", async () => {
    await byHand(OTHER);
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, false]]);
    await byHand(null); // no weekly link: just removed
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:56"), one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", null, false]]);
    await byHand(OTHER, true);
    await told(`All lectures: ${LINK}`, colombo("2026-11-12", "06:57"), every);
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:57"), one());
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", OTHER, true], ["2026-11-19", OTHER, true]]);
    await byHand(null); // not this time
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:58"), one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", null, false]]);
    await byHand(null, true);
    await told(`All lectures: ${LINK}`, colombo("2026-11-12", "06:59"), every);
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", null, false], ["2026-11-19", null, false]]);
    expect(await changes()).toEqual([]);
  });

  it("a message sent after the Student's edit wins; a removed one-class link comes back with a later link for all, 'not this time' doesn't", async () => {
    await byHand(OTHER);
    await byHand(null);
    await byHand(OTHER, true, "2026-11-19");
    await byHand(null, false, "2026-11-19");
    clock("2026-11-12", "07:10");
    await told(`All lectures: ${LINK}`, colombo("2026-11-12", "07:05"), every);
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", LINK, true], ["2026-11-19", null, false]]);
    await undoIt((await lastChange()).id);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, true]]);
    await told(`All lectures: ${THIRD}`, colombo("2026-11-12", "06:50"), every); // Undo put the Student's time back too
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, true]]);
  });

  it("puts a later link for all on a class whose own link the Student removed", async () => {
    await byHand(OTHER);
    await byHand(null);
    clock("2026-11-12", "07:10");
    await told(`All lectures: ${LINK}`, colombo("2026-11-12", "07:05"), every);
    expect((await linksIn("2026-11-09")).map((o) => o[1])).toEqual([LINK]);
  });

  it("an older one-class link doesn't beat a newer link for all lectures, in any order", async () => {
    await told(`All lectures: ${OTHER}`, colombo("2026-11-12", "06:40"), every);
    await told(`Today: ${LINK}`, colombo("2026-11-12", "06:30"), one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, true]]);
    await send(`Next week: ${LINK}`, colombo("2026-11-12", "06:45"));
    await send(`All lectures: ${THIRD}`, colombo("2026-11-12", "06:50"));
    await turn((ctx) => [{ ...every()[0]!, sourceMessageIds: [ctx.messages[1]!.id] }, { ...one("2026-11-19")()[0]!, sourceMessageIds: [ctx.messages[0]!.id] }]);
    expect((await linksIn("2026-11-16")).map((o) => o[1])).toEqual([THIRD]);
  });

  it("Undo batch undoes a link and its correction read together, newest first", async () => {
    await send(`Today: ${LINK}`, colombo("2026-11-12", "06:30"));
    await send(`Sorry, today: ${OTHER}`, colombo("2026-11-12", "06:40"));
    await turn((ctx) => ctx.messages.map((m) => ({ ...one()()[0]!, sourceMessageIds: [m.id] })));
    expect((await linksIn("2026-11-09"))[0]![1]).toBe(OTHER);
    const [{ batch_id }] = (await pool.query("select batch_id from auto_change limit 1")).rows;
    const r = await undoBatch(studentId, batch_id);
    expect([r.undone.length, r.skipped]).toEqual([2, []]);
    expect((await linksIn("2026-11-09"))[0]![1]).toBeNull();
  });
});

describe("reading a message again", () => {
  const again = async (reply: () => object[]) => {
    const [m] = (await pool.query("select id from inbox_message order by sent_at limit 1")).rows;
    await requestReread(studentId, m.id);
    await turn(reply);
  };

  it("doesn't put its link over the Student's, so no older change hides a newer one", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    await byHand(OTHER);
    await again(one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, false]]);
    expect((await undoIt((await lastChange()).id)).status).toBe(409);
  });

  it("keeps the link of a class whose day has passed", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    clock("2026-11-13", "09:00");
    await again(() => []);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", LINK, false]]);
    expect((await lastChange()).undone_at).toBeNull();
  });
});

describe("the recorder takes the class while its link is written", () => {
  /** Runs `sql` in its own transaction, committed only once the AI's write is waiting for it. */
  async function meanwhile(sql: string, params: unknown[], act: () => Promise<void>) {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query(sql, params);
      const acting = act();
      await vi.waitFor(async () => expect((await c.query("select 1 from pg_locks where not granted")).rowCount).toBeGreaterThan(0), { timeout: 5000 });
      await c.query("commit");
      await acting;
    } finally {
      c.release();
    }
  }
  const row = async () => (await pool.query("select status, link_enc from online_class")).rows.map((r) => [r.status, decrypt(r.link_enc, key)]);

  it("keeps its status and link, and the message is Possibly Missed", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:50"), one());
    await meanwhile("update online_class set status = 'starting'", [], () => told(`New link for today: ${OTHER}`, colombo("2026-11-12", "06:55"), one()));
    expect(await row()).toEqual([["starting", LINK]]);
    expect(await missed()).toEqual([false, true]);
  });

  it("also when the recorder makes the class's row first; the rest of the batch still applies", async () => {
    const taken = "insert into online_class (student_id, course_id, class_session_id, date, start_time, end_time, link_enc, status) values ($1, $2, $3, '2026-11-12', '10:00', '12:00', $4, 'starting')";
    await meanwhile(taken, [studentId, courseId, lectureId, encrypt(LINK, key)], () =>
      told(`New link for today: ${OTHER}`, colombo("2026-11-12", "06:55"), () => [...one()(), { op: "create_assignment", courseId, title: "Lab 5", dueDate: "2026-11-20" }]));
    expect(await row()).toEqual([["starting", LINK]]);
    expect((await changes()).map((c) => c.entity_type)).toEqual(["assignment"]);
    expect(await missed()).toEqual([true]);
  });
});

describe("a class that moves", () => {
  it.each([["its new time", { date: "2026-11-12", start: "14:00" }], ["its old time", { date: "2026-11-12", start: "10:00" }], ["no time", {}]])("gets the link in the same message, named by %s", async (_, at) => {
    await told(`Today's lecture moved to 2pm: ${LINK}`, colombo("2026-11-12", "06:55"), () => [{ op: "set_online_link", courseId, ...at }, move()]);
    const [o] = await week("2026-11-09");
    expect(o).toMatchObject({ startTime: "14:00", onlineLink: LINK });
    expect(await missed()).toEqual([false]);
  });

  it("takes its own link along, and back when the move is undone or removed", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:30"), one());
    const link = (await lastChange()).id;
    await told("Today's lecture is moved to 2pm", colombo("2026-11-12", "06:40"), () => [move()]);
    expect((await week("2026-11-09"))[0]).toMatchObject({ startTime: "14:00", onlineLink: LINK });
    await told("3pm, sorry", colombo("2026-11-12", "06:50"), () => [move("15:00", "17:00")]);
    expect((await week("2026-11-09"))[0]).toMatchObject({ startTime: "15:00", onlineLink: LINK });
    expect((await undoIt((await changes()).find((c) => c.summary.includes("15:00"))!.id)).status).toBe(200);
    clock("2026-11-12", "13:55");
    expect((await recorderNext()).json).toMatchObject({ link: LINK, startTime: "14:00", endTime: "16:00" });
    await pool.query("update online_class set status = 'scheduled'");
    const [{ id, version }] = (await pool.query("select id, version from session_change")).rows;
    await deleteSessionChange(studentId, id, version); // by hand
    expect((await week("2026-11-09"))[0]).toMatchObject({ startTime: "10:00", onlineLink: LINK });
    expect((await undoIt(link)).status).toBe(200);
    expect((await week("2026-11-09"))[0]).toMatchObject({ startTime: "10:00", onlineLink: null });
  });
});

it("a link for every class at one time goes on that weekly class only", async () => {
  await a(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: 5, startTime: "13:00", endTime: "15:00" } });
  await told(`The 1pm lectures: ${LINK}`, colombo("2026-11-12", "06:55"), () => [{ ...every()[0]!, start: "13:00" }]);
  expect((await linksIn("2026-11-09")).map((o) => o.slice(0, 2))).toEqual([["2026-11-12", null], ["2026-11-13", LINK]]);
  expect((await changes()).map((c) => c.summary)).toEqual(["CS2010 lecture Fri 13:00, every week: Zoom link added"]);
});
