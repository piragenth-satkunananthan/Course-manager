// What the Assistant can change (M5, #145). Each tool turns the AI's words into exact steps on real items: it finds the
// item itself, so the AI never passes an id, and two possible matches become a question with buttons. Nothing is
// written here: src/server/data/assistant-changes.ts runs the steps, at once or after Apply.
import * as z from "zod";
import { SESSION_KIND_LABEL, WEEKDAYS } from "@/lib/format";
import { attendanceKey } from "@/lib/occurrence-key";
import { listAssignments, listExams } from "@/server/data/assessments";
import { stepsOf } from "@/server/data/assignment-steps";
import { offDaysIn } from "@/server/data/off-days";
import { getOccurrences, lastMarkOf, listClassSessions } from "@/server/data/timetable";
import { titleKey } from "@/server/domain/auto-change";
import { canMark } from "@/server/domain/occurrences";
import { addDays, instantToLocal } from "@/server/domain/time";
import { findGroup, startsOn } from "@/server/domain/weekly-timetable";
import { AssignmentCreate, ASSIGNMENT_STATUSES } from "@/shared/schemas/assignment";
import { MAX_STEPS } from "@/shared/schemas/assignment-step";
import { ATTENDANCE_STATUSES } from "@/shared/schemas/attendance";
import { IsoDate, LocalTime } from "@/shared/schemas/common";
import type { Course } from "@/shared/schemas/course";
import { ExamCreate } from "@/shared/schemas/exam";
import { type ClassSession, ClassSessionCreate, SESSION_KINDS, type Occurrence, SessionChangeCreate } from "@/shared/schemas/timetable";
import { APP_CHANGE_TOOLS } from "./changes-app";
import { type ChangeTool, Choose, course, courseOf, list, only, orNone, pick, type Plan, type Planned, short, title, tool } from "./plan";
import { type Ask, findCourse, today, ToolProblem } from "./tools";

const kind = z.enum(SESSION_KINDS);
const at = { start: LocalTime, end: LocalTime, place: z.string().max(100).optional() };

/** Do two titles share a word, whole or as a start ("mid", "midterm", "Mid-semester")? Words every Exam has, and numbers, say nothing; two different numbers say no. */
function looksLike(a: string, b: string) {
  const words = (t: string) => titleKey(t).split(" ");
  const numbers = (t: string) => words(t).filter((w) => /^\d+$/.test(w)).join();
  if (numbers(a) && numbers(b) && numbers(a) !== numbers(b)) return false;
  const telling = (t: string) => words(t).filter((w) => w.length >= 3 && !/^(exam|examination|test|semester|the|for|\d+)$/.test(w)).map((w) => w.slice(0, 3));
  return telling(a).some((w) => telling(b).includes(w));
}
/** ", a Holiday (Poya day)" when no weekly class meets that day, to be said and applied by the Student (#245); or nothing. */
async function dayOff(ask: Ask, date: string) {
  const off = (await offDaysIn(ask.studentId, date, date))[date];
  return off ? `, ${off.kind === "holiday" ? "a Holiday" : "in a Break Week"}${off.name ? ` (${off.name})` : ""}` : "";
}
const mine = (ask: Ask) => new Set(ask.courses.map((c) => c.id));

