import { describe, expect, it } from "vitest";
import type { AiContext } from "@/server/ai/context";
import { validateOutput } from "@/server/ai/validate";

const ctx: AiContext = {
  now: "2026-11-20 10:00",
  timeZone: "Asia/Colombo",
  semester: { id: "sem", startDate: "2026-08-03", endDate: "2026-12-18" },
  linkedTo: { courseId: "c1" },
  courses: [{ id: "c1", code: "CS2010", name: "Data Structures", nicknames: ["ds"] }],
  occurrences: [
    { classSessionId: "s1", courseId: "c1", kind: "lecture", date: "2026-11-23", start: "08:00", end: "10:00", location: "Hall A", status: "normal", originalDate: null, sessionChangeId: null },
    { classSessionId: "s1", courseId: "c1", kind: "lecture", date: "2026-11-30", start: "08:00", end: "10:00", location: "Hall A", status: "cancelled", originalDate: null, sessionChangeId: "sc1" },
    { classSessionId: "s1", courseId: "c1", kind: "lecture", date: "2026-12-08", start: "13:00", end: "15:00", location: null, status: "rescheduled", originalDate: "2026-12-07", sessionChangeId: "sc3" },
    { classSessionId: null, courseId: "c1", kind: "lab", date: "2026-11-28", start: "09:00", end: "11:00", location: "Mac Lab", status: "extra", originalDate: null, sessionChangeId: "sc2" },
  ],
  assignments: [
    { id: "a1", courseId: "c1", title: "Lab 4 report", dueDate: "2026-11-27", dueTime: null, status: "todo" },
    { id: "a2", courseId: "c1", title: "Lab 3", dueDate: "2026-11-13", dueTime: null, status: "submitted" },
  ],
  exams: [{ id: "e1", courseId: "c1", title: "Mid-term", kindLabel: null, date: null, startTime: null }],
  suppressions: [{ courseId: "c1", entityType: "assignment", title: "Lab 9", dueDate: "2026-12-01" }],
  recentMessages: [],
  messages: [
    { id: "m1", sender: "A", sentAt: "2026-11-20T04:00:00Z", kind: "text", text: "…", editOf: null },
    { id: "m2", sender: "B", sentAt: "2026-11-20T04:01:00Z", kind: "text", text: "…", editOf: null },
  ],
};
const out = (operations: unknown[], extra: object = {}) =>
  JSON.stringify({ messages: [{ id: "m1", decision: "applied", reason: "r" }, { id: "m2", decision: "ignored", reason: "r" }], operations, unknownCourses: [], ...extra });
const create = (o: object = {}) => ({ op: "create_assignment", courseId: "c1", title: "Lab 5", dueDate: "2026-12-04", sourceMessageIds: ["m1"], ...o });
const reasons = (r: ReturnType<typeof validateOutput>) => (r.ok ? r.dropped.map((d) => d.reason) : []);

describe("validateOutput: schema", () => {
  it("rejects output that isn't ops.v2, including extra keys and fields the AI doesn't own", () => {
    expect(validateOutput("nope", ctx)).toMatchObject({ ok: false });
    expect(validateOutput(out([{ ...create(), status: "submitted" }]), ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/status/) });
  });

  it("accepts valid output, keeping decisions", () => {
    const r = validateOutput(out([create()]), ctx);
    expect(r).toMatchObject({ ok: true, valid: [create()], dropped: [], overflow: [] });
    expect(r.ok && r.decisions.get("m2")).toEqual({ decision: "ignored", reason: "r" });
  });

  it("accepts a decision without its reason", () => {
    const r = validateOutput(JSON.stringify({ messages: [{ id: "m1", decision: "applied" }], operations: [create()], unknownCourses: [] }), ctx);
    expect(r.ok && [r.valid.length, r.decisions.get("m1")]).toEqual([1, { decision: "applied", reason: "" }]);
  });

  it("treats blank text the AI sends as not given, so no empty location is stored", () => {
    const r = validateOutput(out([{ op: "create_exam", courseId: "c1", title: "CA", date: "2026-11-27", location: "", topics: " ", sourceMessageIds: ["m1"] }]), ctx);
    expect(r.ok && r.valid).toEqual([{ op: "create_exam", courseId: "c1", title: "CA", date: "2026-11-27", sourceMessageIds: ["m1"] }]);
  });
});

