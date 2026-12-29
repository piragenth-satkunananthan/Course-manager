// The rest of what the Assistant can change (M5, #146): Courses, the Semester, Notes and Settings. Like changes.ts, this
// only plans. These have no version history, so each step carries the values before it, for Undo.
import * as z from "zod";
import { COLOUR_LABEL } from "@/lib/course-colours";
import { formatDate, plural } from "@/lib/format";
import { getNote, listNotes } from "@/server/data/notes";
import { listOffDays } from "@/server/data/off-days";
import { listSemesters } from "@/server/data/semesters";
import { getSettings } from "@/server/data/settings";
import { DASHBOARD_SECTION_LABELS, fullOrder } from "@/server/domain/dashboard-layout";
import { mondayOf } from "@/server/domain/occurrences";
import { addDays, todayIn } from "@/server/domain/time";
import { findGroup } from "@/server/domain/weekly-timetable";
import { IsoDate } from "@/shared/schemas/common";
import { CourseColour, CourseCreate, CourseUpdate, COURSE_COLOURS, NicknameCreate, SessionGroupCreate } from "@/shared/schemas/course";
import { noteBodyProblem } from "@/shared/schemas/note";
import { OFF_DAY_KINDS, SemesterCreate } from "@/shared/schemas/semester";
import { ALERT_GROUP_IDS, DashboardSettings, DefaultsSettings, NotifySettings, type SettingsUpdate } from "@/shared/schemas/settings";
import { type ChangeTool, Choose, course, courseOf, list, only, orNone, pick, short, tidy, title, tool } from "./plan";
import { type Ask, findCourse, findStored, NOT_STORED, storedQuery, ToolProblem } from "./tools";

const full = (d: string) => formatDate(d, { year: true });
const FOREVER = "This can't be undone";

/** The fields of `set` that differ from `now`, and how those were. Nothing different: nothing to do. */
function changed<T extends object>(now: T, set: Partial<T>, what: string): { set: Partial<T>; was: Partial<T> } {
  const keys = (Object.keys(set) as (keyof T)[]).filter((k) => set[k] !== undefined && JSON.stringify(set[k]) !== JSON.stringify(now[k]));
  if (!keys.length) throw new ToolProblem(`Nothing to change: ${what} is already like that.`);
  const of = (o: Partial<T>) => Object.fromEntries(keys.map((k) => [k, o[k]])) as Partial<T>;
  return { set: of(set), was: of(now) };
}

type Doc = { type: string; content?: { type: string; content?: unknown[] }[] };
/** A Note's body with these lines added at its end, as plain paragraphs. */
function withText(body: unknown, text: string): Doc {
  const lines = text.split("\n").map((l) => (l.trim() ? { type: "paragraph", content: [{ type: "text", text: l }] } : { type: "paragraph" }));
  const old = (body as Doc | null)?.content ?? [];
  const doc = { type: "doc", content: [...(old.some((n) => n.type !== "paragraph" || n.content?.length) ? old : []), ...lines] };
  const problem = noteBodyProblem(doc);
  if (problem) throw new ToolProblem(`Not done: ${problem}.`);
  return doc;
}
const firstWords = (s: string) => (s.length > 80 ? `${s.slice(0, 80)}…` : s).replace(/\s+/g, " ");

async function findNote(ask: Ask, said: string, inCourse?: string) {
  const c = courseOf(ask, inCourse);
  const all = [];
  for (const x of c ? [c] : ask.courses) all.push(...(await listNotes(ask.studentId, x.id)).map((n) => ({ ...n, courseCode: x.code })));
  return pick(all, said, c, "Note");
}

const NOTIFY = {
  digestOn: (v: boolean) => `digest ${v ? "on" : "off"}`, digestTime: (v: string) => `digest at ${v}`, digestDays: (v: number) => `digest covers ${plural(v, "day", "days")}`,
  reminderHours: (v: number) => `Final Reminder ${plural(v, "hour", "hours")} before`, secondReminderHours: (v: number | null) => (v ? `earlier reminder ${plural(v, "hour", "hours")} before` : "no earlier reminder"),
  quietStart: (v: string | null) => (v ? `quiet hours from ${v}` : "no quiet hours"), quietEnd: (v: string | null) => (v ? `quiet hours until ${v}` : "no quiet hours"),
};
const DASHBOARD = {
  dueSoonDays: (v: number) => `Due soon covers ${plural(v, "day", "days")}`,
  order: (v: (keyof typeof DASHBOARD_SECTION_LABELS)[]) => `dashboard order ${v.map((s) => DASHBOARD_SECTION_LABELS[s]).join(", ")}`,
  hidden: (v: (keyof typeof DASHBOARD_SECTION_LABELS)[]) => (v.length ? `hidden on the dashboard: ${v.map((s) => DASHBOARD_SECTION_LABELS[s]).join(", ")}` : "nothing hidden on the dashboard"),
};
const DEFAULTS = {
  dueTime: (v: string) => (v === "23:59" ? "no usual due time" : `usual due time ${v}`), weekStart: (v: string) => `the week starts on ${v === "monday" ? "Monday" : "Sunday"}`, timeFormat: (v: string) => `${v === "24h" ? "24" : "12"}-hour times`,
};

