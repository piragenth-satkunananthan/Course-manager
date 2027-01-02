// Seam: the weekly review's job with an injected clock, a fake email server and a fake AI (#269, #270).
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as archive from "@/app/api/v1/semesters/[id]/archive/route";
import * as settings from "@/app/api/v1/settings/route";
import type { AskAi } from "@/server/assistant/nim-chat";
import { createAssignment, createExam, setAssignmentStatus } from "@/server/data/assessments";
import { putAttendance } from "@/server/data/attendance";
import { createCourse } from "@/server/data/courses";
import { createNote } from "@/server/data/notes";
import { createOffDay } from "@/server/data/off-days";
import { createSemester } from "@/server/data/semesters";
import { createClassSession, createSessionChange } from "@/server/data/timetable";
import { latestReview, loadWeek } from "@/server/data/weekly-review";
import { pool } from "@/server/db/client";
import { AssignmentCreate } from "@/shared/schemas/assignment";
import { CourseCreate } from "@/shared/schemas/course";
import { ExamCreate } from "@/shared/schemas/exam";
import { ClassSessionCreate, SessionChangeCreate } from "@/shared/schemas/timetable";
import { runWeeklyReview } from "../../src/worker/scheduler/weekly-review";
import { client, resetData, seedStudent } from "./api";