/** The one class that meets then. */
async function findClass(ask: Ask, q: { course: string; kind?: string; date: string; start?: string }): Promise<Occurrence> {
  const c = findCourse(ask.courses, q.course);
  const found = (await getOccurrences(ask.studentId, q.date, q.date)).filter((o) => o.courseId === c.id && (!q.kind || o.kind === q.kind) && (!q.start || o.startTime === q.start));
  if (found.length === 1) return found[0]!;
  if (found.length) throw new Choose(`the ${c.code} class on ${short(q.date)}`, found.map((o) => `${c.code} ${SESSION_KIND_LABEL[o.kind]} ${short(o.date)} ${o.startTime}`));
  throw new ToolProblem(`Not done: ${c.code} has no ${q.kind ?? "class"}${q.start ? ` at ${q.start}` : ""} on ${short(q.date)}. Look at the timetable.`);
}
/** The one weekly class meant, among those still running. */
async function findWeekly(ask: Ask, q: { course: string; kind?: string; weekday?: number; start?: string }): Promise<{ c: Course; s: ClassSession }> {
  const c = findCourse(ask.courses, q.course);
  const today = instantToLocal(ask.now).date;
  const found = (await listClassSessions(ask.studentId, c.id)).filter((s) =>
    (!s.effectiveUntil || s.effectiveUntil >= today) && (!q.kind || s.kind === q.kind) && (!q.weekday || s.weekday === q.weekday) && (!q.start || s.startTime === q.start)
    && (!s.sessionGroupId || !c.mySessionGroupId || s.sessionGroupId === c.mySessionGroupId));
  if (found.length === 1) return { c, s: found[0]! };
  if (found.length) throw new Choose(`the weekly ${c.code} class`, found.map((s) => weeklyName(c, s)));
  throw new ToolProblem(`Not done: ${c.code} has no such weekly class. Look at courses with this Course.`);
}
const weeklyName = (c: Course, s: Pick<ClassSession, "kind" | "weekday" | "startTime" | "endTime">) => `${c.code} ${SESSION_KIND_LABEL[s.kind]}, ${WEEKDAYS[s.weekday - 1]} ${s.startTime}–${s.endTime}`;
const className = (o: Occurrence) => `${o.courseCode} ${SESSION_KIND_LABEL[o.kind]} on ${short(o.date)}`;

const assignmentSet = z.strictObject({ title: z.string().min(1).max(200), dueDate: IsoDate, dueTime: LocalTime.nullable(), details: z.string().max(2000).nullable(), submitWhere: z.string().max(200).nullable(), groupWork: z.boolean() }).partial();
const examSet = z.strictObject({ title: z.string().min(1).max(200), date: IsoDate.nullable().describe("null: not announced yet"), start: LocalTime.nullable(), place: z.string().max(200).nullable(), topics: z.string().max(2000).nullable() }).partial();

