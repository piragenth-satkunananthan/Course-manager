// Seam: the Assistant's chat API (M5, #144) with a fake AI: look-ups, what it is told, history, limits and failures.
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as chatRoute from "@/app/api/v1/assistant/chat/route";
import * as messages from "@/app/api/v1/assistant/messages/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as courses from "@/app/api/v1/courses/route";
import * as semesterArchive from "@/app/api/v1/semesters/[id]/archive/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { createAssignment, createExam } from "@/server/data/assessments";
import { createNote } from "@/server/data/notes";
import { createClassSession } from "@/server/data/timetable";
import { sendMessage } from "@/server/data/assistant";
import { runTool, startAsk } from "@/server/assistant/tools";
import { RETRY_AFTER_MS } from "@/server/assistant/answer";
import type { ChatMessage } from "@/server/assistant/nim-chat";
import { pool } from "@/server/db/client";
import type { AssistantEvent } from "@/shared/schemas/assistant";
import { client, ORIGIN, resetData, seedStudent } from "./api";

const NOW = new Date("2026-09-09T04:30:00Z"); // Wed 9 Sep 2026, 10:00 in Colombo
let a: { id: string; cookie: string }, b: typeof a;
let courseId: string, theirCourseId: string, theirNoteId: string, semesterId: string;

// A stand-in for NVIDIA: answers the replies queued in `script`, and keeps what it was sent.
type Reply = { status?: number; content?: string; calls?: [string, unknown][]; finish?: string; hold?: Promise<unknown> };
let nim: Server;
let script: Reply[] = [];
let asked: { messages: ChatMessage[]; tool_choice: string; tools: { function: { name: string } }[] }[] = [];

beforeAll(async () => {
  nim = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", async () => {
      asked.push(JSON.parse(body));
      const r = script.shift() ?? { content: "Out of replies" };
      await r.hold;
      res.writeHead(r.status ?? 200, { "content-type": "application/json" }).end(
        JSON.stringify({ choices: [{ finish_reason: r.finish ?? "stop", message: { content: r.content ?? null, tool_calls: r.calls?.map(([name, args], i) => ({ id: `call${i}`, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } })) } }] }),
      );
    });
  });
  await new Promise<void>((ok) => nim.listen(0, "127.0.0.1", ok));
  vi.stubEnv("NIM_BASE_URL", `http://127.0.0.1:${(nim.address() as { port: number }).port}`);
  vi.stubEnv("NIM_API_KEY", "nvapi-test");
  vi.stubEnv("NIM_MODEL", "fake/model");
  RETRY_AFTER_MS.fill(10); // the real waits are seconds
});
afterAll(() => (nim.close(), vi.unstubAllEnvs()));

