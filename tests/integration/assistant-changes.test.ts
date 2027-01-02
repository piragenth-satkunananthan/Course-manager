// Seam: changing things through the Assistant's chat API (M5, #145), with a fake AI: what runs at once, what waits for
// Apply, what it asks about, Undo, and the Activity Log. Courses, the Semester, Notes and Settings too (#146).
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as undo from "@/app/api/v1/assistant/actions/[id]/undo/route";
import * as messages from "@/app/api/v1/assistant/messages/route";
import * as apply from "@/app/api/v1/assistant/proposals/[id]/apply/route";
import * as cancel from "@/app/api/v1/assistant/proposals/[id]/cancel/route";
import type { AskAi, ChatMessage } from "@/server/assistant/nim-chat";
import { listActivity } from "@/server/data/activity";
import { createAssignment, createExam, listAssignments, listExams, updateAssignment, setAssignmentStatus } from "@/server/data/assessments";
import { sendMessage, suggestSteps } from "@/server/data/assistant";
import { putAttendance } from "@/server/data/attendance";
import { createCourse, listCourses } from "@/server/data/courses";
import { getNote, listNotes } from "@/server/data/notes";
import { archiveSemester, createSemester, listSemesters } from "@/server/data/semesters";
import { getSettings, updateSettings } from "@/server/data/settings";
import { createClassSession, getOccurrences, listClassSessions } from "@/server/data/timetable";
import { db, pool } from "@/server/db/client";
import { course, semester, waGroup } from "@/server/db/schema";
import { AssignmentCreate } from "@/shared/schemas/assignment";
import type { AssistantEvent, AssistantMessage } from "@/shared/schemas/assistant";
import { CourseCreate } from "@/shared/schemas/course";
import { ExamCreate } from "@/shared/schemas/exam";
import { noteText } from "@/shared/schemas/note";
import { addSteps, listSteps } from "@/server/data/assignment-steps";
import { client, resetData, seedStudent } from "./api";
import { RETRY_AFTER_MS } from "@/server/assistant/answer";

const NOW = new Date("2026-09-09T04:30:00Z"); // Wed 9 Sep 2026, 10:00 in Colombo
let me: { id: string; cookie: string }, other: typeof me;
let dsa: string, maths: string, lecture: string;
let heard: ChatMessage[] = [];

beforeEach(async () => {
  await resetData();
  [me, other] = [await seedStudent("a@example.com"), await seedStudent("b@example.com")];
  const sem = await createSemester(me.id, { name: "S1", startDate: "2026-08-03", endDate: "2026-12-18" });
  const course = async (code: string, name: string) => (await createCourse(me.id, CourseCreate.parse({ semesterId: sem.id, code, name, colour: "blue" }))).id;
  [dsa, maths] = [await course("CS2010", "Data Structures"), await course("MA2030", "Linear Algebra")];
  lecture = (await createClassSession(me.id, dsa, { kind: "lecture", weekday: 1, startTime: "08:00", endTime: "10:00", location: "Hall 1", repeatEveryWeeks: 1, startsWeek: 1, sessionGroupId: null })).id;
});