const courseSet = z.strictObject({
  code: z.string(), name: z.string(), lecturer: z.string().nullable(), leastAttendancePercent: z.number(), colour: CourseColour,
  practicalOf: z.string().nullable().describe("The theory Course this is the practical of"), mySessionGroup: z.string().nullable().describe("The Session Group the Student is in"),
}).partial();

export const APP_CHANGE_TOOLS: Record<string, ChangeTool> = {
  add_course: tool({
    description: "Adds a Course to the current Semester. Its weekly classes are added after it, with add_weekly_class.",
    input: z.strictObject({ code: z.string(), name: z.string(), lecturer: z.string().optional(), practicalOf: z.string().optional().describe("The theory Course this is the practical of"), leastAttendancePercent: z.number().optional() }),
    plan: async (ask, q) => {
      const uses = (colour: string) => ask.courses.filter((c) => c.colour === colour).length;
      const colour = [...COURSE_COLOURS].sort((a, b) => uses(a) - uses(b))[0];
      const input = CourseCreate.safeParse({ semesterId: ask.semester!.id, code: q.code, name: q.name, lecturerName: q.lecturer, colour, practicalOfCourseId: q.practicalOf ? findCourse(ask.courses, q.practicalOf).id : null, attendanceMinPercent: q.leastAttendancePercent });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      return only([{ step: { do: "create_course", input: input.data }, says: `Added ${input.data.code} ${input.data.name}${input.data.lecturerName ? `, ${input.data.lecturerName}` : ""}` }]);
    },
  }),
  edit_course: tool({
    description: "Changes a Course's code, name, lecturer, least attendance, colour, or the Session Group the Student is in.",
    input: z.strictObject({ course, set: courseSet }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      const { lecturer, leastAttendancePercent, practicalOf, mySessionGroup, ...rest } = q.set;
      const group = mySessionGroup ? findGroup(c.sessionGroups, mySessionGroup) : undefined;
      if (mySessionGroup && !group) throw new ToolProblem(`Not done: ${c.code} has no Session Group "${mySessionGroup}". It has: ${c.sessionGroups.map((g) => g.name).join(", ") || "none"}. add_session_group adds one.`);
      const theory = practicalOf ? findCourse(ask.courses, practicalOf) : undefined;
      const input = CourseUpdate.safeParse({
        ...rest, ...(lecturer !== undefined && { lecturerName: lecturer }), ...(leastAttendancePercent !== undefined && { attendanceMinPercent: leastAttendancePercent }),
        ...(practicalOf !== undefined && { practicalOfCourseId: theory?.id ?? null }), ...(mySessionGroup !== undefined && { mySessionGroupId: group?.id ?? null }),
      });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      const x = changed<CourseUpdate>(c, input.data, c.code);
      return only([{
        step: { do: "update_course", id: c.id, ...x },
        says: `${c.code}: ${list(x.set, {
          code: (v: string) => `code ${v}`, name: (v: string) => `renamed "${v}"`, lecturerName: (v: string | null) => `lecturer ${orNone(v)}`, attendanceMinPercent: (v: number) => `least attendance ${v}%`,
          colour: (v: keyof typeof COLOUR_LABEL) => `colour ${COLOUR_LABEL[v]}`, practicalOfCourseId: () => (theory ? `practical of ${theory.code}` : "not a practical"), mySessionGroupId: () => `your Session Group ${orNone(group?.name ?? null)}`,
        })}`,
      }]);
    },
  }),
  nickname: tool({
    description: "Adds or removes a Course's nickname: what the class calls it, used to understand group messages.",
    input: z.strictObject({ course, nickname: z.string(), action: z.enum(["add", "remove"]) }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      const input = NicknameCreate.safeParse({ nickname: q.nickname });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      const { nickname } = input.data;
      const add = q.action === "add";
      if (c.nicknames.some((n) => n.nickname === nickname) === add) throw new ToolProblem(`Nothing to change: ${c.code} ${add ? "already has" : "doesn't have"} the nickname "${nickname}".`);
      return only([{ step: { do: "nickname", courseId: c.id, nickname, add }, says: `${add ? "Added" : "Removed"} the nickname "${nickname}" ${add ? "to" : "from"} ${c.code}` }], !add);
    },
  }),
  add_session_group: tool({
    description: "Adds a Session Group (a lab or tutorial group) to a Course. To say which one the Student is in, use edit_course.",
    input: z.strictObject({ course, name: z.string() }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      const input = SessionGroupCreate.safeParse({ name: q.name });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      return only([{ step: { do: "group", courseId: c.id, name: input.data.name, add: true }, says: `Added ${input.data.name} to ${c.code}` }]);
    },
  }),
  remove_course: tool({
    description: "Archives a Course (it leaves the dashboard, everything in it is kept), or deletes it for good with everything in it. If the Student says delete, choose delete: the app asks them first. Otherwise choose archive.",
    input: z.strictObject({ course, how: z.enum(["delete", "archive"]).describe("The Student's own word: \"delete\" means delete, \"archive\" or \"hide\" means archive") }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      return only([q.how === "archive"
        ? { step: { do: "archive_course", id: c.id, archive: true }, says: `Archived ${c.code} ${c.name}: it leaves the dashboard, and everything in it is kept` }
        : { step: { do: "delete_course", id: c.id, code: c.code }, says: `Deleted ${c.code} ${c.name} with all its classes, Deadlines, Attendance, Notes and files. ${FOREVER}` }], true);
    },
  }),

  edit_semester: tool({
    description: "Changes the current Semester's name, first day or last day.",
    input: z.strictObject({ name: z.string().min(1).max(100), startDate: IsoDate, endDate: IsoDate }).partial(),
    plan: async (ask, q) => {
      const s = ask.semester!;
      const x = changed({ name: s.name, startDate: s.startDate, endDate: s.endDate }, q, s.name);
      return only([{
        step: { do: "update_semester", id: s.id, version: s.version, ...x },
        says: `${s.name}: ${list(x.set, { name: (v: string) => `renamed "${v}"`, startDate: (v: string) => `starts ${full(v)} instead of ${full(s.startDate)}`, endDate: (v: string) => `ends ${full(v)} instead of ${full(s.endDate)}` })}`,
      }], !!(x.set.startDate || x.set.endDate)); // A6
    },
  }),
  add_semester: tool({
    description: "Adds a new Semester. Its name, first day and last day must come from the Student: ask for any that is missing. `makeCurrent` only if they ask to switch to it now. Courses can be added to it once it is the current one.",
    input: z.strictObject({ name: z.string(), startDate: IsoDate, endDate: IsoDate, makeCurrent: z.boolean().optional() }),
    plan: async (ask, q) => {
      const input = SemesterCreate.safeParse({ name: q.name, startDate: q.startDate, endDate: q.endDate });
      if (!input.success) throw new ToolProblem(`Not done: ${z.prettifyError(input.error)}`);
      const s = input.data;
      if ((await listSemesters(ask.studentId)).some((x) => tidy(x.name) === tidy(s.name))) throw new ToolProblem(`Not done: there is already a Semester "${s.name}". edit_semester changes the current one, set_current_semester switches.`);
      const current = !!q.makeCurrent || !ask.semester; // the first one is always current
      const instead = current && ask.semester ? ` instead of ${ask.semester.name}` : "";
      return only([{ step: { do: "create_semester", input: s, current }, says: `Added the Semester ${s.name}, ${full(s.startDate)} to ${full(s.endDate)}${current ? `, and made it the current one${instead}` : ""}` }], true);
    },
  }),
  set_current_semester: tool({
    description: "Makes another Semester that is already in the app the current one. The dashboard, new Courses and the Class Group's new messages then go with it.",
    input: z.strictObject({ semester: z.string().min(1).max(100).describe("The Semester's name") }),
    plan: async (ask, q) => {
      const open = (await listSemesters(ask.studentId)).filter((s) => !s.archivedAt);
      const exact = open.filter((s) => tidy(s.name) === tidy(q.semester));
      const found = exact.length ? exact : open.filter((s) => tidy(s.name).includes(tidy(q.semester)));
      if (found.length > 1) throw new Choose(`"${q.semester}"`, found.slice(0, 6).map((s) => `Set ${s.name} as current`));
      const s = found[0];
      if (!s) throw new ToolProblem(`Not done: no Semester called "${q.semester}" that isn't archived. There is: ${open.map((x) => x.name).join(", ") || "none"}. add_semester adds one.`);
      if (s.isCurrent) throw new ToolProblem(`Nothing to change: ${s.name} is already the current Semester.`);
      const early = s.startDate > todayIn(ask.now) ? `, though it only starts on ${full(s.startDate)}` : "";
      return only([{ step: { do: "set_current", id: s.id, from: ask.semester?.id ?? null }, says: `Made ${s.name} the current Semester${ask.semester ? ` instead of ${ask.semester.name}` : ""}${early}` }], true);
    },
  }),
  day_off: tool({
    description: "Adds or removes a Holiday (one day) or a Break Week (any day in it) in the current Semester. No weekly class meets then. The name is optional: never ask for it. For one cancelled class, use change_class.",
    input: z.strictObject({ action: z.enum(["add", "remove"]), kind: z.enum(OFF_DAY_KINDS), date: IsoDate, name: z.string().max(60).optional() }),
    plan: async (ask, q) => {
      const date = q.kind === "break_week" ? mondayOf(q.date) : q.date;
      const when = q.kind === "break_week" ? `${short(date)} to ${short(addDays(date, 6))}` : short(date);
      const there = (await listOffDays(ask.studentId, ask.semester!.id)).find((o) => o.kind === q.kind && o.date === date);
      const add = q.action === "add";
      const what = `${q.kind === "break_week" ? "Break Week" : "Holiday"}`;
      if (!!there === add) throw new ToolProblem(add ? `Nothing to change: ${when} is already a ${what}.` : `Not done: there is no ${what} on ${when}. Look at semesters.`);
      const name = add ? q.name || null : there!.name;
      return only([{ step: { do: "off_day", semesterId: ask.semester!.id, kind: q.kind, date, name, add }, says: `${add ? "Added" : "Removed"} ${what} ${when}${name ? `, ${name}` : ""}` }], !add);
    },
  }),

  add_note: tool({
    description: "Adds a Note to a Course, with the text the Student gave. `title` is only its name; what to write in it is `text`. In \"a note called X: Y\", X is the title and Y the text.",
    input: z.strictObject({ course, title, text: z.string().max(4000).optional() }),
    plan: async (ask, q) => {
      const c = findCourse(ask.courses, q.course);
      return only([{ step: { do: "create_note", courseId: c.id, title: q.title, body: q.text ? withText(null, q.text) : null }, says: `Added the Note "${q.title}" to ${c.code}${q.text ? `: ${firstWords(q.text)}` : ""}` }]);
    },
  }),
  edit_note: tool({
    description: "Adds text at the end of a Note, or renames it. Changing or removing text that is there is done in the Note itself.",
    input: z.strictObject({ title, course: course.optional(), addText: z.string().min(1).max(4000).optional(), newTitle: z.string().min(1).max(200).optional() }),
    plan: async (ask, q) => {
      if (!q.addText && !q.newTitle) throw new ToolProblem("Not done: say what to add, or the new title.");
      const found = await findNote(ask, q.title, q.course);
      const n = await getNote(ask.studentId, found.id);
      const x = { set: { ...(q.newTitle && { title: q.newTitle }), ...(q.addText && { body: withText(n.body, q.addText) }) }, was: { ...(q.newTitle && { title: n.title }), ...(q.addText && { body: n.body }) } };
      return only([{ step: { do: "update_note", id: n.id, version: n.version, ...x }, says: `${n.courseCode} Note "${n.title}": ${[q.newTitle && `renamed "${q.newTitle}"`, q.addText && `added "${firstWords(q.addText)}"`].filter(Boolean).join(", ")}` }]);
    },
  }),
  delete_note: tool({
    description: "Deletes a Note and its files for good.",
    input: z.strictObject({ title, course: course.optional() }),
    plan: async (ask, q) => {
      const n = await getNote(ask.studentId, (await findNote(ask, q.title, q.course)).id);
      return only([{ step: { do: "delete_note", id: n.id, version: n.version }, says: `Deleted the ${n.courseCode} Note "${n.title}"${n.attachments.length ? ` and its ${plural(n.attachments.length, "file", "files")}` : ""}. ${FOREVER}` }], true);
    },
  }),

  read_again: tool({
    description: "Has the AI read one stored WhatsApp message or Class File again, when it was read wrongly: what it changed before is undone, then it is read as if new. Call it as soon as they ask, also when several may fit: the app then shows them as buttons. Give only what the Student said about it; never pick one of several yourself by adding a day, time or sender they didn't say. It takes a minute or two, so say it is being read, not what came of it.",
    input: z.strictObject({ what: z.enum(["message", "file"]), ...storedQuery }),
    plan: async (ask, { what, ...q }) => {
      const { found, near } = await findStored(ask, q, (m) => m.isFile === (what === "file"));
      const choose = (all: typeof found) => new Choose(`the ${what}`, all.slice(0, 6).map((m) => `Read again ${m.what}`));
      if (near.length) throw choose(near); // close isn't enough to pick one
      if (!found.length) throw new ToolProblem(`Not done: there is no such ${what}. ${NOT_STORED}`);
      // The buttons name a message by its time, not its words: pressing one sends it as the Student's own message.
      if (found.length > 1) throw choose(found);
      return only([{ step: { do: "read_again", messageId: found[0]!.messageId }, says: `Reading ${found[0]!.what} again` }]);
    },
  }),

  change_settings: tool({
    description: `Changes Settings. Give only what changes; look at settings first when a list changes.
autoChangesPaused: true stops changes from WhatsApp messages. notify: the daily digest email, the Final Reminder (reminderHours before a Deadline: 1, 2, 4, 8 or 24), an earlier one (secondReminderHours: 24, 48, 168 or null for none), quiet hours (quietStart and quietEnd as HH:mm, both null for none). alertsOff: the whole list of alert emails that are off. dashboard: dueSoonDays, and the whole lists of section order and hidden sections. defaults: the due time for new Assignments (23:59: none), week start, time format.`,
    input: z.strictObject({ autoChangesPaused: z.boolean(), notify: NotifySettings.strict().partial(), alertsOff: z.array(z.enum(ALERT_GROUP_IDS)), dashboard: DashboardSettings.strict().partial(), defaults: DefaultsSettings.strict().partial() }).partial(),
    plan: async (ask, q) => {
      const now = await getSettings(ask.studentId);
      const order = q.dashboard?.order && fullOrder(q.dashboard.order);
      const hidden = q.dashboard?.hidden && (order ?? now.dashboard.order).filter((s) => q.dashboard!.hidden!.includes(s));
      const wanted = { ...q, ...(q.dashboard && { dashboard: { ...q.dashboard, ...(order && { order }), ...(hidden && { hidden }) } }) };
      const set: SettingsUpdate = {}, was: SettingsUpdate = {}, says: string[] = [];
      const part = <K extends "notify" | "dashboard" | "defaults">(k: K, names: Record<string, (v: never) => string>) => {
        if (!wanted[k] || JSON.stringify({ ...now[k], ...wanted[k] }) === JSON.stringify(now[k])) return;
        const x = changed<object>(now[k], wanted[k]!, "Settings");
        Object.assign(set, { [k]: x.set });
        Object.assign(was, { [k]: x.was });
        says.push(list(x.set, names));
      };
      if (q.autoChangesPaused !== undefined && q.autoChangesPaused !== now.autoChangesPaused) {
        [set.autoChangesPaused, was.autoChangesPaused] = [q.autoChangesPaused, now.autoChangesPaused];
        says.push(q.autoChangesPaused ? "Auto Changes paused" : "Auto Changes on");
      }
      part("notify", NOTIFY);
      part("dashboard", DASHBOARD);
      part("defaults", DEFAULTS);
      const off = q.alertsOff && ALERT_GROUP_IDS.filter((a) => q.alertsOff!.includes(a));
      if (off && off.join() !== ALERT_GROUP_IDS.filter((a) => now.alertsOff.includes(a)).join()) {
        [set.alertsOff, was.alertsOff] = [off, now.alertsOff];
        says.push(off.length ? `alert emails off: ${off.join(", ")}` : "all alert emails on");
      }
      if (!says.length) throw new ToolProblem("Nothing to change: Settings are already like that.");
      return only([{ step: { do: "settings", set, was }, says: `Settings: ${says.join(", ").replace("no quiet hours, no quiet hours", "no quiet hours")}` }]);
    },
  }),
};