describe("validateOutput: every reference is real", () => {
  it("drops ids that weren't in the context and source messages outside the batch", () => {
    const r = validateOutput(
      out([
        create({ courseId: "c9" }),
        { op: "update_assignment", assignmentId: "a9", fields: { title: "x" }, sourceMessageIds: ["m1"] },
        { op: "cancel_exam", examId: "e9", sourceMessageIds: ["m1"] },
        create({ sourceMessageIds: ["m7"] }),
      ]),
      ctx,
    );
    expect(reasons(r)).toEqual(["unknown Course", "unknown Assignment", "unknown Exam", "source message not in this batch"]);
  });

  it("drops dates outside the Semester (Exams may run 60 days past its end)", () => {
    const r = validateOutput(
      out([
        create({ dueDate: "2027-01-10" }),
        { op: "create_exam", courseId: "c1", title: "Final", date: "2027-02-10", sourceMessageIds: ["m1"] },
        { op: "create_exam", courseId: "c1", title: "Final", date: "2027-02-20", sourceMessageIds: ["m1"] },
        { op: "update_assignment", assignmentId: "a1", fields: { dueDate: "2026-07-01" }, sourceMessageIds: ["m1"] },
      ]),
      ctx,
    );
    expect(r.ok && r.valid.map((o) => o.op)).toEqual(["create_exam"]);
    expect(reasons(r)).toEqual(["date outside the Semester", "date outside the Semester", "date outside the Semester"]);
  });

  it("drops a date that doesn't exist, which the database would refuse with the whole batch", () => {
    const r = validateOutput(out([create({ dueDate: "2026-11-31" }), create({ dueDate: "2026-11-30" })]), ctx);
    expect(r.ok && r.valid).toMatchObject([{ dueDate: "2026-11-30" }]);
    expect(reasons(r)).toEqual(["date outside the Semester"]);
  });

  it("skips a create the Student dismissed (a suppression) and one that repeats an existing item, submitted or not", () => {
    const r = validateOutput(out([create({ title: "Lab 9", dueDate: "2026-12-01" }), create({ title: "lab 3 ", dueDate: "2026-11-13" }), create({ title: "LAB 4 REPORT", dueDate: "2026-11-27" })]), ctx);
    expect(reasons(r)).toEqual(["superseded: the Student dismissed this before", "repeats an existing item", "repeats an existing item"]);
  });
});

describe("validateOutput: volume", () => {
  it("applies at most 10 operations and returns the rest as overflow", () => {
    const ops = Array.from({ length: 12 }, (_, i) => create({ title: `Lab ${20 + i}` }));
    const r = validateOutput(out(ops), ctx);
    expect(r.ok && [r.valid.length, r.overflow.length]).toEqual([10, 2]);
  });
});