export const CHANGE_TOOLS: Record<string, ChangeTool> = {
  ...APP_CHANGE_TOOLS,
  add_assignment: tool({
    description: "Adds one Assignment. Leave dueTime out when no time was given.",
    input: z.strictObject({ course, title: z.string().min(1).max(200), dueDate: IsoDate, dueTime: LocalTime.optional(), details: z.string().max(2000).optional(), submitWhere: z.string().max(200).optional(), groupWork: z.boolean().optional() }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      const same = (await listAssignments(ask.studentId, { courseId: c.id })).find((a) => titleKey(a.title) === titleKey(q.title));
      if (same) throw new ToolProblem(`Not done: ${c.code} already has "${same.title}", due ${short(same.dueDate)}. Use edit_assignment to change it.`);
      const input = AssignmentCreate.parse({ courseId: c.id, title: q.title, dueDate: q.dueDate, dueTime: q.dueTime, description: q.details, submitWhere: q.submitWhere, isGroupWork: q.groupWork });
      return only([{ step: { do: "create_assignment", input }, says: `Added ${c.code} ${input.title}, due ${short(q.dueDate)}${q.dueTime ? `, ${q.dueTime}` : ""}` }]);
    },
  }),
  edit_assignment: tool({
    description: "Changes one Assignment: its details, or its status (submitted when it was handed in, in_progress when started, todo to take that back).",
    input: z.strictObject({ title, course: course.optional(), set: assignmentSet.optional(), status: z.enum(ASSIGNMENT_STATUSES).optional() }),
    plan: async (ask, q) => {
      const all = (await listAssignments(ask.studentId, {})).filter((a) => mine(ask).has(a.courseId));
      const a = pick(ask, all, q.title, courseOf(ask, q.course), "Assignment");
      const changes: Planned[] = [];
      const name = `${a.courseCode} ${a.title}`;
      if (q.set && Object.keys(q.set).length) {
        const { details, groupWork, ...rest } = q.set;
        const set = { ...rest, ...(details !== undefined && { description: details }), ...(groupWork !== undefined && { isGroupWork: groupWork }) };
        changes.push({
          step: { do: "update_assignment", id: a.id, version: a.version, set },
          says: `${name}: ${list(q.set, { title: (v: string) => `renamed "${v}"`, dueDate: (v: string) => `due ${short(v)}`, dueTime: (v: string | null) => (v ? `time ${v}` : "no time"), details: () => "details changed", submitWhere: (v: string | null) => `submit at ${orNone(v)}`, groupWork: (v: boolean) => (v ? "group work" : "not group work") })}`,
        });
      }
      if (q.status && q.status !== a.status) changes.push({ step: { do: "set_status", id: a.id, from: a.status, to: q.status }, says: `${name}: ${{ todo: "to do", in_progress: "in progress", submitted: "submitted" }[q.status]}` });
      if (!changes.length) throw new ToolProblem(`Nothing to change: ${name} is already like that.`);
      return only(changes);
    },
  }),
  add_steps: tool({
    description: "Adds steps to one Assignment: a short list of what to do until it is due. Use it to break an Assignment into steps, or to add a step the Student names. To break one up, first look at it with deadlines, and at what else is due or on until then. Then give 3 to 7 steps in the order to do them, each one short line that says what to do, never the answer itself, spread over the days, with the last one before the due date when there is time. Use only requirements the Assignment itself states; never make one up. With no details, give general steps for that kind of work.",
    input: z.strictObject({ title, course: course.optional(), steps: z.array(z.strictObject({ text: z.string().min(1).max(200), date: IsoDate.optional().describe("the day to do it by, from today to the due date") })).min(1).max(7) }),
    plan: async (ask, q) => {
      const a = pick(ask, (await listAssignments(ask.studentId, {})).filter((x) => mine(ask).has(x.courseId)), q.title, courseOf(ask, q.course), "Assignment");
      const name = `${a.courseCode} ${a.title}`;
      if (a.status === "submitted") throw new ToolProblem(`Not done: ${name} is already submitted.`);
      const date = today(ask);
      if (a.dueDate < date && q.steps.some((s) => s.date)) throw new ToolProblem(`Not done: ${name} was due ${short(a.dueDate)}, so its steps can't have dates. Give them without dates, or ask the Student for a new due date.`);
      const wrong = q.steps.find((s) => s.date && (s.date < date || s.date > a.dueDate));
      if (wrong) throw new ToolProblem(`Not done: "${wrong.text}" is on ${wrong.date}. Every date must be from ${date} to ${a.dueDate}.`);
      const there = (await stepsOf(ask.studentId, [a.id])).get(a.id) ?? [];
      const keys = [...there.map((s) => s.text), ...q.steps.map((s) => s.text)].map(titleKey);
      const twice = keys.findIndex((k, i) => keys.indexOf(k) !== i);
      if (twice >= 0) throw new ToolProblem(`Not done: ${name} would have the step "${q.steps[twice - there.length]!.text}" twice.`);
      if (keys.length > MAX_STEPS) throw new ToolProblem(`Not done: an Assignment can have at most ${MAX_STEPS} steps, and ${name} has ${there.length}.`);
      const steps = q.steps.map((s) => ({ text: s.text.replace(/\s+/g, " ").trim(), date: s.date ?? null }));
      const line = (s: (typeof steps)[number]) => `${s.text}${s.date ? ` (${short(s.date)})` : ""}`;
      return only([{ step: { do: "add_steps", assignmentId: a.id, steps }, says: steps.length === 1 ? `Added a step to ${name}: ${line(steps[0]!)}` : `Added ${steps.length} steps to ${name}:\n${steps.map((s) => `• ${line(s)}`).join("\n")}` }], steps.length > 1);
    },
  }),
  tick_step: tool({
    description: "Ticks one step of an Assignment as done, or takes the tick back. It doesn't submit the Assignment: that is edit_assignment.",
    input: z.strictObject({ step: z.string().min(1).max(200).describe("The step's text, or its main words"), title: title.optional(), course: course.optional(), done: z.boolean().default(true) }),
    plan: async (ask, q) => {
      const c = courseOf(ask, q.course);
      const all = (await listAssignments(ask.studentId, {})).filter((a) => mine(ask).has(a.courseId) && (!c || a.courseId === c.id));
      const a = q.title ? pick(ask, all, q.title, c, "Assignment") : null;
      const steps = await stepsOf(ask.studentId, a ? [a.id] : all.map((x) => x.id));
      const of = new Map(all.map((x) => [x.id, x]));
      const key = titleKey(q.step);
      const pool = [...steps.values()].flat().filter((s) => a || !!s.doneAt !== q.done);
      const exact = pool.filter((s) => titleKey(s.text) === key);
      const found = exact.length ? exact : pool.filter((s) => key.split(" ").every((w) => titleKey(s.text).split(" ").some((t) => t.startsWith(w))));
      if (found.length > 1) throw new Choose(`"${q.step}"`, found.slice(0, 6).map((s) => `${of.get(s.assignmentId)!.courseCode} ${of.get(s.assignmentId)!.title}: ${s.text}`));
      const s = found[0];
      if (!s) throw new ToolProblem(`Not done: no step "${q.step}"${a ? ` on ${a.courseCode} ${a.title}` : ""}. deadlines lists the steps of each Assignment.`);
      if (!!s.doneAt === q.done) throw new ToolProblem(`Nothing to change: "${s.text}" is already ${q.done ? "done" : "not done"}.`);
      const x = of.get(s.assignmentId)!;
      return only([{ step: { do: "tick_step", id: s.id, from: !q.done, to: q.done }, says: `${x.courseCode} ${x.title}, step "${s.text}": ${q.done ? "done" : "not done"}` }]);
    },
  }),
  add_exam: tool({
    description: "Adds one Exam (also a quiz, a test or a viva) the app doesn't have yet. When an Exam's date, time or place is announced, it is usually there already: use edit_exam. Leave the date out when it isn't announced.",
    input: z.strictObject({ course, title: z.string().min(1).max(200), date: IsoDate.optional(), start: LocalTime.optional(), place: z.string().max(200).optional(), topics: z.string().max(2000).optional(), anotherOne: z.boolean().optional().describe("true only after this tool said there is a similar Exam, and the Student means a different one") }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      if (q.start && !q.date) throw new ToolProblem("Not done: an Exam with a time needs a date.");
      const exams = await listExams(ask.studentId, { courseId: c.id });
      const same = exams.find((e) => titleKey(e.title) === titleKey(q.title));
      if (same) throw new ToolProblem(`Not done: ${c.code} already has "${same.title}"${same.date ? ` on ${short(same.date)}` : ", with no date yet"}. Use edit_exam to change it.`);
      // "The mid is on 16 October" means the Mid-semester exam that has no date yet, not a second one.
      const similar = q.anotherOne ? [] : exams.filter((e) => looksLike(e.title, q.title));
      if (similar.length) throw new ToolProblem(`Not done: ${c.code} already has ${similar.map((e) => `"${e.title}" (${e.date ? short(e.date) : "no date yet"})`).join(", ")}. If the Student means that one, use edit_exam now. If it is certainly a different Exam, call this again with anotherOne.`);
      const input = ExamCreate.parse({ courseId: c.id, title: q.title, date: q.date, startTime: q.start, location: q.place, topics: q.topics });
      return only([{ step: { do: "create_exam", input }, says: `Added ${c.code} ${input.title}${q.date ? `, ${short(q.date)}` : ", date not announced"}${q.start ? `, ${q.start}` : ""}` }]);
    },
  }),
  edit_exam: tool({
    description: "Changes one Exam's title, date, start, place or topics.",
    input: z.strictObject({ title, course: course.optional(), set: examSet }),
    plan: async (ask, q) => {
      const e = pick(ask, (await listExams(ask.studentId, {})).filter((x) => mine(ask).has(x.courseId)), q.title, courseOf(ask, q.course), "Exam");
      if (!Object.keys(q.set).length) throw new ToolProblem("Not done: say what to change.");
      const { start, place, ...rest } = q.set;
      const set = { ...rest, ...(q.set.date === null && { startTime: null }), ...(start !== undefined && { startTime: start }), ...(place !== undefined && { location: place }) };
      return only([{
        step: { do: "update_exam", id: e.id, version: e.version, set },
        says: `${e.courseCode} ${e.title}: ${list(q.set, { title: (v: string) => `renamed "${v}"`, date: (v: string | null) => (v ? short(v) : "date not announced"), start: (v: string | null) => (v ? `starts ${v}` : "no time"), place: (v: string | null) => `place ${orNone(v)}`, topics: () => "topics changed" })}`,
      }]);
    },
  }),
  delete_deadline: tool({
    description: "Deletes one Assignment or Exam. Call it once for each item to delete.",
    input: z.strictObject({ kind: z.enum(["assignment", "exam"]), title, course: course.optional() }),
    plan: async (ask, q) => {
      const c = courseOf(ask, q.course);
      const all: { id: string; version: number; title: string; courseCode: string; courseId: string }[] = q.kind === "exam" ? await listExams(ask.studentId, {}) : await listAssignments(ask.studentId, {});
      const x = pick(ask, all.filter((i) => mine(ask).has(i.courseId)), q.title, c, q.kind === "exam" ? "Exam" : "Assignment");
      return only([{ step: { do: "delete", type: q.kind, id: x.id, version: x.version }, says: `Deleted ${x.courseCode} ${x.title}` }], true);
    },
  }),

  change_class: tool({
    description: "Changes ONE class on ONE date: cancel it, move it (give the new date, start and end; same date if only the time changes), or restore it to its usual time. For every week from now on, use change_weekly_class.",
    input: z.strictObject({ course, kind: kind.optional(), date: IsoDate.describe("The date it is on now"), start: LocalTime.optional().describe("Its start now, when the Course has two classes that day"), action: z.enum(["cancel", "move", "restore"]), newDate: IsoDate.optional(), newStart: LocalTime.optional(), newEnd: LocalTime.optional(), newPlace: z.string().max(100).optional() }),
    plan: async (ask, q) => {
      const o = await findClass(ask, q);
      if (q.action === "restore") {
        if (!o.sessionChangeId || o.status === "extra") throw new ToolProblem(`Nothing to restore: ${className(o)} is at its usual time.`);
        return only([{ step: { do: "delete", type: "session_change", id: o.sessionChangeId, version: o.sessionChangeVersion! }, says: `${className(o)}: back to its usual time` }]);
      }
      const move = q.action === "move" ? { newDate: q.newDate ?? o.date, newStart: q.newStart ?? o.startTime, newEnd: q.newEnd, newLocation: q.newPlace ?? o.location } : null;
      if (move && !move.newEnd) {
        if (q.newStart) throw new ToolProblem("Not done: give the new end time too. Keep the class's length unless the Student said otherwise.");
        move.newEnd = o.endTime;
      }
      const off = move && move.newDate !== o.date ? await dayOff(ask, move.newDate) : "";
      const says = move ? `${className(o)} moved to ${short(move.newDate)} ${move.newStart}–${move.newEnd}${move.newLocation ? `, ${move.newLocation}` : ""}${off}` : `${className(o)} cancelled`;
      if (o.status === "extra" && !move) return only([{ step: { do: "delete", type: "session_change", id: o.sessionChangeId!, version: o.sessionChangeVersion! }, says }]);
      if (o.sessionChangeId)
        return only([{ step: { do: "update_change", id: o.sessionChangeId, version: o.sessionChangeVersion!, set: move ? { ...(o.status !== "extra" && { kind: "reschedule" as const }), ...(move as { newEnd: string } & typeof move) } : { kind: "cancel" } }, says }], !!off);
      const base = { classSessionId: o.classSessionId, date: o.originalDate ?? o.date };
      const input = SessionChangeCreate.safeParse(move ? { kind: "reschedule", ...base, ...move } : { kind: "cancel", ...base });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      return only([{ step: { do: "change_class", input: input.data }, says }], !!off);
    },
  }),
  add_class: tool({
    description: "Adds ONE extra class on one date, such as a make-up lecture.",
    input: z.strictObject({ course, kind, date: IsoDate, ...at }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      const input = SessionChangeCreate.safeParse({ kind: "extra", courseId: c.id, sessionKind: q.kind, date: q.date, start: q.start, end: q.end, location: q.place });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      const off = await dayOff(ask, q.date);
      return only([{ step: { do: "change_class", input: input.data }, says: `Extra ${c.code} ${SESSION_KIND_LABEL[q.kind]} on ${short(q.date)} ${q.start}–${q.end}${q.place ? `, ${q.place}` : ""}${off}` }], !!off);
    },
  }),
  add_weekly_class: tool({
    description: "Adds a class that meets every week (or every 2 weeks), for a Course's new weekly slot.",
    input: z.strictObject({ course, kind, weekday: z.int().min(1).max(7).describe("1 is Monday, 7 is Sunday"), ...at, sessionGroup: z.string().max(30).optional(), everyWeeks: z.union([z.literal(1), z.literal(2)]).optional(), from: IsoDate.optional().describe("Its first week, if it doesn't count from the start of the Semester") }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      const group = q.sessionGroup ? findGroup(c.sessionGroups, q.sessionGroup) : undefined;
      if (q.sessionGroup && !group) throw new ToolProblem(`Not done: ${c.code} has no Session Group "${q.sessionGroup}".`);
      const input = ClassSessionCreate.safeParse({ kind: q.kind, weekday: q.weekday, startTime: q.start, endTime: q.end, location: q.place, repeatEveryWeeks: q.everyWeeks, sessionGroupId: group?.id });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      return only([{ step: { do: "add_weekly", courseId: c.id, input: input.data, effectiveFrom: q.from ?? null }, says: `Added weekly ${weeklyName(c, input.data)}${q.place ? `, ${q.place}` : ""}${q.from ? `, from ${short(q.from)}` : ""}` }]);
    },
  }),
  change_weekly_class: tool({
    description: "Changes the day, time or place of a class for EVERY week from a date on (today when none is given). Earlier weeks and their Attendance stay as they were.",
    input: z.strictObject({ course, kind: kind.optional(), weekday: z.int().min(1).max(7).optional().describe("The day it meets now, when the Course has several. 1 is Monday"), start: LocalTime.optional().describe("Its start now, when needed"), to: z.strictObject({ weekday: z.int().min(1).max(7).describe("1 is Monday"), start: LocalTime, end: LocalTime, place: z.string().max(100) }).partial(), from: IsoDate.optional() }),
    plan: async (ask, q) => {
      const { c, s } = await findWeekly(ask, q);
      if (q.to.start && !q.to.end) throw new ToolProblem("Not done: give the new end time too. Keep the class's length unless the Student said otherwise.");
      const input = ClassSessionCreate.safeParse({ kind: s.kind, weekday: q.to.weekday ?? s.weekday, startTime: q.to.start ?? s.startTime, endTime: q.to.end ?? s.endTime, location: q.to.place ?? s.location, repeatEveryWeeks: s.repeatEveryWeeks, startsWeek: s.startsWeek, sessionGroupId: s.sessionGroupId });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      const n = input.data;
      if (n.weekday === s.weekday && n.startTime === s.startTime && n.endTime === s.endTime && n.location === s.location) throw new ToolProblem(`Nothing to change: ${weeklyName(c, s)} is already like that.`);
      const from = startsOn(q.from ?? instantToLocal(ask.now).date, ask.now, ask.semester!.startDate, await lastMarkOf(ask.studentId, s.id));
      if (from > ask.semester!.endDate) throw new ToolProblem("Not done: that is after the Semester ends.");
      return only([
        { step: { do: "end_weekly", id: s.id, version: s.version, until: addDays(from, -1) }, says: `${weeklyName(c, s)}: last week is the one before ${short(from)}` },
        { step: { do: "add_weekly", courseId: c.id, input: n, effectiveFrom: from }, says: `${weeklyName(c, n)}${n.location ? `, ${n.location}` : ""}, every ${n.repeatEveryWeeks === 2 ? "2 weeks" : "week"} from ${short(from)}` },
      ]);
    },
  }),
  end_weekly_class: tool({
    description: "Stops a weekly class for good after a date (yesterday when none is given), when a Course no longer has it. To move it, use change_weekly_class.",
    input: z.strictObject({ course, kind: kind.optional(), weekday: z.int().min(1).max(7).optional(), start: LocalTime.optional(), lastDate: IsoDate.optional() }),
    plan: async (ask, q) => {
      const { c, s } = await findWeekly(ask, q);
      const today = instantToLocal(ask.now).date;
      const from = startsOn(q.lastDate ? addDays(q.lastDate, 1) : today, ask.now, ask.semester!.startDate, await lastMarkOf(ask.studentId, s.id));
      return only([{ step: { do: "end_weekly", id: s.id, version: s.version, until: addDays(from, -1) }, says: `${weeklyName(c, s)} stops after ${short(addDays(from, -1))}` }], true);
    },
  }),
  mark_attendance: tool({
    description: "Marks classes that have started as present, absent or excused, or clears their mark. \"I missed it\" or \"I skipped it\" is absent; excused only when they say so. One date, or every class from `date` to `to`; leave the Course out for all Courses.",
    input: z.strictObject({ course: course.optional(), kind: kind.optional(), date: IsoDate, to: IsoDate.optional(), start: LocalTime.optional(), status: z.enum([...ATTENDANCE_STATUSES, "clear"]), onlyUnmarked: z.boolean().optional().describe("true: leave classes that already have a mark") }),
    plan: async (ask, q) => {
      const c = courseOf(ask, q.course);
      const to = q.to ?? q.date;
      if (to < q.date || to > addDays(q.date, 200)) throw new ToolProblem("Not done: check the dates.");
      const want = q.status === "clear" ? null : q.status;
      const met = (await getOccurrences(ask.studentId, q.date, to)).filter((o) => mine(ask).has(o.courseId) && (!c || o.courseId === c.id) && (!q.kind || o.kind === q.kind) && (!q.start || o.startTime === q.start) && canMark(o, ask.now));
      if (!met.length) throw new ToolProblem(`Not done: ${c?.code ?? "no Course"} has ${c ? "no" : "a"} class that has started ${q.to ? `from ${short(q.date)} to ${short(to)}` : `on ${short(q.date)}`}.`);
      if (!q.to && !q.kind && !q.start && c && met.length > 1) throw new Choose(`the ${c.code} class on ${short(q.date)}`, met.map((o) => `${className(o)} ${o.startTime}`));
      const changes = met.filter((o) => (o.attendance ?? null) !== want && !(q.onlyUnmarked && o.attendance));
      if (!changes.length) throw new ToolProblem("Nothing to change: they are already marked like that.");
      return only(changes.map((o) => ({ step: { do: "mark", key: attendanceKey(o), from: o.attendance ?? null, to: want }, says: `${className(o)}: ${want ?? "not marked"}` })));
    },
  }),
};

