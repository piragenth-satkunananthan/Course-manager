// The made-up data behind tests/api-examples/ (#191): one row for every kind of thing GET /api/v1/dashboard can send, with
// fixed ids and times, so the real route's reply is always the same. Everything here is invented: the repository is public.
// Released apps' recordings (tests/app-requests/) use these ids and values: only add.
import { encrypt, loadKey } from "@/server/crypto";
import { auth } from "@/server/auth";
import { db, pool } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { PASSWORD } from "./api";

/** "Now" in every example: Thursday 19 November 2026, 10:30 in Colombo. */
export const NOW = new Date("2026-11-19T10:30:00+05:30");
export const EMAIL = "student@example.com";
const TODAY = "2026-11-19";
const STUDENT = "example-student";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const before = (minutes: number) => new Date(+NOW - minutes * 60_000);
const HOUR = 60;
const DAY = 24 * HOUR;
const secret = (text: string) => encrypt(text, loadKey());

export const REPORT = id(303); // the Assignment that is ticked Submitted
export const DELETED = id(399); // no such Assignment

/** An account that can sign in, with nothing in it: what a new Student has. */
export async function seedAccount(settings: Partial<typeof t.user.$inferInsert> = {}) {
  const at = new Date("2026-09-01T09:00:00+05:30");
  await db.insert(t.user).values({ id: STUDENT, name: "Example Student", email: EMAIL, emailVerified: true, createdAt: at, updatedAt: at, setupStep: null, ...settings });
  await db.insert(t.account).values({ id: "example-account", accountId: STUDENT, providerId: "credential", userId: STUDENT, password: await (await auth.$context).password.hash(PASSWORD) });
}

/** Everything working: no banner. */
export const seedHealthy = () => db.insert(t.healthSignal).values([{ component: "scheduler", lastOkAt: NOW }, { component: "wa_socket", lastOkAt: NOW }]);

/** A Break Week (with no name) and three of the dashboard's sections hidden. */
export async function seedBreakWeek() {
  await seedAccount({ dashboardLayout: { order: [], hidden: ["tbaExams", "checkThese", "recent"] } });
  await db.insert(t.semester).values({ id: id(1), studentId: STUDENT, name: "Semester 1", startDate: "2026-09-07", endDate: "2027-01-29", isCurrent: true });
  await db.insert(t.course).values({ id: id(101), studentId: STUDENT, semesterId: id(1), code: "EX2010", name: "Example Course 1", colour: "blue" });
  await db.insert(t.classSession).values({ id: id(201), studentId: STUDENT, courseId: id(101), kind: "lecture", weekday: 4, startTime: "08:00", endTime: "10:00", effectiveFrom: TODAY });
  await db.insert(t.semesterOffDay).values({ id: id(11), studentId: STUDENT, semesterId: id(1), kind: "break_week", date: "2026-11-16" });
}