describe("validateOutput: the timetable and the Semester (#16)", () => {
  const src = { sourceMessageIds: ["m1"] };
  const ok = [
    { op: "cancel_occurrence", classSessionId: "s1", date: "2026-11-23", ...src },
    { op: "cancel_occurrence", classSessionId: "s1", date: "2026-12-07", ...src }, // a rescheduled one, by its original date
    { op: "reschedule_occurrence", classSessionId: "s1", date: "2026-11-23", newDate: "2026-11-24", newStart: "13:00", newEnd: "15:00", ...src },
    { op: "add_extra_session", courseId: "c1", kind: "lecture", date: "2026-11-28", start: "13:00", end: "15:00", ...src },
    { op: "update_session_change", sessionChangeId: "sc1", fields: { kind: "rescheduled", newDate: "2026-12-01", newStart: "08:00", newEnd: "10:00" }, ...src },
    { op: "update_session_change", sessionChangeId: "sc3", fields: { newStart: "14:00", newEnd: "16:00" }, ...src },
    { op: "update_session_change", sessionChangeId: "sc2", fields: { newLocation: "Lab 2" }, ...src },
    { op: "remove_session_change", sessionChangeId: "sc2", ...src },
  ];

  it("accepts operations on real occurrences and Session Changes", () => {
    const r = validateOutput(out(ok), ctx);
    expect(reasons(r)).toEqual([]);
    expect(r.ok && r.valid).toHaveLength(ok.length);
  });

  it("drops operations on classes that aren't in the timetable, and impossible times or dates", () => {
    const r = validateOutput(
      out([
        { op: "cancel_occurrence", classSessionId: "s1", date: "2026-11-24", ...src },
        { op: "cancel_occurrence", classSessionId: "s9", date: "2026-11-23", ...src },
        { op: "reschedule_occurrence", classSessionId: "s1", date: "2026-11-23", newDate: "2026-11-24", newStart: "15:00", newEnd: "13:00", ...src },
        { op: "reschedule_occurrence", classSessionId: "s1", date: "2026-11-23", newDate: "2026-12-21", newStart: "13:00", newEnd: "15:00", ...src },
        { op: "add_extra_session", courseId: "c9", kind: "lab", date: "2026-11-28", start: "09:00", end: "11:00", ...src },
        { op: "add_extra_session", courseId: "c1", kind: "lab", date: "2027-01-05", start: "09:00", end: "11:00", ...src },
        { op: "update_session_change", sessionChangeId: "sc9", fields: { newStart: "09:00" }, ...src },
        { op: "update_session_change", sessionChangeId: "sc1", fields: { kind: "rescheduled" }, ...src },
        { op: "update_session_change", sessionChangeId: "sc3", fields: { newEnd: "12:00" }, ...src },
        { op: "update_session_change", sessionChangeId: "sc2", fields: { kind: "cancelled" }, ...src },
        { op: "remove_session_change", sessionChangeId: "sc9", ...src },
      ]),
      ctx,
    );
    expect(reasons(r)).toEqual([
      "not a class in the timetable",
      "not a class in the timetable",
      "the end is before the start",
      "date outside the Semester",
      "unknown Course",
      "date outside the Semester",
      "unknown Session Change",
      "give the new date, start and end",
      "the end is before the start",
      "an extra session can't become a change to a weekly class",
      "unknown Session Change",
    ]);
  });

  const extend = (newEndDate: string, semesterId = "sem") => ({ op: "extend_semester", semesterId, newEndDate, ...src });
  it("extends the Semester only later, and checks the batch's other dates against the extended end", () => {
    const late = create({ dueDate: "2026-12-30" });
    expect(reasons(validateOutput(out([late]), ctx))).toEqual(["date outside the Semester"]);
    expect(reasons(validateOutput(out([late, extend("2027-01-01")]), ctx))).toEqual([]);
    expect(reasons(validateOutput(out([extend("2026-12-10"), extend("2027-01-01", "other")]), ctx))).toEqual(["the Semester can only end later", "unknown Semester"]);
  });

  it("knows a weekly class in the weeks an extension in the same batch adds, by its usual weekday", () => {
    const cancel = (date: string) => ({ op: "cancel_occurrence", classSessionId: "s1", date, ...src }); // s1 is on Mondays
    expect(reasons(validateOutput(out([cancel("2026-12-28")]), ctx))).toEqual(["not a class in the timetable"]);
    expect(reasons(validateOutput(out([extend("2027-01-08"), cancel("2026-12-28")]), ctx))).toEqual([]);
    expect(reasons(validateOutput(out([extend("2027-01-08"), cancel("2026-12-29")]), ctx))).toEqual(["not a class in the timetable"]);
  });

  it("treats an extra class already in the timetable as a repeat", () => {
    const extra = (start: string) => ({ op: "add_extra_session", courseId: "c1", kind: "lab", date: "2026-11-28", start, end: "12:00", ...src });
    expect(reasons(validateOutput(out([extra("09:00"), extra("10:00")]), ctx))).toEqual(["repeats an existing item"]);
  });
});

