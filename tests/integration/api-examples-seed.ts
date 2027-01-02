// The made-up data behind tests/api-examples/ (#191): one row for every kind of thing GET /api/v1/dashboard can send, with
// fixed ids and times, so the real route's reply is always the same. Everything here is invented: the repository is public.
// Released apps' recordings (tests/app-requests/) use these ids and values: only add.
import { eq } from "drizzle-orm";
import { encrypt, loadKey } from "@/server/crypto";
import { auth } from "@/server/auth";
import { db, pool } from "@/server/db/client";
import * as t from "@/server/db/schema";
import { noteText } from "@/shared/schemas/note";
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
export const CA_TEST = id(311); // the Exam that is changed
export const MOVED = id(411); // the Auto Change that is undone
export const KEPT = id(413); // the Auto Change that can't be
export const MISSED = id(44); // the Possibly Missed message an Assignment is added from
export const NOTHING_MUCH = id(45); // the one that is dismissed
export const PRACTICAL = id(110); // the Course whose page is opened
export const NOTE = id(612); // the Note that is read: it has every block and style, and five Attachments
export const PDF = id(621); // the Attachment that is opened
export const CLASS_FILE = id(801); // the Class File that is opened
export const EXTRA = id(601); // the Unknown Course that is resolved
export const FILE_BATCH = id(403); // the Class File's changes, undone together
export const IN_CHAT = id(701); // the change made in the chat that is undone
export const TO_APPLY = id(721); // the proposal that is applied
export const TO_CANCEL = id(722); // the one that is cancelled
export const LECTURES = id(103); // the Course that has classes to mark
/** Only there so that a first page of the Activity Log is full: `activity.json` leaves them out. */
export const isFiller = (item: { id?: string }) => !!item.id && item.id > id(550) && item.id < id(600);