/** More than this many items at once are asked about first (A6). */
export const MAX_AT_ONCE = 3;

/** How many items a plan touches: changing a weekly class is one, though it is two writes. */
export const sizeOf = (p: Plan) => p.changes.length - (p.changes.some((c) => c.step.do === "end_weekly") && p.changes.length === 2 ? 1 : 0);

/** Plans the change the AI picked. Anything wrong comes back as words for the AI, and choices for the Student. */
export async function planChange(ask: Ask, name: string, args: string): Promise<Plan | { problem: string; choices?: string[] }> {
  let raw: unknown;
  try {
    raw = JSON.parse(args);
  } catch {
    return { problem: "Not done: the arguments aren't valid JSON." };
  }
  const t = CHANGE_TOOLS[name]!;
  const input = t.input.safeParse(raw);
  if (!input.success) return { problem: `Not done: ${z.prettifyError(input.error)}` };
  if (!ask.semester && !["change_settings", "add_semester", "set_current_semester"].includes(name)) return { problem: "Not done: there is no current Semester. add_semester adds one, set_current_semester chooses one." };
  try {
    return await t.plan(ask, input.data as never);
  } catch (e) {
    if (e instanceof Choose) return { problem: e.message, choices: e.choices };
    if (e instanceof ToolProblem) return { problem: e.message.startsWith("N") ? e.message : `Not done: ${e.message}` };
    throw e;
  }
}