let sent: { to: string[]; subject: string; text: string }[] = [], failNext = 0;
let server: Server;
let a: ReturnType<typeof client>, me: string, sem: string, cs: string, lecture: string;
const at = (time: string, date = "2027-01-17") => new Date(`${date}T${time}:00+05:30`); // a Sunday
const GOOD = "The Essay for CS2010 is due on Thu 21 Jan. Plan some time for it.";
let asked: string[] = [];
const says = (...replies: (string | Error)[]): AskAi => async (m) => {
  asked.push(m.map((x) => x.content).join("\n"));
  const r = replies.length > 1 ? replies.shift()! : replies[0]!;
  if (r instanceof Error) throw r;
  return { content: r, calls: [] };
};
const log = async () => (await pool.query("select status, digest_date::text as day from email_log where kind = 'weekly_review'")).rows;
const save = (weeklyReview: object, more: object = {}) => a(settings.PATCH, "PATCH", "/settings", { body: { weeklyReview, ...more } });
const assignment = (title: string, dueDate: string, courseId = cs) => createAssignment(me, AssignmentCreate.parse({ courseId, title, dueDate }));

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => {
      if (failNext-- > 0) return void res.writeHead(500, { "content-type": "application/json" }).end('{"message":"down"}');
      sent.push(JSON.parse(body));
      res.writeHead(200, { "content-type": "application/json" }).end('{"id":"m"}');
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { EMAIL_API_BASE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}`, RESEND_API_KEY: "re_test" });
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(async () => {
  [sent, asked, failNext] = [[], [], 0];
  await resetData();
  const s = await seedStudent("student@example.com");
  me = s.id;
  a = client(s.cookie);
  sem = (await createSemester(me, { name: "S", startDate: "2026-12-07", endDate: "2027-04-30" })).id;
  cs = (await createCourse(me, CourseCreate.parse({ semesterId: sem, code: "CS2010", name: "DS", colour: "blue" }))).id;
  lecture = (await createClassSession(me, cs, ClassSessionCreate.parse({ kind: "lecture", weekday: 2, startTime: "08:00", endTime: "10:00" }))).id;
});

describe("once a week", () => {
  it("is off at first; then one email, on the Dashboard too, and never a second", async () => {
    await assignment("Essay", "2027-01-21");
    await runWeeklyReview(at("18:00"), says(GOOD));
    expect(sent).toEqual([]);
    expect((await save({ on: true })).json.weeklyReview).toEqual({ on: true, day: 7, time: "18:00" });
    await runWeeklyReview(at("17:59"), says(GOOD));
    expect(sent).toEqual([]);
    await Promise.all([runWeeklyReview(at("18:00"), says(GOOD)), runWeeklyReview(at("18:00"), says(GOOD))]);
    await runWeeklyReview(at("18:01"), says(GOOD));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ["student@example.com"], subject: "Course-manager · Your week, Sun 17 Jan" });
    expect(sent[0]!.text).toContain(GOOD);
    expect(sent[0]!.text).toContain("Next 7 days\n- Assignment: CS2010 · Essay, Thu 21 Jan, 23:59".replace(", 23:59", ""));
    expect(await latestReview(me, at("20:00"))).toMatchObject({ day: "2027-01-17", sentences: GOOD });
    expect(await latestReview(me, at("20:00", "2027-01-26"))).toBeNull();
    await save({ on: false });
    expect(await latestReview(me, at("20:00"))).toBeNull();
  });

  it("goes out late after the worker was down, and again after a failed email, with the same words", async () => {
    await assignment("Essay", "2027-01-21");
    await save({ on: true });
    failNext = 1;
    await runWeeklyReview(at("23:30"), says(GOOD));
    expect([sent.length, await log()]).toEqual([0, [{ status: "failed", day: "2027-01-17" }]]);
    await pool.query("update email_log set attempted_at = now() - interval '1 hour'");
    await runWeeklyReview(at("01:00", "2027-01-18"), says("Something else. Entirely."));
    expect(sent[0]!.text).toContain(GOOD);
    expect(asked).toHaveLength(1);
  });

  it("is skipped with nothing to say, and without a current Semester", async () => {
    await save({ on: true });
    await runWeeklyReview(at("18:00"), says(GOOD));
    expect([sent, await log(), asked]).toEqual([[], [{ status: "skipped", day: "2027-01-17" }], []]);
    await pool.query("delete from email_log");
    await assignment("Essay", "2027-01-21");
    await pool.query("update semester set is_current = false");
    await runWeeklyReview(at("18:00"), says(GOOD));
    expect([sent, await log()]).toEqual([[], [{ status: "skipped", day: "2027-01-17" }]]);
  });

  it("can't be set inside quiet hours, from either side", async () => {
    expect((await save({ on: true, time: "18:15" })).status).toBe(400);
    expect((await save({ on: true, day: 8 })).status).toBe(400);
    await save({ on: true, time: "21:00" });
    expect((await a(settings.PATCH, "PATCH", "/settings", { body: { notify: { quietStart: "20:00", quietEnd: "05:00" } } })).json.error.fieldErrors).toHaveProperty("quietStart");
    await save({ on: false }, { notify: { quietStart: "20:00", quietEnd: "05:00" } });
    expect((await save({ on: true })).json.error.fieldErrors).toHaveProperty("time");
  });

  it("is erased when its Semester is archived", async () => {
    await assignment("Essay", "2027-01-21");
    await save({ on: true });
    await runWeeklyReview(at("18:00"), says(GOOD));
    await a(archive.POST, "POST", `/semesters/${sem}/archive`, { params: { id: sem } });
    expect((await pool.query("select count(*)::int as n from weekly_review")).rows[0].n).toBe(0);
  });
});

it("isn't stored or sent when its Semester is archived while the AI is writing", async () => {
  await assignment("Essay", "2027-01-21");
  await save({ on: true });
  await runWeeklyReview(at("18:00"), async () => {
    expect((await a(archive.POST, "POST", `/semesters/${sem}/archive`, { params: { id: sem } })).status).toBe(200);
    return { content: GOOD, calls: [] };
  });
  expect([sent, await log()]).toEqual([[], [{ status: "skipped", day: "2027-01-17" }]]);
  expect((await pool.query("select count(*)::int as n from weekly_review")).rows[0].n).toBe(0);
});

describe("the AI's part", () => {
  beforeEach(async () => {
    await assignment("Essay", "2027-01-21");
    await save({ on: true });
  });
  it("is dropped after two tries that say something else; the lists still go out", async () => {
    await runWeeklyReview(at("18:00"), says("The Essay is due on Mon 25 Jan. Hurry up."));
    expect(asked).toHaveLength(2);
    expect(sent[0]!.text).not.toMatch(/25 Jan|Written by AI/);
    expect(sent[0]!.text).toContain("CS2010 · Essay");
  });
  it("is used when the second try is right", async () => {
    await runWeeklyReview(at("18:00"), says("The Essay is due on Mon 25 Jan. Hurry up.", GOOD));
    expect(sent[0]!.text).toContain(GOOD);
  });
  it("is waited for 10 minutes when the AI is busy, then left out", async () => {
    await runWeeklyReview(at("18:05"), says(new Error("NIM 429")));
    expect([sent, await log()]).toEqual([[], []]);
    await runWeeklyReview(at("18:10"), says(new Error("NIM 429")));
    expect(sent[0]!.text).toContain("CS2010 · Essay");
    expect(await latestReview(me, at("20:00"))).toMatchObject({ sentences: null });
  });
  it("never gets a message's text, a sender, a Note or a description (W6)", async () => {
    await createNote(me, cs, { title: "SECRET-NOTE" });
    await createAssignment(me, AssignmentCreate.parse({ courseId: cs, title: "Poster", dueDate: "2027-01-22", description: "SECRET-DETAILS", submitWhere: "SECRET-PLACE" }));
    await runWeeklyReview(at("18:00"), says(GOOD));
    expect(asked[0]).toContain("Poster");
    expect(asked[0]).not.toMatch(/SECRET|student@example/);
  });
});

it("counts as the Timetable, Deadlines and Attendance pages do, over midnight in Sri Lanka", async () => {
  await createExam(me, ExamCreate.parse({ courseId: cs, title: "Quiz", date: "2027-01-24", startTime: "09:00" }));
  await createExam(me, ExamCreate.parse({ courseId: cs, title: "Later", date: "2027-01-25" }));
  await createExam(me, ExamCreate.parse({ courseId: cs, title: "No date" }));
  await assignment("Tonight", "2027-01-17");
  await assignment("Late one", "2027-01-16");
  const done = await assignment("Done", "2027-01-20");
  await setAssignmentStatus(me, done.id, "submitted");
  await pool.query("update assignment set submitted_at = '2027-01-15T19:00:00Z' where id = $1", [done.id]); // 00:30 on the 16th here
  await putAttendance(me, { classSessionId: lecture, date: "2027-01-12", status: "absent" }, at("18:00"));
  await createSessionChange(me, SessionChangeCreate.parse({ kind: "reschedule", classSessionId: lecture, date: "2027-01-19", newDate: "2027-01-20", newStart: "15:00", newEnd: "17:00" }));
  await createOffDay(me, sem, { kind: "holiday", date: "2027-01-22", name: "Poya day" });
  const { week } = (await loadWeek(me, at("18:00")))!;
  expect(week).toMatchObject({
    submitted: [{ course: "CS2010", title: "Done", date: "2027-01-16" }],
    late: [{ title: "Late one", date: "2027-01-16" }],
    missed: [{ course: "CS2010", kind: "Lecture", date: "2027-01-12" }],
    unmarked: 0,
    due: [{ title: "Tonight", date: "2027-01-17" }, { title: "Quiz", type: "Exam", date: "2027-01-24", time: "09:00" }],
    classes: [{ course: "CS2010", change: "moved", date: "2027-01-20", from: "2027-01-19", time: "15:00" }],
    daysOff: [{ kind: "Holiday", name: "Poya day", date: "2027-01-22" }],
  });
  expect((await loadWeek(me, at("00:01", "2027-01-18")))!.week.late.map((x) => x.title)).toEqual(["Late one", "Tonight"]);
});