beforeEach(async () => {
  script = [];
  asked = [];
  await resetData();
  [a, b] = [await seedStudent("a@example.com"), await seedStudent("b@example.com")];
  const make = async (who: typeof a, code: string) => {
    const api = client(who.cookie);
    const sem = (await api(semesters.POST, "POST", "/semesters", { body: { name: `${code} Semester`, startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id as string;
    return { sem, id: (await api(courses.POST, "POST", "/courses", { body: { semesterId: sem, code, name: code === "CS2010" ? "Data Structures" : "Secret Studies", colour: "blue" } })).json.id as string };
  };
  ({ sem: semesterId, id: courseId } = await make(a, "CS2010"));
  ({ id: theirCourseId } = await make(b, "ZZ9999"));
  theirNoteId = (await createNote(b.id, theirCourseId, { title: "Private note" })).id;
});

const events = (raw: string) => raw.split("\n\n").filter(Boolean).map((e) => JSON.parse(e.slice(6)) as AssistantEvent);
const post = (text: string, cookie = a.cookie) =>
  messages.POST(new Request(`${ORIGIN}/api/v1/assistant/messages`, { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ text }) }), {});
const say = async (text: string) => events(await (await post(text)).text());
const history = async (cookie = a.cookie) => (await client(cookie)(messages.GET, "GET", "/assistant/messages")).json as { role: string; text: string; links: { label: string; href: string }[] }[];
const look = async (who: typeof a, name: string, args: unknown) => runTool(await startAsk(who.id, NOW), name, JSON.stringify(args));
const addAssignment = (title: string, dueDate: string) => client(a.cookie)(assignments.POST, "POST", "/assignments", { body: { courseId, title, dueDate } });

describe("answering", () => {
  it("answers from a lecture file with a link to the page, and then every change waits for Apply (#261)", async () => {
    const n = await createNote(a.id, courseId, { title: "Slides" });
    const { rows } = await pool.query("insert into attachment (student_id, note_id, file_name, content_type, size_bytes, blob_name, status, text_status) values ($1, $2, 'Week 3.pdf', 'application/pdf', 1, 'x', 'ready', 'ready') returning id", [a.id, n.id]);
    for (const page of [1, 12]) await pool.query("insert into attachment_page (attachment_id, page, student_id, text) values ($1, $2, $3, 'A heap keeps the largest item at the root')", [rows[0].id, page, a.id]);
    await pool.query("update \"user\" set ask_lecture_files = true");
    script = [{ calls: [["lecture_files", { words: "heap" }]] }, { content: "The largest item is at the root (Week 3.pdf, page 12)." }];
    await say("what is a heap?");
    expect((await history())[1]!.links).toEqual([{ label: "Week 3.pdf, page 12", href: `/courses/${courseId}/notes/${n.id}?file=${rows[0].id}#page=12` }, { label: "Notes", href: "/notes" }]); // not page 1
    script = [{ calls: [["add_note", { course: "CS2010", title: "Heaps", text: "The largest item is at the root" }]] }, { content: "It is waiting for Apply." }];
    expect((await say("add that as a note")).at(-1)).toMatchObject({ messages: [{}, { actions: [], proposal: { status: "open" } }] });
  });

  it("looks it up, says what it is doing, and answers with links to what the answer names", async () => {
    await addAssignment("Lab report 3", "2026-09-11");
    await addAssignment("Essay", "2026-10-02");
    script = [{ calls: [["deadlines", {}]] }, { content: "**Lab report 3** is due Fri 11 Sept 2026." }]; // bold is dropped: the panel shows plain text
    const got = await say("what's due this week?");
    expect(got.map((e) => (e.type === "doing" ? e.text : e.type))).toEqual(["Thinking…", "Looking at your Deadlines…", "done"]);
    const saved = await history();
    expect(saved.map((m) => [m.role, m.text])).toEqual([["student", "what's due this week?"], ["assistant", "Lab report 3 is due Fri 11 Sept 2026."]]);
    expect(saved[1]!.links).toEqual([{ label: "Lab report 3", href: expect.stringMatching(/^\/assignments\?course=.+#assignment-/) }, { label: "Deadlines", href: "/assignments" }]);
    // The AI was given the result of the tool it called, under that call's id.
    expect(asked[1]!.messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call0", content: expect.stringContaining("Lab report 3") });
  });

  it("remembers earlier messages, and stores them encrypted", async () => {
    script = [{ calls: [["courses", {}]] }, { content: "You have CS2010." }, { calls: [["timetable", { from: "2026-09-07", to: "2026-09-13" }]] }, { content: "Mondays." }];
    await say("which Courses do I have?");
    await say("and when?");
    expect(asked[2]!.messages.slice(1).map((m) => [m.role, m.content])).toEqual([["user", "which Courses do I have?"], ["assistant", "You have CS2010."], ["user", "and when?"]]);
    const { rows } = await pool.query("select text_enc from assistant_message");
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.text_enc.toString("utf8")).not.toMatch(/Courses|CS2010|Mondays|when/);
  });

  it("stops after 6 AI calls: the last one must answer", async () => {
    script = [...Array.from({ length: 5 }, (): Reply => ({ calls: [["courses", {}]] })), { content: "CS2010." }];
    expect((await say("?? ")).at(-1)).toMatchObject({ type: "done" });
    expect(asked.map((r) => r.tool_choice)).toEqual(["auto", "auto", "auto", "auto", "auto", "none"]);
  });

  it("tries once more after an empty answer, also after the last call", async () => {
    script = [{ content: "" }, { content: "CS2010." }];
    expect((await say("which Courses?")).at(-1)).toMatchObject({ type: "done", messages: [{}, { text: "CS2010." }] });
    script = [...Array.from({ length: 5 }, (): Reply => ({ calls: [["courses", {}]] })), { content: "" }, { content: "CS2010 again." }];
    expect((await say("and now?")).at(-1)).toMatchObject({ messages: [{}, { text: "CS2010 again." }] });
    expect(asked.at(-1)!.tool_choice).toBe("none");
  });

  it("has an answer given without a look-up looked up, once", async () => {
    await addAssignment("Essay", "2026-10-02");
    script = [{ content: "Hello." }, { content: "Hello." }];
    expect((await say("hi")).at(-1)).toMatchObject({ messages: [{}, { text: "Hello." }] });
    script = [{ content: "The app has nothing." }, { calls: [["deadlines", {}]] }, { content: "Essay is due Fri 2 Oct." }];
    expect((await say("what's due?")).at(-1)).toMatchObject({ messages: [{}, { text: "Essay is due Fri 2 Oct." }] });
    script = [{ content: "I can't do that." }, { content: "I can't do that." }];
    expect((await say("write my essay")).at(-1)).toMatchObject({ messages: [{}, { text: "I can't do that." }] });
    expect(asked).toHaveLength(7);
  });

  it("tells the AI what was wrong with a call, so it can correct itself", async () => {
    script = [{ calls: [["timetable", { from: "2026-09-09", to: "2026-09-01" }], ["deadlines", { course: "Physics" }], ["drop_table", {}], ["courses", "{nope"]] }, { content: "I can't find Physics." }];
    await say("physics?");
    const results = asked[1]!.messages.filter((m) => m.role === "tool").map((m) => m.content);
    expect(results).toEqual([expect.stringContaining("before"), expect.stringMatching(/No Course called .*CS2010 Data Structures/), expect.stringContaining("no tool"), expect.stringContaining("valid JSON")]);
  });

  it.each([
    [{ status: 429 }, "The AI is busy. Try again in a minute."],
    [{ status: 503 }, "The AI is busy. Try again in a minute."],
    [{ status: 400, content: "Function id 'f1': DEGRADED function cannot be invoked" }, "The AI is busy. Try again in a minute."], // a model down for a while
    [{ status: 401 }, "NVIDIA refused the API key. Check Settings → AI."],
    [{ status: 410 }, "NVIDIA doesn't offer the chosen model. Check Settings → AI."], // retired (Mistral Large 4, Dec 2026)
    [{ content: "" }, "The AI didn't give an answer. Try again."],
    [{ content: "half an ans", finish: "length" }, "The AI didn't give an answer. Try again."],
  ] as [Reply, string][])("says plainly that the AI failed (%j), and stores nothing", async (reply, message) => {
    // An empty answer gets one more try; NVIDIA being busy, three.
    script = [reply, ...(reply.content === "" ? [reply] : (reply.status ?? 0) >= 429 || reply.content?.includes("DEGRADED") ? [reply, reply, reply] : []), { content: "Fine now." }];
    expect((await say("hi")).at(-1)).toEqual({ type: "failed", message });
    expect(await history()).toEqual([]);
    expect((await say("hi")).at(-1)).toMatchObject({ type: "done" }); // not stuck as busy
  });

  it("tries a call again when NVIDIA refuses it mid-answer, so what was started gets finished", async () => {
    script = [{ calls: [["courses", {}]] }, { status: 503 }, { status: 429 }, { content: "You have CS2010." }];
    expect((await say("my courses?")).at(-1)).toMatchObject({ type: "done", messages: [{}, { text: "You have CS2010." }] });
    expect(asked).toHaveLength(4);
  });

  it("says while an answer is on its way, so an app that lost it can wait for it instead of asking again (#210)", async () => {
    const chat = async (who = a) => (await client(who.cookie)(chatRoute.GET, "GET", "/assistant/chat")).json;
    let letGo: (done: null) => void = () => {};
    script = [{ calls: [["courses", {}]] }, { content: "You have CS2010.", hold: new Promise((ok) => (letGo = ok)) }];
    const reply = await post("my courses?");
    await reply.body!.cancel(); // the connection drops
    expect(await chat()).toEqual({ answering: true, messages: [] });
    expect(await chat(b)).toEqual({ answering: false, messages: [] });
    letGo(null);
    await vi.waitFor(async () => expect(await chat()).toMatchObject({ answering: false, messages: [{ text: "my courses?" }, { text: "You have CS2010." }] }));
    expect(asked).toHaveLength(2);
    script = [{ status: 401 }];
    await say("and next week?");
    expect(await chat()).toMatchObject({ answering: false, messages: [{}, {}] });
  });

  it("logs no question, answer or title", async () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    await addAssignment("Very private title", "2026-09-11");
    script = [{ calls: [["search", { words: "private" }]] }, { content: "Very private title" }];
    await say("secret question");
    const logged = JSON.stringify(out.mock.calls);
    out.mockRestore();
    expect(logged).toContain("assistant message");
    expect(logged).not.toMatch(/private|secret/i);
  });
});

describe("limits", () => {
  it("takes one message at a time, and can't be cleared meanwhile", async () => {
    let release!: () => void;
    script = [{ content: "First.", hold: new Promise<void>((ok) => (release = ok)) }];
    const first = await post("one");
    expect((await post("two")).status).toBe(429);
    expect((await client(a.cookie)(messages.DELETE, "DELETE", "/assistant/messages")).status).toBe(429);
    release();
    expect(events(await first.text()).at(-1)).toMatchObject({ type: "done" });
  });

  it("finishes and keeps the answer when the page is closed", async () => {
    let release!: () => void;
    script = [{ calls: [["courses", {}]] }, { content: "Still here.", hold: new Promise<void>((ok) => (release = ok)) }];
    await (await post("one")).body!.cancel();
    release();
    await vi.waitFor(async () => expect((await history()).map((m) => m.text)).toEqual(["one", "Still here."]));
  });

  it("takes 10 messages a minute, and 1 to 1,000 characters", async () => {
    for (let i = 0; i < 10; i++) {
      script = [{ content: "ok" }];
      expect((await say("x".repeat(1000))).at(-1)).toMatchObject({ type: "done" });
    }
    const eleventh = await post("again");
    expect([eleventh.status, (await eleventh.json()).error.message]).toEqual([429, "Too many messages. Wait a minute and try again."]);
    for (const text of ["", "   ", "x".repeat(1001)]) expect((await post(text, b.cookie)).status).toBe(400);
  });

  it("gives up after its time limit", async () => {
    const { answer } = await import("@/server/assistant/answer");
    const { nimChat } = await import("@/server/assistant/nim-chat");
    script = [{ content: "late", hold: new Promise((ok) => setTimeout(ok, 300)) }];
    const ai = nimChat({ apiKey: "k", model: "m", base: process.env.NIM_BASE_URL!, keySource: "server" });
    await expect(answer(await startAsk(a.id, NOW), [], "hi", { ai, doing: () => {}, changes: { run: async () => ({ done: [], problem: null }), propose: async () => {} }, timeLimitMs: 50 })).rejects.toThrow("That took too long");
  });
});

describe("what the tools see", () => {
  it("only the signed-in Student's data", async () => {
    await createAssignment(b.id, { courseId: theirCourseId, title: "Their essay", dueDate: "2026-09-10" } as never);
    await createExam(b.id, { courseId: theirCourseId, title: "Their exam", date: "2026-09-10" } as never);
    await createClassSession(b.id, theirCourseId, { kind: "lecture", weekday: 3, startTime: "08:00", endTime: "10:00", location: null, repeatEveryWeeks: 1, startsWeek: 1, sessionGroupId: null });
    const calls: [string, unknown][] = [
      ["timetable", { from: "2026-09-07", to: "2026-09-13" }], ["deadlines", { status: "all" }], ["attendance", {}], ["courses", {}], ["semesters", {}], ["notes", {}], ["notes", { noteId: theirNoteId }],
      ["search", { words: "their" }], ["search", { words: "private" }], ["search", { words: "secret" }], ["deadlines", { course: "ZZ9999" }], ["settings", {}],
    ];
    for (const [name, args] of calls) expect(JSON.stringify(await look(a, name, args)), name).not.toMatch(/Their|Private|Secret Studies|ZZ9999 S/);
    expect(JSON.stringify(await look(b, "deadlines", {}))).toMatch(/Their essay.*Their exam/); // the same call does find them for their owner
    expect(asked).toEqual([]);
  });

  it("search gives an Exam's place and an Assignment's details too", async () => {
    await createExam(a.id, { courseId, title: "Mid exam", date: "2026-10-14", startTime: "09:00", location: "Hall 1", topics: "Trees", kindLabel: null });
    await createAssignment(a.id, { courseId, title: "Mid project", dueDate: "2026-10-30", dueTime: null, description: "Build a trie", submitWhere: "LMS", isGroupWork: false });
    expect(await look(a, "search", { words: "mid" })).toMatchObject({ data: { exams: [{ start: "09:00", place: "Hall 1", topics: "Trees" }], assignments: [{ details: "Build a trie", submitWhere: "LMS" }] } });
  });

  it("not their chat either", async () => {
    script = [{ content: "Hello." }];
    await say("hi");
    expect(await history(b.cookie)).toEqual([]);
  });

  it("no email address in the settings", async () => {
    expect(JSON.stringify(await look(a, "settings", {}))).not.toContain("@");
  });

  it("the timetable with a class's day, moved and cancelled ones, and days off", async () => {
    await createClassSession(a.id, courseId, { kind: "lecture", weekday: 3, startTime: "08:00", endTime: "10:00", location: "Hall 1", repeatEveryWeeks: 1, startsWeek: 1, sessionGroupId: null });
    expect(await look(a, "timetable", { from: "2026-09-07", to: "2026-09-13", course: "data structures" })).toMatchObject({
      data: { classes: { rows: [{ day: "Wed 9 Sept 2026", start: "08:00", end: "10:00", course: "CS2010", kind: "Lecture", place: "Hall 1", status: "normal" }] }, daysOff: [] },
    });
    expect(await look(a, "timetable", { from: "2026-01-01", to: "2026-12-31" })).toEqual({ problem: "Ask for at most 62 days." });
  });
});

describe("erasing the chat", () => {
  beforeEach(async () => {
    script = [{ content: "Hello." }];
    await say("hi");
    expect(await history()).toHaveLength(2);
  });
  it("Clear chat", async () => {
    expect((await client(a.cookie)(messages.DELETE, "DELETE", "/assistant/messages")).status).toBe(204);
    expect(await history()).toEqual([]);
  });
  it("archiving the Semester", async () => {
    await client(a.cookie)(semesterArchive.POST, "POST", `/semesters/${semesterId}/archive`, { params: { id: semesterId } });
    expect(await history()).toEqual([]);
  });
  it("archiving it while an answer is on its way stores nothing", async () => {
    const stream = await sendMessage(a.id, "late", {
      ai: async () => {
        await client(a.cookie)(semesterArchive.POST, "POST", `/semesters/${semesterId}/archive`, { params: { id: semesterId } });
        return { content: "Too late.", calls: [] };
      },
    });
    expect(events(await new Response(stream).text()).at(-1)).toMatchObject({ type: "done" }); // still shown once
    expect(await history()).toEqual([]);
  });
  it("deleting the account", async () => {
    await pool.query(`delete from "user" where id = $1`, [a.id]);
    expect((await pool.query("select 1 from assistant_message")).rowCount).toBe(0);
  });
});