/** Sends a message to an AI that makes these calls at once, then says "Right." Returns the answer. */
const say = (...calls: [string, object][]) => type("do it", "Right.", ...calls);
/** The same, with the Student's own words and the AI's last ones. */
async function type(words: string, reply: string, ...calls: [string, object][]): Promise<AssistantMessage> {
  let turn = 0;
  const ai: AskAi = async (m) => {
    heard = m;
    return turn++ ? { content: reply, calls: [] } : { content: "", calls: calls.map(([name, args], i) => ({ id: `c${i}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) };
  };
  const raw = await new Response(await sendMessage(me.id, words, { ai, now: NOW })).text();
  const last = JSON.parse(raw.trim().split("\n\n").at(-1)!.slice(6)) as AssistantEvent;
  if (last.type !== "done") throw new Error(JSON.stringify(last));
  return last.messages[1]!;
}
const toldAi = () => heard.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
const api = (who = me) => client(who.cookie);
const doUndo = (id: string, who = me) => api(who)(undo.POST, "POST", `/assistant/actions/${id}/undo`, { params: { id } });
const decide = (what: typeof apply, id: string, who = me) => api(who)(what.POST, "POST", `/assistant/proposals/${id}/x`, { params: { id } });
const add = (title: string, dueDate = "2026-09-11", courseId = dsa) => createAssignment(me.id, AssignmentCreate.parse({ courseId, title, dueDate }));
const titles = async () => (await listAssignments(me.id, {})).map((a) => a.title).sort();

describe("small changes run at once, as the Student's own, with Undo", () => {
  it("adds an Assignment", async () => {
    const m = await say(["add_assignment", { course: "data structures", title: "Lab report 3", dueDate: "2026-09-18", dueTime: "16:30" }]);
    expect(m.actions).toMatchObject([{ summary: "Added CS2010 Lab report 3, due Fri 18 Sept, 16:30", canUndo: true }]);
    expect(await listAssignments(me.id, {})).toMatchObject([{ title: "Lab report 3", courseId: dsa, dueTime: "16:30", source: "manual" }]);
    expect(toldAi()).toEqual([{ done: ["Added CS2010 Lab report 3, due Fri 18 Sept, 16:30"] }]);
    expect((await doUndo(m.actions[0]!.id)).json).toMatchObject({ undoneAt: expect.any(String), canUndo: false });
    expect(await titles()).toEqual([]);
    expect((await doUndo(m.actions[0]!.id)).status).toBe(409);
  });

  it("edits one and hands it in; each is undone on its own", async () => {
    await add("Lab report 3");
    const m = await say(["edit_assignment", { title: "lab report", set: { dueDate: "2026-09-14", details: "Two pages" }, status: "submitted" }]);
    expect(m.actions.map((a) => a.summary)).toEqual(["CS2010 Lab report 3: due Mon 14 Sept, details changed", "CS2010 Lab report 3: submitted"]);
    for (const a of m.actions) expect((await doUndo(a.id)).status).toBe(200);
    expect(await listAssignments(me.id, {})).toMatchObject([{ dueDate: "2026-09-11", description: null, status: "todo" }]);
  });

  it("adds and edits an Exam; taking its date away takes the time too", async () => {
    await say(["add_exam", { course: "CS2010", title: "Mid exam", date: "2026-10-14", start: "09:00" }]);
    const m = await say(["edit_exam", { title: "mid", set: { date: null } }]);
    expect(await listExams(me.id, {})).toMatchObject([{ date: null, startTime: null }]);
    await doUndo(m.actions[0]!.id);
    expect(await listExams(me.id, {})).toMatchObject([{ date: "2026-10-14", startTime: "09:00" }]);
  });

  it("an announced date goes to the Exam that is there, not to a second one", async () => {
    await say(["add_exam", { course: "CS2010", title: "Mid-semester exam" }]);
    expect((await say(["add_exam", { course: "CS2010", title: "Midterm", date: "2026-10-16" }])).actions).toEqual([]);
    expect(toldAi()[0].notDone).toMatch(/already has "Mid-semester exam" \(no date yet\).*use edit_exam/);
    for (const input of [{ title: "Midterm", anotherOne: true }, { title: "Quiz 1" }, { title: "Quiz 2" }, { title: "Final exam" }, { title: "Lab test" }])
      expect((await say(["add_exam", { course: "CS2010", date: "2026-10-16", ...input }])).actions).toHaveLength(1);
  });

  it("moves, cancels and restores one class", async () => {
    const on = async (d: string) => (await getOccurrences(me.id, d, d)).map((o) => [o.status, o.startTime, o.endTime]);
    await say(["change_class", { course: "CS2010", date: "2026-09-14", action: "move", newDate: "2026-09-15", newStart: "13:00", newEnd: "15:00" }]);
    expect(await on("2026-09-15")).toEqual([["rescheduled", "13:00", "15:00"]]);
    const m = await say(["change_class", { course: "CS2010", date: "2026-09-15", action: "cancel" }]); // the moved one
    expect((await getOccurrences(me.id, "2026-09-14", "2026-09-15")).map((o) => o.status)).toEqual(["cancelled"]);
    await doUndo(m.actions[0]!.id);
    await say(["change_class", { course: "CS2010", date: "2026-09-15", action: "restore" }]);
    expect(await on("2026-09-14")).toEqual([["normal", "08:00", "10:00"]]);
    await say(["add_class", { course: "CS2010", kind: "tutorial", date: "2026-09-16", start: "10:00", end: "11:00" }]);
    expect(await on("2026-09-16")).toEqual([["extra", "10:00", "11:00"]]);
  });

  it("changes a weekly class from now on, keeping earlier weeks and marks", async () => {
    await putAttendance(me.id, { classSessionId: lecture, date: "2026-09-07", status: "present" }, NOW);
    const m = await say(["change_weekly_class", { course: "CS2010", to: { weekday: 3, start: "14:00", end: "16:00" } }]);
    expect(m.proposal).toBeNull();
    const weeks = (await getOccurrences(me.id, "2026-09-07", "2026-09-17")).map((o) => [o.date, o.startTime, o.attendance]);
    expect(weeks).toEqual([["2026-09-07", "08:00", "present"], ["2026-09-09", "14:00", null], ["2026-09-16", "14:00", null]]);
    for (const a of [...m.actions].reverse()) expect((await doUndo(a.id)).status).toBe(200);
    expect((await getOccurrences(me.id, "2026-09-07", "2026-09-17")).map((o) => o.date)).toEqual(["2026-09-07", "2026-09-14"]);
  });

  it("marks Attendance, only for classes that have started", async () => {
    const m = await say(["mark_attendance", { course: "CS2010", date: "2026-09-07", status: "absent" }]);
    expect(m.actions[0]!.summary).toBe("CS2010 Lecture on Mon 7 Sept: absent");
    await doUndo(m.actions[0]!.id);
    expect((await getOccurrences(me.id, "2026-09-07", "2026-09-07"))[0]!.attendance).toBeNull();
    const later = await say(["mark_attendance", { course: "CS2010", date: "2026-09-14", status: "present" }]);
    expect(later.actions).toEqual([]);
    expect(toldAi()[0].notDone).toMatch(/no class that has started/);
  });
});

describe("Courses, the Semester, Notes and Settings (#146)", () => {
  const courses = async () => (await listCourses(me.id, {})).filter((c) => !c.archivedAt);
  const undoIt = async (m: AssistantMessage) => expect((await doUndo(m.actions[0]!.id)).status).toBe(200);

  it("adds a Course, which the next call can already use; Undo only while nothing is in it", async () => {
    const m = await say(["add_course", { code: "PH2040", name: "Physics", lecturer: "Dr. Alwis" }]);
    expect(await courses()).toMatchObject([{ code: "CS2010" }, { code: "MA2030" }, { code: "PH2040", lecturerName: "Dr. Alwis", colour: "violet" }]);
    const nick = await say(["nickname", { course: "physics", nickname: "Phy", action: "add" }]);
    expect((await doUndo(m.actions[0]!.id)).json.error.code).toBe("UNDO_BLOCKED");
    await undoIt(nick);
    await undoIt(m);
    expect((await courses()).map((c) => c.code)).toEqual(["CS2010", "MA2030"]);
  });

  it("edits only what was said, and puts it back", async () => {
    await say(["edit_course", { course: "CS2010", set: { lecturer: "Dr. Perera" } }]);
    const m = await say(["edit_course", { course: "CS2010", set: { name: "Data Structures and Algorithms", leastAttendancePercent: 75 } }]);
    expect((await courses())[0]).toMatchObject({ name: "Data Structures and Algorithms", attendanceMinPercent: 75, lecturerName: "Dr. Perera", code: "CS2010" });
    await undoIt(m);
    expect((await courses())[0]).toMatchObject({ name: "Data Structures", attendanceMinPercent: 80, lecturerName: "Dr. Perera" });
  });

  it("adds a Session Group and picks it; removing a nickname asks first", async () => {
    const added = await say(["add_session_group", { course: "CS2010", name: "Group B" }]);
    const picked = await say(["edit_course", { course: "CS2010", set: { mySessionGroup: "B" } }]);
    expect(picked.actions[0]!.summary).toBe("CS2010: your Session Group Group B");
    expect((await doUndo(added.actions[0]!.id)).status).toBe(409); // it is the Student's own now
    await undoIt(picked);
    await undoIt(added);
    await say(["nickname", { course: "CS2010", nickname: "dsa", action: "add" }]);
    expect((await say(["nickname", { course: "CS2010", nickname: "DSA", action: "remove" }])).proposal!.changes).toEqual(['Remove the nickname "dsa" from CS2010']);
  });

  it("archives a Course after Apply, with Undo", async () => {
    const id = (await say(["remove_course", { course: "MA2030", how: "archive" }])).proposal!.id;
    const done = (await decide(apply, id)).json.message as AssistantMessage;
    expect((await courses()).map((c) => c.code)).toEqual(["CS2010"]);
    await undoIt(done);
    expect((await courses()).map((c) => c.code)).toEqual(["CS2010", "MA2030"]);
  });

  it("deleting a Course or a Note asks, says it can't be undone, and has no Undo", async () => {
    await say(["add_note", { course: "MA2030", title: "Matrices", text: "Rank" }]);
    for (const [call, args, says] of [["delete_note", { title: "matrices" }, /^Delete the MA2030 Note "Matrices".* can't be undone$/], ["remove_course", { course: "MA2030", how: "delete" }, /^Delete MA2030 .* can't be undone$/]] as const) {
      const m = await say([call, args]);
      expect(m.actions).toEqual([]);
      expect(m.proposal!.changes).toEqual([expect.stringMatching(says)]);
      const done = (await decide(apply, m.proposal!.id)).json.message as AssistantMessage;
      expect(done.actions[0]).toMatchObject({ canUndo: false, undoBlockedReason: "This can't be undone" });
      expect((await doUndo(done.actions[0]!.id)).status).toBe(409);
    }
    expect((await courses()).map((c) => c.code)).toEqual(["CS2010"]);
  });

  it("new Semester dates wait for Apply; a new name doesn't", async () => {
    const now = async () => (await listSemesters(me.id))[0]!;
    await undoIt(await say(["edit_semester", { name: "Year 2" }]));
    const m = await say(["edit_semester", { endDate: "2026-12-25" }]);
    expect(m.proposal!.changes).toEqual(["S1: ends Fri 25 Dec 2026 instead of Fri 18 Dec 2026"]);
    const done = (await decide(apply, m.proposal!.id)).json.message as AssistantMessage;
    expect((await now()).endDate).toBe("2026-12-25");
    await say(["day_off", { action: "add", kind: "holiday", date: "2026-12-24" }]);
    expect((await doUndo(done.actions[0]!.id)).json.error.message).toMatch(/fall outside/); // the screens' rule holds for Undo too
    expect(await now()).toMatchObject({ name: "S1", endDate: "2026-12-25" });
  });

  describe("a new Semester (#251)", () => {
    const next = { name: "S2", startDate: "2027-01-10", endDate: "2027-05-28" };
    const all = async () => Object.fromEntries((await listSemesters(me.id)).map((s) => [s.name, s.isCurrent]));
    const applied = async (m: AssistantMessage) => (await decide(apply, m.proposal!.id)).json.message as AssistantMessage;
    const linkGroup = async () => {
      const s1 = (await listSemesters(me.id)).find((s) => s.name === "S1")!;
      await db.insert(waGroup).values({ studentId: me.id, waJid: "1@g.us", subject: "Batch", linkedSemesterId: s1.id, linkedAt: NOW });
    };
    const groupIn = async () => {
      const [g] = await db.select().from(waGroup);
      return (await listSemesters(me.id)).find((s) => s.id === g!.linkedSemesterId)?.name;
    };

    it("is added after Apply; Undo removes it only while nothing is in it", async () => {
      const m = await say(["add_semester", next]);
      expect(m.actions).toEqual([]);
      expect(m.proposal!.changes).toEqual(["Add the Semester S2, Sun 10 Jan 2027 to Fri 28 May 2027"]);
      expect(await all()).toEqual({ S1: true });
      const done = await applied(m);
      expect(await all()).toEqual({ S1: true, S2: false });
      const s2 = (await listSemesters(me.id)).find((s) => s.name === "S2")!;
      const c = await createCourse(me.id, CourseCreate.parse({ semesterId: s2.id, code: "CS3010", name: "Networks", colour: "blue" }));
      expect((await doUndo(done.actions[0]!.id)).status).toBe(409);
      await db.delete(course).where(eq(course.id, c.id));
      expect((await doUndo(done.actions[0]!.id)).status).toBe(200);
      expect(await all()).toEqual({ S1: true });
    });

    it("added and made current at once: the Class Group goes with it, and back with Undo", async () => {
      await linkGroup();
      const m = await say(["add_semester", { ...next, makeCurrent: true }]);
      expect(m.proposal!.changes).toEqual(["Add the Semester S2, Sun 10 Jan 2027 to Fri 28 May 2027, and make it the current one instead of S1"]);
      const done = await applied(m);
      expect([await all(), await groupIn()]).toEqual([{ S1: false, S2: true }, "S2"]);
      expect((await doUndo(done.actions[0]!.id)).status).toBe(200);
      expect([await all(), await groupIn()]).toEqual([{ S1: true }, "S1"]);
    });

    it("another one is set as current after Apply, with Undo", async () => {
      await linkGroup();
      await createSemester(me.id, next);
      const m = await say(["set_current_semester", { semester: "s2" }]);
      expect(m.proposal!.changes).toEqual(["Make S2 the current Semester instead of S1, though it only starts on Sun 10 Jan 2027"]);
      const done = await applied(m);
      expect([await all(), await groupIn()]).toEqual([{ S1: false, S2: true }, "S2"]);
      expect((await doUndo(done.actions[0]!.id)).status).toBe(200);
      expect([await all(), await groupIn()]).toEqual([{ S1: true, S2: false }, "S1"]);
    });

    it("works with no current Semester", async () => {
      await db.delete(semester);
      const m = await say(["add_semester", next]);
      expect(m.proposal!.changes).toEqual(["Add the Semester S2, Sun 10 Jan 2027 to Fri 28 May 2027, and make it the current one"]);
      const done = await applied(m);
      expect(await all()).toEqual({ S2: true });
      expect((await doUndo(done.actions[0]!.id)).status).toBe(200);
      expect(await all()).toEqual({});
    });

    it("refuses a name that is taken, dates the wrong way round, and one that isn't there", async () => {
      for (const [call, args, why] of [["add_semester", { ...next, name: "s1" }, /already a Semester/], ["add_semester", { ...next, endDate: "2026-12-31" }, /end date/], ["set_current_semester", { semester: "S9" }, /There is: S1/], ["set_current_semester", { semester: "S1" }, /already the current/]] as const) {
        expect((await say([call, args])).proposal).toBeNull();
        expect(JSON.stringify(toldAi())).toMatch(why);
      }
      expect(await all()).toEqual({ S1: true });
    });
  });

  it("a class put on a Holiday or into a Break Week says so and waits for Apply (#245)", async () => {
    await say(["day_off", { action: "add", kind: "holiday", date: "2026-09-16", name: "Poya" }], ["day_off", { action: "add", kind: "break_week", date: "2026-10-07" }]);
    const moved = await say(["change_class", { course: "CS2010", date: "2026-09-14", action: "move", newDate: "2026-09-16" }]);
    expect(moved.actions).toEqual([]);
    expect(moved.proposal!.changes).toEqual(["CS2010 Lecture on Mon 14 Sept moved to Wed 16 Sept 08:00–10:00, Hall 1, a Holiday (Poya)"]);
    expect(await getOccurrences(me.id, "2026-09-16", "2026-09-16")).toEqual([]);
    expect((await decide(apply, moved.proposal!.id)).status).toBe(200);
    expect(await getOccurrences(me.id, "2026-09-16", "2026-09-16")).toHaveLength(1);
    // It is there already: another time that day isn't news.
    expect((await say(["change_class", { course: "CS2010", date: "2026-09-16", action: "move", newStart: "13:00", newEnd: "15:00" }])).actions).toHaveLength(1);
    const extra = await say(["add_class", { course: "CS2010", kind: "tutorial", date: "2026-10-08", start: "10:00", end: "11:00" }]);
    expect(extra.proposal!.changes).toEqual(["Extra CS2010 Tutorial on Thu 8 Oct 10:00–11:00, in a Break Week"]);
  });

  it("adds a Holiday and a Break Week; removing one asks", async () => {
    const m = await say(["day_off", { action: "add", kind: "holiday", date: "2026-09-14", name: "Poya" }], ["day_off", { action: "add", kind: "break_week", date: "2026-10-07" }]);
    expect(m.actions.map((a) => a.summary)).toEqual(["Added Holiday Mon 14 Sept, Poya", "Added Break Week Mon 5 Oct to Sun 11 Oct"]);
    expect(await getOccurrences(me.id, "2026-09-14", "2026-09-14")).toEqual([]);
    await undoIt(m);
    expect(await getOccurrences(me.id, "2026-09-14", "2026-09-14")).toHaveLength(1);
    expect((await say(["day_off", { action: "remove", kind: "break_week", date: "2026-10-09" }])).proposal!.changes).toEqual(["Remove Break Week Mon 5 Oct to Sun 11 Oct"]);
  });

  it("adds to a Note without touching what is there", async () => {
    await say(["add_note", { course: "CS2010", title: "Trees", text: "Red-black" }]);
    const [n] = await listNotes(me.id, dsa);
    const m = await say(["edit_note", { title: "trees", addText: "AVL\n\nB-tree", newTitle: "Balanced trees" }]);
    expect(await getNote(me.id, n!.id)).toMatchObject({ title: "Balanced trees", body: { content: [{ content: [{ text: "Red-black" }] }, { content: [{ text: "AVL" }] }, {}, { content: [{ text: "B-tree" }] }] } });
    await undoIt(m);
    const back = await getNote(me.id, n!.id);
    expect([back.title, noteText(back.body)]).toEqual(["Trees", "Red-black"]);
  });

  it("changes Settings, keeping the rest, with the screens' checks", async () => {
    const before = await getSettings(me.id);
    const m = await say(["change_settings", { notify: { quietStart: "22:00", quietEnd: "06:00" }, autoChangesPaused: true, dashboard: { hidden: ["recent"] }, defaults: { timeFormat: "12h" } }]);
    expect(m.actions[0]!.summary).toBe("Settings: Auto Changes paused, quiet hours from 22:00, quiet hours until 06:00, hidden on the dashboard: Recent changes, 12-hour times");
    expect(await getSettings(me.id)).toEqual({ ...before, autoChangesPaused: true, notify: { ...before.notify, quietStart: "22:00", quietEnd: "06:00" }, dashboard: { ...before.dashboard, hidden: ["recent"] }, defaults: { ...before.defaults, timeFormat: "12h" } });
    await updateSettings(me.id, { notify: { digestDays: 5 } }); // something else in Settings doesn't block Undo
    await undoIt(m);
    expect(await getSettings(me.id)).toEqual({ ...before, notify: { ...before.notify, digestDays: 5 } });
    expect((await say(["change_settings", { notify: { quietStart: "05:00", quietEnd: "09:00" } }])).actions).toEqual([]);
    expect(toldAi()[0].notDone).toMatch(/digest can't be sent during quiet hours/);
    expect((await say(["change_settings", { readClassFiles: true }])).actions).toEqual([]); // not from the chat
    expect((await getSettings(me.id)).readClassFiles).toBe(false);
  });

  it("waits for Apply when item text was read in the same message", async () => {
    let turn = 0;
    const call = (name: string, args: object) => ({ content: "", calls: [{ id: `t${turn}`, type: "function" as const, function: { name, arguments: JSON.stringify(args) } }] });
    const ai: AskAi = async () => [call("deadlines", {}), call("change_settings", { alertsOff: ["whatsapp"] }), { content: "Right.", calls: [] }][turn++]!;
    await new Response(await sendMessage(me.id, "what's due?", { ai, now: NOW })).text();
    const { json } = await api()(messages.GET, "GET", "/assistant/messages");
    expect(json[1]).toMatchObject({ actions: [], proposal: { status: "open", changes: ["Settings: alert emails off: whatsapp"] } });
    expect((await getSettings(me.id)).alertsOff).toEqual([]);
  });

  // A5, one for each: no tool does it, and the answer links to where it is done.
  it.each([
    ["password", "/settings#account"], ["sign_in_email", "/settings#email"], ["ai_key_or_model", "/settings#ai"], ["whatsapp_link", "/settings#whatsapp"],
    ["google_drive", "/settings#online-classes"], ["export", "/settings#data"], ["delete_account", "/settings#account"],
  ])("%s stays out of the chat", async (what, href) => {
    const m = await say(["where_to_do_it", { what }], ["change_settings", { [what]: "x" }]);
    expect(m).toMatchObject({ actions: [], proposal: null, links: [{ href }] });
    expect(toldAi()[0].notDoneHere).toBe(true);
    expect(toldAi()[1].notDone).toMatch(/Unrecognized key/);
  });
});

describe("the server decides what must wait for Apply (A6)", () => {
  it("deleting: nothing happens until Apply, which runs it once", async () => {
    await add("Essay");
    const m = await say(["delete_deadline", { kind: "assignment", title: "essay" }]);
    expect(m).toMatchObject({ actions: [], proposal: { status: "open", changes: ["Delete CS2010 Essay"] } });
    expect(toldAi()[0].note).toMatch(/NOT done/);
    expect(await titles()).toEqual(["Essay"]);
    expect((await decide(apply, m.proposal!.id, other)).status).toBe(404);
    const [one, two] = await Promise.all([decide(apply, m.proposal!.id), decide(apply, m.proposal!.id)]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    expect(await titles()).toEqual([]);
    const done = [one, two].find((r) => r.status === 200)!.json.message as AssistantMessage;
    expect(done).toMatchObject({ proposal: { status: "applied" }, actions: [{ summary: "Deleted CS2010 Essay", canUndo: true }] });
    await doUndo(done.actions[0]!.id);
    expect(await titles()).toEqual(["Essay"]);
  });

  it("more than 3 at once: all of them wait together", async () => {
    const calls = [1, 2, 3, 4].map((n): [string, object] => ["add_assignment", { course: "MA2030", title: `Sheet ${n}`, dueDate: "2026-09-20" }]);
    const m = await say(...calls);
    expect(m.actions).toEqual([]);
    expect(m.proposal!.changes).toHaveLength(4);
    expect((await say(...calls.slice(0, 3))).actions).toHaveLength(3);
  });

  it("the same change asked for twice is listed once", async () => {
    await add("Essay");
    expect((await say(["delete_deadline", { kind: "assignment", title: "essay" }], ["delete_deadline", { kind: "assignment", title: "Essay" }])).proposal!.changes).toEqual(["Delete CS2010 Essay"]);
  });

  it("marking a whole month waits; ending a weekly class waits", async () => {
    expect((await say(["mark_attendance", { date: "2026-08-03", to: "2026-09-09", status: "present" }])).proposal!.changes).toHaveLength(6);
    expect((await say(["end_weekly_class", { course: "CS2010" }])).proposal!.changes[0]).toMatch(/stops after/);
    expect(await listClassSessions(me.id, dsa)).toMatchObject([{ effectiveUntil: null }]);
  });

  it("Cancel, an item changed meanwhile, and 15 minutes: nothing is done", async () => {
    const essay = await add("Essay");
    const ask = async () => (await say(["delete_deadline", { kind: "assignment", title: "essay" }])).proposal!.id;
    const cancelled = await ask();
    expect((await decide(cancel, cancelled)).json.message.proposal.status).toBe("cancelled");
    expect((await decide(apply, cancelled)).status).toBe(409);

    const stale = await ask();
    await updateAssignment(me.id, essay.id, { expectedVersion: essay.version, dueDate: "2026-09-30" });
    expect((await decide(apply, stale)).json.error.message).toMatch(/changed meanwhile/);

    const old = await ask();
    await pool.query("update assistant_proposal set created_at = now() - interval '16 minutes' where id = $1", [old]);
    expect((await decide(apply, old)).json.error.message).toMatch(/15 minutes/);
    expect(await titles()).toEqual(["Essay"]);
  });

  it("typing yes applies nothing: the AI has no way to apply", async () => {
    await add("Essay");
    await say(["delete_deadline", { kind: "assignment", title: "essay" }]);
    await say(["apply", {}], ["apply_proposal", {}]);
    expect(toldAi()).toEqual([{ problem: 'There is no tool "apply".' }, { problem: 'There is no tool "apply_proposal".' }]);
    expect(await titles()).toEqual(["Essay"]);
    expect(heard.find((m) => m.role === "assistant" && m.content.includes("waiting for Apply"))).toBeTruthy(); // it knows
  });
});

describe("steps of an Assignment (#266)", () => {
  const steps = (id: string) => listSteps(me.id, id).then((all) => all.map((s) => [s.text, s.date, !!s.doneAt]));
  const THREE = [{ text: "Read the sheet", date: "2026-09-09" }, { text: "Write the method", date: "2026-09-10" }, { text: "Hand it in" }];

  it("several wait for Apply, are undone together, and not after one was ticked", async () => {
    const { id } = await add("Lab report 3");
    const m = await say(["add_steps", { title: "lab report", steps: THREE }]);
    expect(m.proposal!.changes).toEqual(["Add 3 steps to CS2010 Lab report 3:\n• Read the sheet (Wed 9 Sept)\n• Write the method (Thu 10 Sept)\n• Hand it in"]);
    expect(await steps(id)).toEqual([]);
    const applied = (await decide(apply, m.proposal!.id)).json.message;
    expect(await steps(id)).toEqual([["Read the sheet", "2026-09-09", false], ["Write the method", "2026-09-10", false], ["Hand it in", null, false]]);
    expect((await doUndo(applied.actions[0].id)).status).toBe(200);
    expect(await steps(id)).toEqual([]);

    const again = (await decide(apply, (await say(["add_steps", { title: "lab report", steps: THREE }])).proposal!.id)).json.message;
    await say(["tick_step", { step: "read" }]);
    expect((await doUndo(again.actions[0].id)).status).toBe(409);
    expect(await steps(id)).toHaveLength(3);
  });

  it("one the Student named is added at once; ticking has Undo; the chat sees them", async () => {
    const { id } = await add("Lab report 3");
    await say(["add_steps", { title: "lab report 3", steps: [{ text: "Email the lecturer" }] }]);
    const m = await say(["tick_step", { step: "email" }]);
    expect(m.actions).toMatchObject([{ summary: 'CS2010 Lab report 3, step "Email the lecturer": done', canUndo: true }]);
    expect(await steps(id)).toEqual([["Email the lecturer", null, true]]);
    await say(["deadlines", {}]);
    expect(toldAi()[0].assignments.rows[0].steps).toEqual([{ step: "Email the lecturer", by: null, done: true }]);
    await doUndo(m.actions[0]!.id);
    expect(await steps(id)).toEqual([["Email the lecturer", null, false]]);
  });

  it("asks which step, when several Assignments have one like it", async () => {
    for (const title of ["Essay", "Poster"]) await addSteps(me.id, (await add(title)).id, [{ text: "Make a plan", date: null }]);
    expect((await say(["tick_step", { step: "plan" }])).choices).toEqual(["CS2010 Essay: Make a plan", "CS2010 Poster: Make a plan"]);
    expect((await say(["tick_step", { step: "plan", title: "poster" }])).actions).toHaveLength(1);
  });

  it.each([
    [{ steps: [{ text: "Late", date: "2026-09-12" }] }, /from 2026-09-09 to 2026-09-11/],
    [{ steps: [{ text: "Yesterday", date: "2026-09-08" }] }, /from 2026-09-09/],
    [{ steps: [{ text: "Plan" }, { text: "plan" }] }, /the step "plan" twice/],
    [{ title: "poster", steps: [{ text: "Plan" }] }, /no Assignment called/],
    [{ title: "old essay", steps: [{ text: "Plan", date: "2026-09-09" }] }, /was due .* can't have dates/],
    [{ title: "handed in", steps: [{ text: "Plan" }] }, /already submitted/],
  ])("%j is refused, in words for the AI", async (args, why) => {
    await add("Lab report 3");
    await add("Old essay", "2026-09-01");
    await setAssignmentStatus(me.id, (await add("Handed in")).id, "submitted");
    const m = await say(["add_steps", { title: "lab report 3", ...args }]);
    expect([m.actions, m.proposal]).toEqual([[], null]);
    expect(toldAi()[0].notDone).toMatch(why);
  });

  describe("the Suggest button", () => {
    const suggest = async (id: string, ...calls: [string, object][]) => {
      let turn = 0;
      const ai: AskAi = async (m) => ((heard = m), turn++ ? { content: "Right.", calls: [] } : { content: "", calls: calls.map(([name, args], i) => ({ id: `c${i}`, type: "function" as const, function: { name, arguments: JSON.stringify(args) } })) });
      return suggestSteps(me.id, id, { ai, now: NOW });
    };
    it("gives the steps and saves nothing: no steps, no chat, no other change", async () => {
      const { id } = await add("Lab report 3");
      const got = await suggest(id, ["add_steps", { title: "Lab report 3", course: "CS2010", steps: THREE }], ["add_assignment", { course: "CS2010", title: "Sneaky", dueDate: "2026-09-18" }]);
      expect(got).toEqual([{ text: "Read the sheet", date: "2026-09-09" }, { text: "Write the method", date: "2026-09-10" }, { text: "Hand it in", date: null }]);
      expect([await steps(id), await titles()]).toEqual([[], ["Lab report 3"]]);
      expect((await api()(messages.GET, "GET", "/assistant/messages")).json).toEqual([]);
    });
    it("also works in a Semester that isn't the current one, not in an archived one", async () => {
      const next = await createSemester(me.id, { name: "S2", startDate: "2027-01-11", endDate: "2027-05-14" });
      const c = await createCourse(me.id, CourseCreate.parse({ semesterId: next.id, code: "CS3010", name: "Networks", colour: "blue" }));
      const { id } = await add("Lab report 3", "2027-02-01", c.id);
      expect(await suggest(id, ["add_steps", { title: "Lab report 3", course: "CS3010", steps: [{ text: "Plan" }, { text: "Write" }] }])).toHaveLength(2);
      await archiveSemester(me.id, next.id);
      await expect(suggest(id)).rejects.toThrow(/archived/);
    });
    it("says so when the AI has none, or gives them for another Assignment; and refuses a submitted one", async () => {
      const [{ id }, other] = [await add("Lab report 3"), await add("Essay")];
      await expect(suggest(id)).rejects.toThrow(/no steps to suggest/);
      await expect(suggest(id, ["add_steps", { title: "Essay", steps: THREE }])).rejects.toThrow(/no steps to suggest/);
      await setAssignmentStatus(me.id, other.id, "submitted");
      await expect(suggest(other.id)).rejects.toThrow(/already submitted/);
      await expect(suggestSteps((await seedStudent("c@example.com")).id, id, { now: NOW })).rejects.toThrow(/not found/i);
    });
  });
});

describe("when it isn't clear", () => {
  it("two possible items: buttons, and nothing changes", async () => {
    await createExam(me.id, ExamCreate.parse({ courseId: dsa, title: "Mid exam", date: "2026-10-14" }));
    await createExam(me.id, ExamCreate.parse({ courseId: maths, title: "Mid exam", date: "2026-10-15" }));
    const m = await say(["edit_exam", { title: "mid exam", set: { date: "2026-10-20" } }]);
    expect(m).toMatchObject({ actions: [], proposal: null, choices: ["CS2010 Mid exam", "MA2030 Mid exam"] });
    expect((await listExams(me.id, {})).map((e) => e.date)).toEqual(["2026-10-14", "2026-10-15"]);
    expect((await type("CS2010 Mid exam", "Done.", ["edit_exam", { title: "CS2010 Mid exam", set: { start: "09:00" } }])).actions).toHaveLength(1); // a button's words work
  });

  describe("a Course the AI filled in by itself", () => {
    const move = (course?: string, title = "Mid exam"): [string, object] => ["edit_exam", { title, course, set: { date: "2026-10-20" } }];
    beforeEach(async () => {
      for (const courseId of [dsa, maths]) await createExam(me.id, ExamCreate.parse({ courseId, title: "Mid exam", date: "2026-10-14" }));
    });

    it.each([[move("CS2010")], [move(undefined, "CS2010 Mid exam")], [["delete_deadline", { kind: "exam", title: "mid", course: "CS2010" }] as [string, object]]])("is a guess: %j changes nothing and asks", async (call) => {
      const m = await type("move the mid exam to 20 october", "Which one?", call);
      expect(m).toMatchObject({ actions: [], proposal: null, choices: ["CS2010 Mid exam", "MA2030 Mid exam"] });
      expect((await listExams(me.id, {})).map((e) => e.date)).toEqual(["2026-10-14", "2026-10-14"]);
    });

    it.each(["move the cs 2010 mid", "move the DS mid", "move my data structures mid", "the structures mid moved"])('is fine when they named it: "%s"', async (words) => {
      expect((await type(words, "Done.", move("CS2010"))).actions).toHaveLength(1);
    });

    it("must be the one they named", async () => {
      expect((await type("move the algebra mid", "Which one?", move("CS2010"))).actions).toEqual([]);
    });

    it("may come from the conversation: what was just talked about, or the answer to which one", async () => {
      await type("when is my next exam?", "CS2010 Mid exam, 14 October.");
      expect((await type("move it to the 20th", "Done.", move("CS2010"))).actions).toHaveLength(1);
      await type("move the mid", "Which one: CS2010 or MA2030?");
      expect((await type("the second one", "Done.", move("MA2030"))).actions).toHaveLength(1);
      await type("what exams do I have?", "CS2010 Mid exam and MA2030 Mid exam.");
      expect((await type("move the mid to the 21st", "Which one?", ["edit_exam", { title: "Mid exam", course: "CS2010", set: { date: "2026-10-21" } }])).actions).toEqual([]);
    });
  });

  it("the same Note title in two Courses: the same question", async () => {
    for (const course of ["CS2010", "MA2030"]) await say(["add_note", { course, title: "Exam tips", text: "x" }]);
    const m = await type("add a line to my exam tips", "Which one?", ["edit_note", { title: "Exam tips", course: "CS2010", addText: "y" }]);
    expect(m).toMatchObject({ actions: [], choices: ["CS2010 Exam tips", "MA2030 Exam tips"] });
  });

  it.each([
    ["add_assignment", { course: "Physics", title: "X", dueDate: "2026-09-18" }, /No Course called/],
    ["add_assignment", { course: "CS2010", title: "lab-report 3", dueDate: "2026-09-18" }, /already has "Lab report 3"/],
    ["add_assignment", { course: "CS2010", title: "X", dueDate: "2026-02-30" }, /Not a real date/],
    ["edit_assignment", { title: "poster", status: "submitted" }, /no Assignment called/],
    ["change_class", { course: "CS2010", date: "2026-09-15", action: "cancel" }, /has no class/],
    ["change_class", { course: "CS2010", date: "2026-09-14", action: "move", newStart: "11:00" }, /new end time/],
    ["change_weekly_class", { course: "CS2010", to: { start: "12:00", end: "11:00" } }, /after the start/],
    ["add_class", { course: "CS2010", kind: "lecture", date: "2027-02-01", start: "08:00", end: "09:00" }, /inside the Semester/],
  ])("%s %j is refused, in words for the AI", async (name, args, why) => {
    await add("Lab report 3");
    const m = await say([name, args]);
    expect([m.actions, m.proposal]).toEqual([[], null]);
    expect(toldAi()[0].notDone).toMatch(why);
  });
});

it("lists what was done when the AI fails halfway, after trying again", async () => {
  RETRY_AFTER_MS.fill(10); // the real waits are seconds
  let turn = 0;
  const ai: AskAi = async () => {
    if (turn++) throw new Error("NIM 503");
    return { content: "", calls: [{ id: "c", type: "function", function: { name: "add_assignment", arguments: JSON.stringify({ course: "CS2010", title: "Essay", dueDate: "2026-09-18" }) } }] };
  };
  await new Response(await sendMessage(me.id, "add it and more", { ai, now: NOW })).text();
  const { json } = await api()(messages.GET, "GET", "/assistant/messages");
  expect(json[1]).toMatchObject({ text: expect.stringMatching(/stopped before it finished/), actions: [{ summary: expect.stringContaining("Essay"), canUndo: true }] });
});

it("Undo stops once the Student changed the item since; another Student can't undo it", async () => {
  const m = await say(["add_assignment", { course: "CS2010", title: "Essay", dueDate: "2026-09-18" }]);
  expect((await doUndo(m.actions[0]!.id, other)).status).toBe(404);
  const [a] = await listAssignments(me.id, {});
  await updateAssignment(me.id, a!.id, { expectedVersion: a!.version, title: "Long essay" });
  expect((await doUndo(m.actions[0]!.id)).json.error).toMatchObject({ code: "UNDO_BLOCKED", message: "You edited this after the change" });
});

it("is in the Activity Log, not under Needs attention; clearing the chat keeps the change", async () => {
  await say(["add_assignment", { course: "CS2010", title: "Essay", dueDate: "2026-09-18" }]);
  for (const filter of ["all", "changes"] as const) expect((await listActivity(me.id, undefined, filter)).items).toMatchObject([{ type: "chat_change", summary: "Added CS2010 Essay, due Fri 18 Sept", canUndo: true }]);
  expect((await listActivity(me.id, undefined, "attention")).items).toEqual([]);
  expect((await listActivity(other.id)).items).toEqual([]);
  await api()(messages.DELETE, "DELETE", "/assistant/messages");
  expect((await listActivity(me.id)).items).toEqual([]);
  expect(await titles()).toEqual(["Essay"]);
});