describe("validateOutput: Session Groups (#49)", () => {
  it("drops an operation naming another group's class, which is never in the context", () => {
    // The loader lists only the Student's group's classes, so another group's lab (s-other) isn't in occurrences.
    const r = validateOutput(out([{ op: "cancel_occurrence", classSessionId: "s-other", date: "2026-11-23", sourceMessageIds: ["m1"] }]), ctx);
    expect(reasons(r)).toEqual(["not a class in the timetable"]);
  });

  it("accepts the other_group decision", () => {
    const r = validateOutput(JSON.stringify({ messages: [{ id: "m1", decision: "other_group", reason: "Group A" }, { id: "m2", decision: "ignored", reason: "r" }], operations: [], unknownCourses: [] }), ctx);
    expect(r.ok && r.decisions.get("m1")).toEqual({ decision: "other_group", reason: "Group A" });
  });
});

describe("validateOutput: changing an existing Session Change", () => {
  const upd = (sessionChangeId: string, fields: object) => ({ op: "update_session_change", sessionChangeId, fields, sourceMessageIds: ["m1"] });
  it("keeps a change's own date and times unless new ones are given, and refuses what it can't become", () => {
    const r = validateOutput(
      out([
        upd("sc3", { newLocation: "Hall B" }), // a reschedule keeps its date and times: fine
        upd("sc3", { kind: "cancelled" }), // a reschedule becoming a cancel needs nothing more
        upd("sc1", { kind: "rescheduled" }), // a cancel has no date or times of its own yet
        upd("sc1", { kind: "rescheduled", newDate: "2026-12-01", newStart: "08:00", newEnd: "10:00" }),
        upd("sc2", { kind: "rescheduled" }), // an extra can't become a change to a weekly class
        upd("sc3", { kind: "extra" }), // nor the other way round
        upd("sc9", { newLocation: "x" }),
        upd("sc3", { newDate: "2027-02-01" }),
        { op: "remove_session_change", sessionChangeId: "sc9", sourceMessageIds: ["m1"] },
      ]),
      ctx,
    );
    expect(r.ok && r.valid.length).toBe(3);
    expect(reasons(r)).toEqual([
      "give the new date, start and end",
      "an extra session can't become a change to a weekly class",
      "an extra session can't become a change to a weekly class",
      "unknown Session Change",
      "date outside the Semester",
      "unknown Session Change",
    ]);
  });

  it("drops an extension of another Semester, edits moving items outside the Semester, and works with no Semester", () => {
    const r = validateOutput(
      out([
        { op: "extend_semester", semesterId: "other", newEndDate: "2027-01-08", sourceMessageIds: ["m1"] },
        { op: "update_assignment", assignmentId: "a1", fields: { dueDate: "2027-03-01" }, sourceMessageIds: ["m1"] },
        { op: "update_exam", examId: "e1", fields: { date: "2027-06-01" }, sourceMessageIds: ["m1"] },
      ]),
      ctx,
    );
    expect(reasons(r)).toEqual(["unknown Semester", "date outside the Semester", "date outside the Semester"]);
    const none = validateOutput(out([create({ dueDate: "2030-01-01" }), { op: "extend_semester", semesterId: "sem", newEndDate: "2027-01-08", sourceMessageIds: ["m1"] }]), { ...ctx, semester: null });
    expect(none.ok && none.valid).toHaveLength(1);
    expect(reasons(none)).toEqual(["unknown Semester"]);
  });
});