/** Every block and style a Note can hold (src/shared/schemas/note.ts), in the ways they can stand in one another. */
type Block = { type: string; attrs?: object; marks?: Block[]; text?: string; content?: Block[] };
const words = (text: string, ...marks: Block[]): Block => ({ type: "text", text, ...(marks.length ? { marks } : {}) });
const mark = (type: string): Block => ({ type });
const link = (href: string): Block => ({ type: "link", attrs: { href } });
const block = (type: string, ...content: Block[]): Block => ({ type, ...(content.length ? { content } : {}) });
const line = (...content: Block[]) => block("paragraph", ...content);
const heading = (level: number, text: string): Block => ({ ...block("heading", words(text)), attrs: { level } });
const EVERY_BLOCK = block(
  "doc",
  heading(2, "What a tree is"),
  line(words("A tree has "), words("nodes", mark("bold")), words(" and "), words("edges", mark("italic")), words(". It has "), words("many roots", mark("strike")), words(" "), words("one root", mark("underline")), words(", called "), words("root", mark("code")), words(".")),
  line(),
  line(words("Read "), words("the ", link("https://example.com/trees?part=1&all=yes")), words("chapter", link("https://example.com/trees?part=1&all=yes"), mark("bold")), words(" or write to "), words("the lecturer", link("mailto:lecturer@example.com")), words("."), block("hardBreak"), words("\u0bae\u0bb0\u0bae\u0bcd is Tamil for tree \u{1F333}")),
  heading(3, "Kinds"),
  block(
    "bulletList",
    block("listItem", line(words("Binary")), block("orderedList", block("listItem", line(words("Full"))), block("listItem", line(words("Complete")), block("bulletList", block("listItem", line(words("Filled from the left"))))))),
    block("listItem", line(words("B-tree")), block("blockquote", line(words("Used by most databases.")))),
    block("listItem", line()),
  ),
  block("blockquote", line(words("Remember:")), block("orderedList", block("listItem", line(words("Height"))), block("listItem", line(words("Depth"))))),
  { ...block("codeBlock", words("def depth(node):\n\n\treturn 0 if node is None else 1 + max(depth(node.left), depth(node.right))")), attrs: { language: "python" } },
  block("horizontalRule"),
  line(words("Exam: "), words("old rule", link("https://example.com/old"), mark("strike"))),
);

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

  // What only a Course's page and Attendance show (#208): a Practical Course with groups, nicknames, Notes, and classes of
  // every kind of repeat. Its meetings so far are Excused, so nothing more is there to mark; it is shown on no later day.
  await db.insert(t.course).values({ ...s, id: PRACTICAL, semesterId: id(1), code: "EX2011", name: "Example Course 1 Practical", lecturerName: "Dr Example", colour: "cyan", practicalOfCourseId: id(101) });
  await db.insert(t.sessionGroup).values([{ ...s, id: id(22), courseId: PRACTICAL, name: "Group A" }, { ...s, id: id(23), courseId: PRACTICAL, name: "Group C" }]);
  await db.update(t.course).set({ sessionGroupId: id(22) }).where(eq(t.course.id, PRACTICAL));
  await db.insert(t.courseNickname).values([{ ...s, id: id(24), courseId: PRACTICAL, nickname: "example lab" }, { ...s, id: id(25), courseId: PRACTICAL, nickname: "practical 1" }]);
  const weekly = { ...s, courseId: PRACTICAL, startTime: "13:00", endTime: "15:00" };
  await db.insert(t.classSession).values([
    { ...weekly, id: id(208), kind: "lab", weekday: 2, location: "Lab 3", sessionGroupId: id(22), repeatEveryWeeks: 2, startsWeek: 2, effectiveFrom: "2026-09-14", effectiveUntil: "2026-10-02" },
    { ...weekly, id: id(209), kind: "lab", weekday: 3, sessionGroupId: id(23) },
    { ...weekly, id: id(210), kind: "tutorial", weekday: 1, startTime: "14:00", effectiveUntil: "2026-09-11" },
  ]);
  await db.insert(t.attendance).values([[208, "2026-09-15"], [208, "2026-09-29"], [210, "2026-09-07"]].map(([n, occurrenceDate]) => ({ ...s, classSessionId: id(n as number), occurrenceDate: occurrenceDate as string, status: "excused" as const })));
  await db.insert(t.note).values([
    { ...s, id: id(611), courseId: PRACTICAL, kind: "from_whatsapp", title: "From WhatsApp", createdAt: before(10 * DAY), updatedAt: before(10 * DAY) },
    { ...s, id: NOTE, courseId: PRACTICAL, title: "Week 5: Trees", body: EVERY_BLOCK, bodyText: noteText(EVERY_BLOCK), createdAt: before(DAY), updatedAt: before(DAY) },
  ]);
  const file = { ...s, noteId: NOTE, status: "ready" as const, contentType: "application/pdf" };
  await db.update(t.user).set({ askLectureFiles: true });
  const office = "application/vnd.openxmlformats-officedocument";
  await db.insert(t.attachment).values([
    { ...file, id: PDF, fileName: "Trees, part 1.pdf", sizeBytes: 2_202_010, source: "whatsapp" as const, inboxMessageId: id(41), textStatus: "ready" as const, createdAt: before(5) },
    { ...file, id: id(622), fileName: "Lab answers.docx", contentType: `${office}.wordprocessingml.document`, sizeBytes: 18_000, textStatus: "partly" as const, createdAt: before(4) },
    { ...file, id: id(623), fileName: "Marks.xlsx", contentType: `${office}.spreadsheetml.sheet`, sizeBytes: 1024, textStatus: "no" as const, createdAt: before(3) },
    { ...file, id: id(624), fileName: "\u0bae\u0bb0\u0b99\u0bcd\u0b95\u0bb3\u0bcd \"Trees\".pptx", contentType: `${office}.presentationml.presentation`, sizeBytes: 20_971_520, createdAt: before(2) },
    { ...file, id: id(625), fileName: "Whiteboard.PNG", contentType: "image/png", sizeBytes: 1, createdAt: before(1) },
  ].map((f) => ({ ...f, blobName: `${STUDENT}/${f.id}` })));
}

/** The lists', and what only the timetable shows: tomorrow, a class moved over a month's edge, and a named Break Week. */
export async function seedTimetable() {
  await seedLists();
  const s = { studentId: STUDENT };
  await db.insert(t.classSession).values({ ...s, id: id(207), courseId: id(101), kind: "tutorial", weekday: 5, effectiveFrom: "2026-11-20", startTime: "11:00", endTime: "12:00", location: "Hall 4" });
  await db.insert(t.sessionChange).values({ ...s, id: id(224), courseId: id(103), classSessionId: id(206), kind: "reschedule", originalDate: "2026-11-30", newDate: "2026-12-08", newStartTime: "10:00", newEndTime: "12:00" });
  await db.insert(t.semesterOffDay).values({ ...s, id: id(12), semesterId: id(1), kind: "break_week", date: "2026-12-14", name: "Study week" });
}

