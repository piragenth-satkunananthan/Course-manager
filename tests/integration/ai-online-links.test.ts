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
import { decrypt, loadKey } from "@/server/crypto";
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

/** A message, then the AI's turn 3 minutes on, with `reply` as its operations (each from that message). */
async function told(text: string, sentAt: Date, reply: (ctx: AiContext) => object[]) {
  await ingest.handle("messages.upsert", {
    type: "notify",
    messages: [{ key: { remoteJid: GROUP, id: `M${++seq}`, fromMe: false, participant: "9477@s.whatsapp.net" }, messageTimestamp: Math.floor(+sentAt / 1000), pushName: "Kasun", message: { conversation: text } }],
  });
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
const one = (date = "2026-11-12") => () => [{ op: "set_online_link", courseId, date, start: "10:00" }];
const every = () => [{ op: "set_online_link", courseId, every: true, kind: "lecture" }];

type Occ = { date: string; onlineLink: string | null; onlineLinkEvery: boolean; onlineLinkFrom: { senderName: string | null; text: string | null; groupSubject: string } | null };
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
    expect(await lastChange()).toMatchObject({ summary: "CS2010 lecture every week: Zoom link added" });
    await told(`New link for today's lecture: ${OTHER}`, colombo("2026-11-12", "06:40"), one());
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", OTHER, false], ["2026-11-19", LINK, true]]);
    expect(await lastChange()).toMatchObject({ summary: "CS2010 lecture Thu 12 Nov: Zoom link changed" });
    // Sent before the one-class link, read after it: it loses there (most recently sent wins), and repeats the weekly link.
    await told(`Today's lecture: ${THIRD}`, colombo("2026-11-12", "06:35"), one());
    await told(`Zoom link for all DS lectures: ${LINK}`, colombo("2026-11-12", "06:45"), every);
    // The weekly link is the same, and the older one-class link gives way to it.
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", LINK, false], ["2026-11-19", LINK, true]]);
    expect((await changes()).map((c) => c.summary)).toEqual(["CS2010 lecture every week: Zoom link added", "CS2010 lecture Thu 12 Nov: Zoom link changed", "CS2010 lecture Thu 12 Nov: Zoom link changed"]);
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
    await a(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId: lectureId, date: "2026-11-12", startTime: "10:00", endTime: "12:00", every: false, link: OTHER } });
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", LINK, false]]);
    expect((await undoIt((await lastChange()).id)).status).toBe(200);
    expect(await linksIn("2026-11-09")).toEqual([["2026-11-12", OTHER, false]]);
    expect((await week("2026-11-09"))[0]!.onlineLinkFrom).toBeNull();

    await told(`All lectures: ${THIRD}`, colombo("2026-11-12", "06:56"), every);
    await told(`Next week's lecture: ${LINK}`, colombo("2026-11-12", "06:57"), one("2026-11-19"));
    for (const c of (await changes()).filter((x) => !x.undone_at).reverse()) expect((await undoIt(c.id)).status).toBe(200);
    expect(await linksIn("2026-11-09", "2026-11-16")).toEqual([["2026-11-12", OTHER, false], ["2026-11-19", null, false]]);
    expect((await pool.query("select date::text from online_class")).rows).toEqual([{ date: "2026-11-12" }]); // the AI's own row is gone
  });

  it("is blocked once the Student changed the link, or the recorder has the class", async () => {
    await told(`Today's lecture: ${LINK}`, colombo("2026-11-12", "06:55"), one());
    await a(onlineClasses.PUT, "PUT", "/online-classes", { body: { courseId, classSessionId: lectureId, date: "2026-11-12", startTime: "10:00", endTime: "12:00", every: false, link: OTHER } });
    const items = (await a(activity.GET, "GET", "/activity", { query: { filter: "changes" } })).json.items as { summary: string; canUndo: boolean; undoBlockedReason: string | null }[];
    expect(items).toMatchObject([{ summary: "CS2010 lecture Thu 12 Nov: Zoom link added", canUndo: false, undoBlockedReason: "You edited this after the change" }]);
    expect((await undoIt((await lastChange()).id)).status).toBe(409);

    await told(`All lectures: ${THIRD}`, colombo("2026-11-12", "06:56"), every);
    await told(`Sorry, today's lecture: ${LINK}`, colombo("2026-11-12", "06:57"), one());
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