describe("validateOutput: a weekly timetable from a file (#137)", () => {
  const text = "Monday | 08:30 - 09:30 | CS2010 | Hall A\nMonday | 09:30 - 10:30 | CS2010 | Hall A\nTuesday | 13:30 - 15:30 | CS2010 (Group A)\nFriday | 10:30 - 12:30 | CS2020";
  const courses = [{ id: "c1", code: "CS2010", name: "Data Structures", nicknames: ["ds"], sessionGroups: ["A", "B"] }, { id: "p1", code: "CS2011", name: "DS Practical", nicknames: [], practicalOf: "c1" }];
  const posted: AiContext = { ...ctx, courses, messages: [{ ...ctx.messages[0]!, file: { name: "t.pdf", text, truncated: false } }, ctx.messages[1]!] };
  const at = (i: number, weekday: number, start: string, end: string, o: object = {}) => ({ quote: [text.split("\n")[i]!], weekday, start, end, ...o });
  const weekly = (o: object = {}) => ({ op: "set_weekly_classes", courseId: "c1", kind: "lecture", classes: [at(0, 1, "08:30", "09:30")], sourceMessageIds: ["m1"], ...o });
  const run = (ops: unknown[], c = posted) => validateOutput(out(ops), c);

  it("accepts it, joins slots that follow each other, and lets a practical go by its theory Course's name", () => {
    const r = run([weekly({ classes: [at(0, 1, "08:30", "09:30"), at(1, 1, "09:30", "10:30")] }), weekly({ courseId: "p1", kind: "lab", effectiveFrom: "2026-11-30" })]);
    expect(reasons(r)).toEqual([]);
    expect(r.ok && r.valid).toMatchObject([{ classes: [{ start: "08:30", end: "10:30" }] }, { courseId: "p1" }]);
    expect(r.ok && r.decisions.get("m1")).toMatchObject({ decision: "applied" });
  });

  it.each([
    ["unknown Course", [weekly({ courseId: "c9" })]],
    ["no classes", [weekly({ classes: [] })]],
    ["not what the file says", [weekly({ classes: [at(3, 5, "10:30", "12:30")] })]],
    ["the end is before the start", [weekly({ classes: [at(0, 1, "08:30", "08:00")] })]],
    ["unknown Session Group", [weekly({ classes: [at(2, 2, "13:30", "15:30", { sessionGroup: "C" })] })]],
    ["date outside the Semester", [weekly({ effectiveFrom: "2027-02-01" })]],
    ["two classes at the same time", [weekly({ classes: [at(0, 1, "08:30", "09:30"), at(0, 1, "08:30", "10:30", { sessionGroup: "A" })] })]],
  ])("refuses: %s", (reason, ops) => expect(reasons(run(ops))).toEqual([reason]));

  it("refuses both of two timetables for one Course, one without a file, and one posted as the Semester ends", () => {
    expect(reasons(run([weekly(), weekly()]))).toEqual(["two timetables for one Course", "two timetables for one Course"]);
    expect(reasons(run([weekly({ sourceMessageIds: ["m2"] })]))).toEqual(["a weekly timetable comes from a file"]);
    const last = { ...posted, messages: [{ ...posted.messages[0]!, sentAt: "2026-12-18T04:00:00Z" }] };
    expect(reasons(run([weekly()], last))).toEqual(["date outside the Semester"]);
  });

  it("says which of the Student's Courses the timetable names but nothing was read for", () => {
    const two = { ...posted, courses: [...courses, { id: "c2", code: "CS 2020", name: "Databases", nicknames: [] }] };
    const r = run([weekly()], two);
    expect(r.ok && r.valid).toHaveLength(1);
    expect(r.ok && r.decisions.get("m1")).toEqual({ decision: "possibly_missed", reason: "CS 2020: not clear in the timetable" });
  });
});