export async function seedDashboard() {
  const s = { studentId: STUDENT };
  await seedAccount({ dueSoonDays: 10, dashboardLayout: { order: ["today", "overdue", "dueSoon", "checkThese", "tbaExams", "recent"], hidden: [] } });
  // The second Semester has a Holiday today, so an off-day and classes are both there.
  await db.insert(t.semester).values([
    { ...s, id: id(1), name: "Semester 1", startDate: "2026-09-07", endDate: "2027-01-29", isCurrent: true, version: 2 },
    { ...s, id: id(2), name: "Short course", startDate: "2026-11-02", endDate: "2026-12-18" },
  ]);
  await db.insert(t.semesterOffDay).values({ ...s, id: id(11), semesterId: id(2), kind: "holiday", date: TODAY, name: "Example Holiday" });
  const course = (n: number, colour: typeof t.course.$inferInsert.colour, more = {}) => ({ ...s, id: id(100 + n), semesterId: id(1), code: `EX20${n}0`, name: `Example Course ${n}`, colour, ...more });
  await db.insert(t.course).values([
    course(1, "blue"), course(2, "violet"), course(3, "pink"), course(4, "orange"), course(5, "cyan"), course(6, "olive"), course(7, "slate", { semesterId: id(2) }),
  ]);
  await db.insert(t.sessionGroup).values({ ...s, id: id(21), courseId: id(102), name: "Group B" });

  // WhatsApp: two messages behind the changes and the links. The second has no name and no text any more.
  await db.insert(t.waGroup).values([
    { ...s, id: id(31), waJid: "1@g.us", subject: "Example course group", linkedCourseId: id(102) },
    { ...s, id: id(32), waJid: "2@g.us", subject: "Example class group", linkedSemesterId: id(1) },
  ]);
  const message = { ...s, kind: "text" as const, status: "done" as const };
  await db.insert(t.inboxMessage).values([
    { ...message, id: id(41), waGroupId: id(31), waMessageId: "M1", senderName: "Example Sender", sentAt: before(3 * HOUR), textEnc: secret("Hi all, the report is now due today at 16:30.\nThe tutorial is online every week.") },
    { ...message, id: id(42), waGroupId: id(32), waMessageId: "M2", senderName: null, sentAt: before(5 * DAY), textEnc: null },
  ]);

  // Today's classes, one of each status; EX2030's Mondays are what its attendance is worked out from.
  const weekly = { ...s, weekday: 4, effectiveFrom: TODAY };
  await db.insert(t.classSession).values([
    { ...weekly, id: id(201), courseId: id(106), kind: "lab", startTime: "07:00", endTime: "08:00", location: "Lab 1" },
    { ...weekly, id: id(202), courseId: id(101), kind: "lecture", startTime: "08:00", endTime: "09:00", location: "Hall 2" },
    { ...weekly, id: id(203), courseId: id(102), kind: "tutorial", startTime: "10:00", endTime: "11:00", sessionGroupId: id(21), version: 3, onlineLinkEnc: secret("https://zoom.example/j/100"), onlineLinkMessageId: id(41), onlineLinkSetAt: before(3 * HOUR) },
    { ...weekly, id: id(204), courseId: id(104), kind: "lab", startTime: "13:00", endTime: "15:00", location: "Lab 2" },
    { ...weekly, id: id(205), courseId: id(105), kind: "lecture", weekday: 3, effectiveFrom: "2026-11-18", startTime: "09:00", endTime: "11:00", location: "Hall 1" },
    { ...weekly, id: id(206), courseId: id(103), kind: "lecture", weekday: 1, effectiveFrom: null, startTime: "08:00", endTime: "10:00" },
  ]);
  await db.insert(t.sessionChange).values([
    { ...s, id: id(221), courseId: id(104), classSessionId: id(204), kind: "cancel", originalDate: TODAY, source: "ai" },
    { ...s, id: id(222), courseId: id(105), classSessionId: id(205), kind: "reschedule", originalDate: "2026-11-18", newDate: TODAY, newStartTime: "15:00", newEndTime: "17:00", newLocation: "Hall 3" },
    { ...s, id: id(223), courseId: id(107), kind: "extra", sessionKind: "tutorial", newDate: TODAY, newStartTime: "09:00", newEndTime: "10:00" },
  ]);
  const online = { ...s, date: TODAY, linkSetAt: before(DAY) };
  await db.insert(t.onlineClass).values([
    { ...online, id: id(231), courseId: id(106), classSessionId: id(201), startTime: "07:00", linkEnc: secret("https://zoom.example/j/200"), status: "skipped", failureReason: "not recorded: overlapped" },
    { ...online, id: id(232), courseId: id(101), classSessionId: id(202), startTime: "08:00", linkEnc: secret("https://zoom.example/j/300"), status: "done", driveLink: "https://drive.example/recording" },
    { ...online, id: id(233), courseId: id(107), startTime: "09:00", linkEnc: secret("https://zoom.example/j/400"), sourceMessageId: id(42) },
  ]);
  const mondays = (status: "present" | "absent", dates: string[]) => dates.map((occurrenceDate) => ({ ...s, classSessionId: id(206), occurrenceDate, status }));
  await db.insert(t.attendance).values([
    { ...s, classSessionId: id(201), occurrenceDate: TODAY, status: "absent" },
    { ...s, classSessionId: id(202), occurrenceDate: TODAY, status: "present" },
    { ...s, sessionChangeId: id(223), status: "excused" },
    ...mondays("present", ["2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28"]),
    ...mondays("absent", ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"]),
  ]);

  await db.insert(t.assignment).values([
    { ...s, id: id(301), courseId: id(101), title: "Lab sheet 3", dueDate: "2026-11-17", dueTime: "16:30", status: "in_progress", description: "Questions 1 to 4", submitWhere: "The course page" },
    { ...s, id: id(302), courseId: id(102), title: "Reading summary", dueDate: "2026-11-18" },
    { ...s, id: REPORT, courseId: id(102), title: "Group report", dueDate: TODAY, dueTime: "16:30", isGroupWork: true, source: "ai", version: 2 },
    { ...s, id: id(304), courseId: id(104), title: "Lab sheet 4", dueDate: "2026-11-20" },
    { ...s, id: id(305), courseId: id(106), title: "Essay", dueDate: "2026-11-25", source: "ai", version: 2, deletedAt: before(5 * DAY) },
  ]);
  await db.insert(t.exam).values([
    { ...s, id: id(311), courseId: id(101), title: "CA test 1", kindLabel: "CA test", date: "2026-11-23", startTime: "09:00", location: "Hall 2", topics: "Weeks 1 to 6", source: "ai" },
    { ...s, id: id(312), courseId: id(107), title: "Presentation", date: "2026-11-26" },
    { ...s, id: id(313), courseId: id(105), title: "Viva", kindLabel: "Viva" },
  ]);

  // Auto Changes: every kind of item and risk; one undone, one that can't be undone, one only in "Check these" (over 48 hours old).
  await db.insert(t.aiBatch).values([
    { ...s, id: id(401), waGroupId: id(31), status: "applied", startedAt: before(2 * HOUR), finishedAt: before(2 * HOUR) },
    { ...s, id: id(402), waGroupId: id(32), status: "applied", startedAt: before(5 * DAY), finishedAt: before(5 * DAY) },
  ]);
  const change = (n: number, c: Omit<typeof t.autoChange.$inferInsert, "studentId" | "batchId">) => ({ ...s, id: id(410 + n), batchId: id(401), createdAt: before(2 * HOUR + n), ...c });
  await db.insert(t.autoChange).values([
    change(1, { entityType: "assignment", entityId: REPORT, op: "update", afterVersion: 2, summary: "Group report: due Wed 18 Nov → Thu 19 Nov, 16:30", risk: "moved_later" }),
    change(2, { entityType: "session_change", entityId: id(221), op: "create", afterVersion: 1, summary: "EX2040 Lab on Thu 19 Nov cancelled", risk: "cancelled" }),
    change(3, { entityType: "class_session", entityId: id(203), op: "update", afterVersion: 2, summary: "EX2020 Tutorial: now Thursday 10:00–11:00", risk: "timetable" }),
    change(4, { entityType: "exam", entityId: id(311), op: "create", afterVersion: 1, summary: "CA test 1: on Mon 23 Nov, 09:00" }),
    change(5, { entityType: "online_link", entityId: id(203), op: "update", afterVersion: 1, summary: "EX2020 Tutorial: Zoom link for every class" }),
    change(6, { entityType: "semester", entityId: id(1), op: "update", afterVersion: 1, summary: "Semester 1: ends Fri 5 Feb", undoneAt: before(HOUR) }),
    { ...change(7, { entityType: "assignment", entityId: id(305), op: "delete", afterVersion: 2, summary: "Essay cancelled", risk: "cancelled" }), batchId: id(402), createdAt: before(5 * DAY) },
  ]);
  await db.insert(t.autoChangeSource).values([1, 2, 3, 4, 5, 6, 7].map((n) => ({ autoChangeId: id(410 + n), inboxMessageId: n === 7 ? id(42) : id(41) })));
  await db.insert(t.onlineLinkChange).values({ autoChangeId: id(415), classSessionId: id(203), messageId: id(41) });
  // The Student edited the tutorial after the AI did.
  await db.insert(t.entityVersion).values({ ...s, entityType: "class_session", entityId: id(203), version: 3, op: "update", actor: "student" });
}

/** The dashboard's, and what only the lists send: a submitted Assignment, a held Exam, and Deadlines of an archived Course and an archived Semester. */
export async function seedLists() {
  await seedDashboard();
  const s = { studentId: STUDENT };
  const archivedAt = new Date("2026-10-30T09:00:00+05:30");
  await db.insert(t.semester).values({ ...s, id: id(3), name: "Last Semester", startDate: "2026-02-02", endDate: "2026-06-26", archivedAt });
  await db.insert(t.course).values([
    { ...s, id: id(108), semesterId: id(1), code: "EX2080", name: "Example Course 8", colour: "blue", archivedAt },
    { ...s, id: id(109), semesterId: id(3), code: "EX1090", name: "Example Course 9", colour: "pink" },
  ]);
  await db.insert(t.assignment).values([
    { ...s, id: id(321), courseId: id(101), title: "Lab sheet 2", dueDate: "2026-11-10", dueTime: "16:30", status: "submitted", submittedAt: before(9 * DAY), submitWhere: "Office" },
    { ...s, id: id(322), courseId: id(108), title: "Of an archived Course", dueDate: "2026-11-25" },
    { ...s, id: id(323), courseId: id(109), title: "Of an archived Semester", dueDate: "2026-06-10" },
  ]);
  await db.insert(t.exam).values([
    { ...s, id: id(331), courseId: id(102), title: "CA test 0", date: "2026-11-05", startTime: "09:00" },
    { ...s, id: id(332), courseId: id(109), title: "Exam of an archived Semester" },
  ]);
}

/** The lists', and what only the timetable shows: tomorrow, a class moved over a month's edge, and a named Break Week. */
export async function seedTimetable() {
  await seedLists();
  const s = { studentId: STUDENT };
  await db.insert(t.classSession).values({ ...s, id: id(207), courseId: id(101), kind: "tutorial", weekday: 5, effectiveFrom: "2026-11-20", startTime: "11:00", endTime: "12:00", location: "Hall 4" });
  await db.insert(t.sessionChange).values({ ...s, id: id(224), courseId: id(103), classSessionId: id(206), kind: "reschedule", originalDate: "2026-11-30", newDate: "2026-12-08", newStartTime: "10:00", newEndTime: "12:00" });
  await db.insert(t.semesterOffDay).values({ ...s, id: id(12), semesterId: id(1), kind: "break_week", date: "2026-12-14", name: "Study week" });
}

/** The states that raise each banner. The server sends at most two at once, the most severe first. */
export const BANNERS = {
  whatsappAndWorker: async () => {
    await pool.query("delete from health_signal");
    await db.insert(t.waSession).values({ studentId: STUDENT, status: "logged_out", disconnectedAt: before(45) });
    await db.insert(t.healthSignal).values({ component: "scheduler", lastOkAt: before(10) });
  },
  ai: async () => {
    await pool.query("delete from wa_session");
    await db.update(t.healthSignal).set({ lastOkAt: NOW });
    await db.insert(t.inboxMessage).values({ id: id(43), studentId: STUDENT, waGroupId: id(31), waMessageId: "M3", kind: "text", sentAt: before(40), receivedAt: before(40) });
  },
  paused: async () => {
    await db.update(t.user).set({ autoChangesPaused: true });
  },
};