/** The timetable's, and what only the Activity Log shows: every kind of entry, and a second page. The dashboard's examples don't have these. */
export async function seedActivity() {
  await seedTimetable();
  const s = { studentId: STUDENT };
  // What the AI changed the Group report from, so that its Undo works.
  await db.insert(t.entityVersion).values({ ...s, entityType: "assignment", entityId: REPORT, version: 2, op: "update", actor: "ai", autoChangeId: MOVED, before: { dueDate: "2026-11-18" }, beforeFieldSetAt: {} });
  // And for the change made in the chat, and an Exam from the Class File (#210).
  await db.insert(t.entityVersion).values([
    { ...s, entityType: "assignment", entityId: id(304), version: 1, op: "update", actor: "student", before: { dueDate: "2026-11-19" }, beforeFieldSetAt: {} },
    { ...s, entityType: "exam", entityId: id(312), version: 1, op: "create", actor: "ai", autoChangeId: id(421), before: null, after: { courseId: id(107), title: "Presentation", date: "2026-11-26" }, beforeFieldSetAt: {} },
  ]);

  const message = { ...s, kind: "text" as const, status: "done" as const };
  await db.insert(t.inboxMessage).values([
    { ...message, id: MISSED, waGroupId: id(31), waMessageId: "M4", senderName: "Example Sender", sentAt: before(20), textEnc: secret("Lab sheet 5 is up. Hand it in by the 27th."), possiblyMissed: true, possiblyMissedAt: before(10), decision: "possibly_missed", decisionReason: "The month isn't written" },
    { ...message, id: NOTHING_MUCH, waGroupId: id(32), waMessageId: "M5", senderName: null, sentAt: before(25), textEnc: null, possiblyMissed: true, possiblyMissedAt: before(11) },
    { ...message, id: id(46), waGroupId: id(32), waMessageId: "M6", kind: "other", senderName: "Example Sender", sentAt: before(35), textEnc: secret("Exam dates") },
    { ...message, id: id(47), waGroupId: id(32), waMessageId: "M7", senderName: "Example Sender", sentAt: before(45), textEnc: secret("EXTRA essay is due on 27 Nov") },
  ]);
  await db.insert(t.unknownCourseMention).values([
    { ...s, id: id(601), name: "EXTRA", nameKey: "extra", firstMessageId: id(47), pendingOps: [{ batchId: id(402), op: { op: "create_assignment", title: "Essay", dueDate: "2026-11-27" } }], createdAt: before(12) },
    { ...s, id: id(602), name: "EX3010", nameKey: "ex3010", status: "added", createdAt: before(13) },
    { ...s, id: id(603), name: "Course one", nameKey: "course one", status: "mapped", createdAt: before(14) },
    { ...s, id: id(604), name: "Sports", nameKey: "sports", status: "ignored", createdAt: before(15) },
  ]);

  // A Class File with two changes, still stored; and one with none, erased since.
  await db.insert(t.aiBatch).values({ ...s, id: id(403), waGroupId: id(32), status: "applied", startedAt: before(30), finishedAt: before(30) });
  await db.insert(t.waFile).values({ ...s, id: id(801), inboxMessageId: id(46), fileName: "Example dates.pdf", sizeBytes: 1000, sha256: "0".repeat(64), status: "saved", readStatus: "read", batchId: id(403) });
  const fromFile = { ...s, batchId: id(403), entityType: "exam" as const, op: "create" as const, afterVersion: 1, createdAt: before(30) };
  await db.insert(t.autoChange).values([
    { ...fromFile, id: id(421), entityId: id(312), summary: "Presentation: on Thu 26 Nov" },
    { ...fromFile, id: id(422), entityId: id(313), summary: "Viva: date TBA" },
  ]);
  await db.insert(t.autoChangeSource).values([421, 422].map((n) => ({ autoChangeId: id(n), inboxMessageId: id(46) })));

  // What the Student changed in the chat: it can be undone, it can't, it was, and a message read again.
  const chat = (n: number, summary: string, undo: typeof t.assistantAction.$inferInsert.undo, more = {}) => ({ ...s, id: id(700 + n), messageId: id(710), summary, undo, createdAt: before(35 + n), ...more });
  await db.insert(t.assistantAction).values([
    chat(1, "Lab sheet 4: due Thu 19 Nov → Fri 20 Nov", { kind: "version", entityType: "assignment", entityId: id(304), version: 1 }),
    chat(2, "Deleted the Course EX2090", { kind: "never" }),
    chat(3, "EX2010 Lecture on Thu 19 Nov: Present", { kind: "never" }, { undoneAt: before(5) }),
    chat(4, "Read the message of Thu 19 Nov 09:45 in Example class group again", { kind: "reread", messageId: id(47) }),
  ]);

  const recording = { onlineClassId: id(232), courseId: id(101), courseCode: "EX2010", kind: "lecture", date: TODAY, startTime: "08:00", driveLink: "https://drive.example/recording", durationSeconds: 3300 };
  const saved = (n: number) => ({ fileName: `Example slides ${n}.pdf`, courseId: id(101), courseCode: "EX2010", noteId: id(900) });
  const events: [typeof t.activityEvent.$inferInsert.kind, Record<string, unknown>][] = [
    ["file_read", { fileId: id(801), fileName: "Example dates.pdf", batchId: id(403), otherRows: 2, newCourses: 2, truncated: true }],
    ["file_read", { fileId: id(802), fileName: "Example rules.pdf", batchId: id(404), otherRows: 0, truncated: false }],
    ["message_reread", { messageId: id(47), what: "the message of Thu 19 Nov 09:45 in Example class group", failed: false, undone: 0, kept: 0, made: 0 }],
    ["ai_output_rejected", { batchId: id(402), messageIds: [] }],
    ["ai_overflow", { batchId: id(402), applied: 20, notApplied: 3 }],
    ["alert", { cause: "wa_logged_out" }],
    ["stuck_messages", { count: 2 }],
    ["file_too_large", { fileName: "Example video.mp4" }],
    ["change_kept", { autoChangeId: id(414), summary: "CA test 1: on Mon 23 Nov, 09:00", reason: "You edited this after the change", messageId: id(41) }],
    ["file_saved", saved(0)],
    ["file_failed", { fileName: "Example sheet.xlsx" }],
    ["storage_full", {}],
    ["file_unread", { fileName: "Example photo.jpg" }],
    ["recording_done", recording],
    ["recording_failed", { ...recording, kind: null, driveLink: null, durationSeconds: null, reason: "not recorded: overlapped", emailWaiting: true }],
  ];
  await db.insert(t.activityEvent).values([
    // The reading again came after it was asked for; the rest go back from there, minute by minute.
    ...events.map(([kind, payload], n) => ({ ...s, id: id(501 + n), kind, payload, createdAt: before(30 + n) })),
    // 50 a page: 6 of the dashboard's changes, 2 messages, 4 Unknown Courses, 4 in the chat, 15 events, and these.
    ...Array.from({ length: 19 }, (_, n) => ({ ...s, id: id(551 + n), kind: "file_saved" as const, payload: saved(n + 1), createdAt: before(3 * DAY + n) })),
  ]);
}