describe("validateOutput: Zoom links (#128)", () => {
  const LINK = "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1";
  // m1 is sent Fri 20 Nov, 09:30 in Colombo.
  const today = { classSessionId: "s2", courseId: "c1", kind: "tutorial", date: "2026-11-20", start: "13:00", end: "15:00", location: null, status: "normal", originalDate: null, sessionChangeId: null } as const;
  const over = { ...today, classSessionId: "s3", start: "07:00", end: "09:00" } as const;
  const zctx = (text: string, more: AiContext["occurrences"] = []): AiContext => ({ ...ctx, occurrences: [...ctx.occurrences, ...more], messages: [{ ...ctx.messages[0]!, text }, ctx.messages[1]!] });
  const link = (o: object = {}) => ({ op: "set_online_link", courseId: "c1", sourceMessageIds: ["m1"], ...o });
  const valid = (r: ReturnType<typeof validateOutput>) => (r.ok ? r.valid : []);

  it("takes one class by its date and start, or by its date when it is the Course's one class that day", () => {
    const r = validateOutput(out([link({ date: "2026-11-23", start: "08:00" }), link({ date: "2026-11-28", kind: "lab" }), link({ date: "2026-12-08" })]), zctx(`Zoom: ${LINK}`));
    expect(reasons(r)).toEqual([]);
    expect(valid(r)).toEqual([link({ date: "2026-11-23", start: "08:00" }), link({ date: "2026-11-28", start: "09:00" }), link({ date: "2026-12-08", start: "13:00" })]);
  });

  it("puts a link with no time on the Course's next class within 24 hours, else drops it", () => {
    expect(valid(validateOutput(out([link()]), zctx(LINK, [over, today])))).toEqual([link({ date: "2026-11-20", start: "13:00" })]);
    expect(reasons(validateOutput(out([link()]), zctx(LINK, [over])))).toEqual(["no class in the next 24 hours"]);
    expect(reasons(validateOutput(out([link({ kind: "lab" })]), zctx(LINK, [today])))).toEqual(["no class in the next 24 hours"]);
  });

  it("puts a link for all lectures on the Course's weekly lectures", () => {
    const r = validateOutput(out([link({ every: true, kind: "lecture", date: "2026-11-23" }), link({ every: true, kind: "lab" })]), zctx(LINK));
    expect(valid(r)).toEqual([link({ every: true, kind: "lecture" })]);
    expect(reasons(r)).toEqual(["no such weekly class"]);
  });

  it("takes a link for an extra class added in the same batch", () => {
    const extra = { op: "add_extra_session", courseId: "c1", kind: "lecture", date: "2026-11-26", start: "13:00", end: "15:00", sourceMessageIds: ["m1"] };
    expect(valid(validateOutput(out([extra, link({ date: "2026-11-26", start: "13:00" })]), zctx(LINK)))).toHaveLength(2);
  });

  it("drops a link the message doesn't have, two links, a cancelled class, a class that isn't there and an unknown Course", () => {
    const at = { date: "2026-11-23", start: "08:00" };
    expect(reasons(validateOutput(out([link(at)]), zctx("Teams: https://teams.microsoft.com/l/meetup-join/12345678901")))).toEqual(["no Zoom link in the message"]);
    expect(reasons(validateOutput(out([link(at)]), zctx(`${LINK} or https://zoom.us/j/98765432109`)))).toEqual(["two Zoom links in the message"]);
    const r = validateOutput(out([link({ date: "2026-11-30", start: "08:00" }), link({ date: "2026-11-24", start: "08:00" }), link({ date: "2026-11-24" }), link({ courseId: "c9", ...at })]), zctx(LINK));
    expect(reasons(r)).toEqual(["the class is cancelled", "not a class in the timetable", "not a class in the timetable", "unknown Course"]);
  });

  it("follows a class this batch moves, named where it was or where it is now, and one it cancels", () => {
    const move = { op: "reschedule_occurrence", classSessionId: "s2", date: "2026-11-20", newDate: "2026-11-20", newStart: "16:00", newEnd: "18:00", sourceMessageIds: ["m1"] };
    const at = (o: object, op: object = move) => valid(validateOutput(out([op, link(o)]), zctx(LINK, [today])))[1];
    const now = link({ date: "2026-11-20", start: "16:00" });
    for (const o of [{ date: "2026-11-20", start: "16:00" }, { date: "2026-11-20", start: "13:00" }, { date: "2026-11-20" }, {}]) expect(at(o)).toEqual(now);
    const away = { ...move, newDate: "2026-11-25" };
    expect(at({ date: "2026-11-20", start: "13:00" }, away)).toEqual(link({ date: "2026-11-25", start: "16:00" }));
    expect(at({ date: "2026-11-20" }, away)).toEqual(link({ date: "2026-11-25", start: "16:00" }));
    const change = { op: "update_session_change", sessionChangeId: "sc2", fields: { newStart: "10:00", newEnd: "12:00" }, sourceMessageIds: ["m1"] };
    expect(at({ date: "2026-11-28", start: "09:00" }, change)).toEqual(link({ date: "2026-11-28", start: "10:00" }));
    const cancel = { op: "cancel_occurrence", classSessionId: "s2", date: "2026-11-20", sourceMessageIds: ["m1"] };
    expect(reasons(validateOutput(out([cancel, link({ date: "2026-11-20" })]), zctx(LINK, [today])))).toEqual(["the class is cancelled"]);
  });

  it("prefers the class that is on when another that day is cancelled", () => {
    const off = { ...today, start: "10:00", end: "12:00", status: "cancelled" } as const;
    const extra = { ...today, classSessionId: null, status: "extra" } as const;
    expect(valid(validateOutput(out([link({ date: "2026-11-20", kind: "tutorial" })]), zctx(LINK, [off, extra])))).toEqual([link({ date: "2026-11-20", start: "13:00" })]);
    expect(reasons(validateOutput(out([link({ date: "2026-11-20" })]), zctx(LINK, [off])))).toEqual(["the class is cancelled"]);
    expect(reasons(validateOutput(out([link({ date: "2026-11-20" })]), zctx(LINK, [today, { ...extra, start: "16:00" }])))).toEqual(["which class is unclear"]);
  });

  it("keeps the start a link for every class names", () => {
    expect(valid(validateOutput(out([link({ every: true, kind: "tutorial", start: "13:00" })]), zctx(LINK, [today])))).toEqual([link({ every: true, kind: "tutorial", start: "13:00" })]);
  });

  it("puts a link on another Course's class, or on any class from a Class Group, only when the message names the Course", () => {
    const said = (text: string, linkedTo: AiContext["linkedTo"]) => reasons(validateOutput(out([link({ date: "2026-11-23", start: "08:00" })]), { ...zctx(text), linkedTo }));
    for (const linkedTo of [{ courseId: "c2" }, { semester: true }] as const) {
      expect(said(`Tomorrow's class is online ${LINK}`, linkedTo)).toEqual(["the message names no such Course"]);
      expect(said(`DS lecture is online ${LINK}`, linkedTo)).toEqual([]);
    }
    expect(said(LINK, { courseId: "c2", practicalCourseId: "c1" })).toEqual([]);
  });

  it("takes a Zoom link the AI copied out of every text field and reason", () => {
    const move = { op: "reschedule_occurrence", classSessionId: "s1", date: "2026-11-23", newDate: "2026-11-24", newStart: "08:00", newEnd: "10:00", newLocation: LINK, sourceMessageIds: ["m1"] };
    const unknown = { name: "X", messageIds: ["m1"], proposedOperations: [{ ...create({ courseId: null }), description: `Join ${LINK}` }] };
    const r = validateOutput(JSON.stringify({ messages: [{ id: "m1", decision: "applied", reason: `online: ${LINK}` }], operations: [move], unknownCourses: [unknown] }), zctx(LINK));
    expect(r).toMatchObject({ ok: true, valid: [{ newLocation: "Zoom" }], unknownCourses: [{ proposedOperations: [{ description: "Join Zoom" }] }] });
    expect(r.ok && r.decisions.get("m1")!.reason).toBe("online: Zoom");
  });
});
