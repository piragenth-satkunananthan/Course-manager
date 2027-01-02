// What every change tool of the Assistant shares (M5, #145, #146): the steps it can plan, and finding the one item meant.
import * as z from "zod";
import { formatDate } from "@/lib/format";
import { titleKey } from "@/server/domain/auto-change";
import type { AssignmentCreate, ASSIGNMENT_STATUSES, AssignmentUpdate } from "@/shared/schemas/assignment";
import type { AttendanceKey, AttendanceStatus } from "@/shared/schemas/attendance";
import type { Course, CourseCreate, CourseUpdate } from "@/shared/schemas/course";
import type { ExamCreate, ExamUpdate } from "@/shared/schemas/exam";
import type { OffDay, SemesterCreate, SemesterUpdate } from "@/shared/schemas/semester";
import type { SettingsUpdate } from "@/shared/schemas/settings";
import type { ClassSessionCreate, SessionChangeCreate, SessionChangeUpdate } from "@/shared/schemas/timetable";
import { type Ask, findCourse, ToolProblem } from "./tools";

export type Unversioned<T> = Omit<T, "expectedVersion">;
/** One write, with everything it needs, so a proposal can be stored and run later without the AI. */
export type Step =
  | { do: "create_assignment"; input: AssignmentCreate }
  | { do: "update_assignment"; id: string; version: number; set: Unversioned<AssignmentUpdate> }
  | { do: "set_status"; id: string; from: (typeof ASSIGNMENT_STATUSES)[number]; to: (typeof ASSIGNMENT_STATUSES)[number] }
  // #266. Taking "add_steps" back removes those steps, only while they are as they were added.
  | { do: "add_steps"; assignmentId: string; steps: { text: string; date: string | null }[] }
  | { do: "remove_steps"; ids: string[] }
  | { do: "tick_step"; id: string; from: boolean; to: boolean }
  | { do: "create_exam"; input: ExamCreate }
  | { do: "update_exam"; id: string; version: number; set: Unversioned<ExamUpdate> }
  | { do: "delete"; type: "assignment" | "exam" | "session_change"; id: string; version: number }
  | { do: "change_class"; input: SessionChangeCreate }
  | { do: "update_change"; id: string; version: number; set: Unversioned<SessionChangeUpdate> }
  | { do: "add_weekly"; courseId: string; input: ClassSessionCreate; effectiveFrom: string | null }
  | { do: "end_weekly"; id: string; version: number; until: string }
  | { do: "mark"; key: AttendanceKey; from: AttendanceStatus | null; to: AttendanceStatus | null }
  // #146. `was` holds the same fields as `set`, as they were. `unused`: an Undo of "add", only while nothing is in it.
  | { do: "create_course"; input: CourseCreate }
  | { do: "update_course"; id: string; set: CourseUpdate; was: CourseUpdate }
  | { do: "archive_course"; id: string; archive: boolean }
  | { do: "delete_course"; id: string; code: string; unused?: true }
  | { do: "nickname"; courseId: string; nickname: string; add: boolean }
  | { do: "group"; courseId: string; name: string; add: boolean }
  | { do: "update_semester"; id: string; version: number; set: Unversioned<SemesterUpdate>; was: Unversioned<SemesterUpdate> }
  | { do: "create_semester"; input: SemesterCreate; current: boolean }
  | { do: "remove_semester"; id: string; current: boolean; back: string | null } // the Undo of adding one, only while nothing is in it
  | { do: "set_current"; id: string; from: string | null }
  | { do: "off_day"; semesterId: string; kind: OffDay["kind"]; date: string; name: string | null; add: boolean }
  | { do: "create_note"; courseId: string; title: string; body: unknown }
  | { do: "update_note"; id: string; version: number; set: NoteSet; was: NoteSet }
  | { do: "delete_note"; id: string; version: number; unused?: true }
  | { do: "settings"; set: SettingsUpdate; was: SettingsUpdate }
  | { do: "read_again"; messageId: string }; // #147
type NoteSet = { title?: string; body?: unknown };
export type Planned = { step: Step; says: string };
/** The same words for a change that hasn't happened yet. */
export const beforeApply = (c: Planned) => c.says.replace(/^(Delete|Remove|Archive)d /, "$1 ").replace(/^Added /, "Add ").replace(/^Made /, "Make ").replace(/, and made it /, ", and make it ");
export type Plan = { changes: Planned[]; risky: boolean };