/** The states that raise each banner. The server sends at most two at once, the most severe first. */
/** The chat (#210): an answer with every kind of card, one with links to every kind of page, and proposals. After seedActivity. */
export async function seedChat() {
  const s = { studentId: STUDENT };
  const said = (n: number, role: "student" | "assistant", text: string, more: { links?: { label: string; href: string }[]; choices?: string[] } = {}) => ({
    ...s, id: id(n), role, textEnc: secret(text), linksEnc: secret(JSON.stringify(more.links ?? [])), choicesEnc: secret(JSON.stringify(more.choices ?? [])), createdAt: before(760 - n),
  });
  await db.insert(t.assistantMessage).values([
    said(709, "student", "Move Lab sheet 4 to Friday, delete EX2090 and mark today's lecture"),
    said(710, "assistant", "Done. I also read this morning's message again."),
    said(711, "student", "What's due this week?"),
    said(712, "assistant", "Two things are due:\n• Group report\n• CA test 1", {
      links: [
        { label: "Group report", href: `/assignments?status=todo&course=${id(102)}#assignment-${REPORT}` },
        { label: "CA test 1", href: `/exams?course=${id(101)}#exam-${CA_TEST}` },
        { label: "Timetable", href: "/timetable?date=2026-11-20" },
        { label: "Week 5: Trees", href: `/courses/${PRACTICAL}/notes/${NOTE}` },
        { label: "Settings", href: "/settings" },
      ],
    }),
    said(713, "student", "Delete the report"),
    said(714, "assistant", "Which one?", { choices: ["Group report", "Lab report 3"] }),
    said(715, "student", "Lab report 3"),
    said(716, "assistant", "This is what I would do."),
    said(717, "student", "And what the group said about the exam?"),
    said(718, "assistant", "A message in the group says it has moved."),
    said(719, "student", "Delete the lab sheet"),
    said(720, "assistant", "This is what I would do."),
  ]);
  const changes = (step: object, says: string) => secret(JSON.stringify([{ step, says }]));
  await db.insert(t.assistantProposal).values([
    { ...s, id: id(723), messageId: id(716), changesEnc: changes({ do: "delete", type: "assignment", id: REPORT, version: 1 }, "Deleted EX2010 Lab report 3"), status: "cancelled", createdAt: before(44) },
    { ...s, id: TO_CANCEL, messageId: id(718), changesEnc: changes({ do: "set_status", id: REPORT, from: "todo", to: "in_progress" }, "EX2010 Group report: in progress"), createdAt: before(4) },
    { ...s, id: TO_APPLY, messageId: id(720), changesEnc: changes({ do: "set_status", id: REPORT, from: "todo", to: "submitted" }, "EX2010 Group report: submitted"), createdAt: before(3) },
  ]);
}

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