/** The Student must choose: shown as buttons, each sent as their next message. */
export class Choose extends ToolProblem {
  constructor(what: string, readonly choices: string[]) {
    super(`Not done: ${what} could be any of: ${choices.join("; ")}. Nothing was changed. Ask which one; the Student sees them as buttons.`);
  }
}

export type ChangeTool = { description: string; input: z.ZodType; plan: (ask: Ask, input: never) => Promise<Plan> };
export const tool = <S extends z.ZodType>(t: { description: string; input: S; plan: (ask: Ask, input: z.output<S>) => Promise<Plan> }): ChangeTool => t as unknown as ChangeTool;

export const tidy = (s: string) => titleKey(s).replaceAll(" ", "");
export const short = (d: string) => formatDate(d);
export const course = z.string().min(1).max(100).describe("The Course's code, name or nickname");
export const title = z.string().min(1).max(200).describe("The title as the app has it, or its main words");

const SMALL = new Set(["and", "of", "the", "to", "in", "for", "with"]);
/** Whether a text names this Course: its code, name, nickname, initials ("DSA") or a long word of its name. */
function names(text: string, c: Course): boolean {
  const words = titleKey(text).split(" ");
  const has = (name: string) => ` ${words.join(" ")} `.includes(` ${titleKey(name)} `);
  const inName = titleKey(c.name).split(" ").filter((w) => !SMALL.has(w));
  return tidy(text).includes(tidy(c.code)) || has(c.name) || c.nicknames.some((n) => has(n.nickname))
    || (inName.length > 1 && words.includes(inName.map((w) => w[0]).join(""))) || inName.some((w) => w.length > 3 && words.includes(w));
}
/** Whether the conversation says which of these Courses is meant: the newest message that names any of them decides. */
function saidWhich(ask: Ask, id: string, rivals: string[]): boolean {
  const said = ask.said ?? [];
  const among = ask.courses.filter((c) => c.id === id || rivals.includes(c.id));
  for (let i = said.length - 1; i >= 0; i--) {
    const named = among.filter((c) => names(said[i]!.text, c));
    if (!named.length) continue;
    if (!named.some((c) => c.id === id)) return false;
    // Several named: fine from the Student, or when this message answers "which one?" ("the first one").
    return named.length === 1 || said[i]!.role === "student" || (i === said.length - 2 && said[i]!.text.includes("?"));
  }
  return false;
}

/** The one item these words mean; asks when there are several, says so when there is none. */
export function pick<T extends { title: string; courseCode: string; courseId: string }>(ask: Ask, all: T[], said: string, c: Course | null, what: string): T {
  const pool = all.filter((x) => !c || x.courseId === c.id);
  const words = titleKey(said).split(" ");
  const exact = pool.filter((x) => tidy(x.title) === tidy(said));
  const found = exact.length ? exact : pool.filter((x) => words.every((w) => titleKey(`${x.title} ${x.courseCode}`).split(" ").some((t) => t.startsWith(w))));
  if (found.length === 1) {
    // "Move the mid" with a mid in two Courses: the AI may fill in a Course the Student never named. Then it must ask.
    const x = found[0]!;
    const bare = words.filter((w) => !titleKey(x.courseCode).split(" ").includes(w));
    const alike = all.filter((y) => y.courseId !== x.courseId && (tidy(y.title) === tidy(x.title) || (!exact.length && bare.length > 0 && bare.every((w) => titleKey(y.title).split(" ").some((t) => t.startsWith(w))))));
    if (ask.said && alike.length && !saidWhich(ask, x.courseId, alike.map((y) => y.courseId))) throw new Choose(`"${said}"`, [x, ...alike].slice(0, 6).map((y) => `${y.courseCode} ${y.title}`));
    return x;
  }
  if (found.length) throw new Choose(`"${said}"`, found.slice(0, 6).map((x) => `${x.courseCode} ${x.title}`));
  throw new ToolProblem(`Not done: no ${what} called "${said}"${c ? ` in ${c.code}` : ""}. Look it up with deadlines.`);
}
export const courseOf = (ask: Ask, said?: string) => (said ? findCourse(ask.courses, said) : null);
export const only = (changes: Planned[], risky = false): Plan => ({ changes, risky });
export const list = (set: object, names: Record<string, (v: never) => string>) =>
  Object.entries(set).filter(([, v]) => v !== undefined).map(([k, v]) => names[k]!(v as never)).join(", ");
export const orNone = (s: string | null) => s || "none";
