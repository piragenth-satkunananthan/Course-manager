// Validation of the AI's output before anything is applied (design §9): schema, then "every reference is real",
// then volume. Pure, so it's unit-tested (90% branch coverage target).
import * as z from "zod";
import { titleKey } from "@/server/domain/auto-change";
import { addDays, instantToLocal, weekdayOf } from "@/server/domain/time";
import { findGroup, hasOverlap, isQuoted, joinSlots, namesCourse, startsOn } from "@/server/domain/weekly-timetable";
import { CHANGE_KIND, type Operation, opsV2 } from "@/shared/schemas/ai-ops";
import { withoutZoomLinks, zoomLinksIn } from "@/shared/schemas/online-class";
import type { AiContext } from "./context";

export const MAX_OPERATIONS = 10;
export const MAX_FILE_OPERATIONS = 40; // M4 (#134): an exam timetable lists many at once
type Decision = { decision: z.infer<typeof opsV2>["messages"][number]["decision"]; reason: string };
export type Dropped = { op: Operation; reason: string; messageIds: string[] };
// Dropped because the item was already handled: not Possibly Missed.
export const SUPERSEDED = "superseded: the Student dismissed this before";
export const REPEATS = "repeats an existing item";
export const isHandled = (reason: string) => reason === REPEATS || reason === SUPERSEDED;
export type Validated =
  | { ok: false; error: string }
  | { ok: true; decisions: Map<string, Decision>; valid: Operation[]; dropped: Dropped[]; overflow: Operation[]; unknownCourses: z.infer<typeof opsV2>["unknownCourses"] };

export function validateOutput(raw: string, ctx: AiContext): Validated {
  let data: unknown;
  try {
    // #128: a Zoom link is a secret, and these texts are stored and exported plainly. Not in arrays: a file's quotes are checked against it.
    data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""), (k, v: unknown) => (typeof v === "string" && !/^\d+$/.test(k) ? withoutZoomLinks(v) : v));
  } catch (e) {
    return { ok: false, error: `not JSON: ${(e as Error).message}` };
  }
  const parsed = opsV2.safeParse(data);
  if (!parsed.success) return { ok: false, error: z.prettifyError(parsed.error) };

  const batchIds = new Set(ctx.messages.map((m) => m.id));
  const courses = new Set(ctx.courses.map((c) => c.id));
  const assignments = new Map(ctx.assignments.map((a) => [a.id, a]));
  const exams = new Map(ctx.exams.map((e) => [e.id, e]));
  // Dates are checked against the end after any valid extension in this batch (design §9, rule 1).
  const extensions = parsed.data.operations.flatMap((o) => (o.op === "extend_semester" && ctx.semester && o.semesterId === ctx.semester.id && o.newEndDate > ctx.semester.endDate ? [o.newEndDate] : []));
  const sem = ctx.semester && { ...ctx.semester, endDate: [ctx.semester.endDate, ...extensions].sort().at(-1)! };
  const isRealDate = (d: string) => new Date(`${d}T00:00Z`).getUTCDate() === Number(d.slice(8)); // "2026-11-31" isn't
  const inSemester = (d: string | null | undefined, exam = false) => !d || (isRealDate(d) && (!sem || (d >= sem.startDate && d <= (exam ? addDays(sem.endDate, 60) : sem.endDate))));
  // A weekly class is named by its original date; a rescheduled one shows on its new date with originalDate set.
  // Weeks an extension in this batch adds aren't in the context yet: there, a class is its usual weekday.
  // shortcut: extension weeks ignore off-days and repeat rules, upgrade if an extension batch ever cancels a biweekly class
  const weekday = new Map(ctx.occurrences.flatMap((o) => (o.classSessionId && o.status === "normal" ? [[o.classSessionId, weekdayOf(o.date)] as const] : [])));
  const isClass = (classSessionId: string, date: string) =>
    ctx.occurrences.some((o) => o.classSessionId === classSessionId && (o.originalDate ?? o.date) === date) ||
    (!!ctx.semester && date > ctx.semester.endDate && date <= sem!.endDate && weekday.get(classSessionId) === weekdayOf(date));
  const changes = new Map(ctx.occurrences.flatMap((o) => (o.sessionChangeId ? [[o.sessionChangeId, o] as const] : [])));
  const times = (start: string | null | undefined, end: string | null | undefined) => (start && end && end <= start ? "the end is before the start" : null);
  const same = (entityType: "assignment" | "exam", courseId: string, title: string, date: string | null | undefined) => (x: { courseId: string; title: string; date?: string | null; dueDate?: string | null }) =>
    x.courseId === courseId && titleKey(x.title) === titleKey(title) && (x.dueDate ?? x.date ?? null) === (date ?? null) && (entityType === "assignment" ? "dueDate" in x : "date" in x);

  // A Course's weekly timetable is judged as a whole (#137): two answers for one kind of class, or two classes at once,
  // mean the file is unclear, so nothing is applied for that Course.
  const groupsOf = (courseId: string) => (ctx.courses.find((c) => c.id === courseId)?.sessionGroups ?? []).map((name) => ({ name }));
  function unclear(courseId: string) {
    const mine = parsed.data!.operations.flatMap((o) => (o.op === "set_weekly_classes" && o.courseId === courseId ? [o] : []));
    if (new Set(mine.map((o) => o.kind)).size < mine.length) return "two timetables for one Course";
    const classes = mine.flatMap((o) => o.classes).map((c) => ({ ...c, group: c.sessionGroup ? (findGroup(groupsOf(courseId), c.sessionGroup)?.name ?? c.sessionGroup) : null }));
    return hasOverlap(classes) ? "two classes at the same time" : null;
  }

  // A practical may go by its theory Course's name.
  const namedBy = (courseId: string) => {
    const c = ctx.courses.find((x) => x.id === courseId)!;
    return [c, ...ctx.courses.filter((x) => x.id === c.practicalOf)];
  };

  /**
   * #128: the class a Zoom link goes on, written out as date and start (or every weekly class of the kind), or why it
   * can't go anywhere. A link with no class named goes on the Course's next class within 24 hours of the message (D10).
   * Classes count as this batch leaves them: the same message can move or cancel the class, or add it.
   */
  type LinkOp = Extract<Operation, { op: "set_online_link" }>;
  const linkTargets = new Map<LinkOp, LinkOp>();
  function linkTarget(op: LinkOp): string | LinkOp {
    if (!courses.has(op.courseId)) return "unknown Course";
    const sources = ctx.messages.filter((m) => op.sourceMessageIds.includes(m.id));
    const text = sources.map((m) => m.text).join("\n");
    const links = zoomLinksIn(text);
    if (!links.length) return "no Zoom link in the message";
    // shortcut: two links in one message ("lecture: …, tutorial: …") are left to the Student; upgrade if groups do it often.
    if (links.length > 1) return "two Zoom links in the message";
    const linked = "courseId" in ctx.linkedTo ? [ctx.linkedTo.courseId, ctx.linkedTo.practicalCourseId] : [];
    if (!linked.includes(op.courseId) && !namesCourse(withoutZoomLinks(text), namedBy(op.courseId))) return "the message names no such Course";
    const base = { op: op.op, courseId: op.courseId, sourceMessageIds: op.sourceMessageIds };
    const kind = op.kind ? { kind: op.kind } : {};
    const starts = (o: { start: string }) => !op.start || o.start === op.start;
    const classes = ctx.occurrences.filter((o) => o.courseId === op.courseId && (!op.kind || o.kind === op.kind));
    if (op.every) return classes.some((o) => o.classSessionId && starts(o)) ? { ...base, every: true, ...kind, ...(op.start ? { start: op.start } : {}) } : "no such weekly class";
    type Slot = { date: string; start: string; end: string; status: string; was?: { date: string; start: string } };
    const now = classes.map((o) =>
      parsed.data!.operations.reduce<Slot>((c, x) => {
        const to = (date = c.date, start = c.start, end = c.end): Slot => ({ date, start, end, status: "rescheduled", was: o });
        if ((x.op === "reschedule_occurrence" || x.op === "cancel_occurrence") && x.classSessionId === o.classSessionId && x.date === (o.originalDate ?? o.date))
          return x.op === "cancel_occurrence" ? { ...o, status: "cancelled" } : to(x.newDate, x.newStart, x.newEnd);
        if (x.op === "update_session_change" && x.sessionChangeId === o.sessionChangeId)
          return x.fields.kind === "cancelled" ? { ...o, status: "cancelled" } : to(x.fields.newDate, x.fields.newStart, x.fields.newEnd);
        return c;
      }, o),
    );
    const added = parsed.data!.operations.flatMap((o): Slot[] => (o.op === "add_extra_session" && o.courseId === op.courseId && (!op.kind || o.kind === op.kind) ? [{ ...o, status: "extra" }] : []));
    const all = [...now, ...added].sort((x, y) => `${x.date} ${x.start}`.localeCompare(`${y.date} ${y.start}`));
    let found: Slot | undefined;
    if (op.date) {
      let day = all.filter((o) => o.date === op.date && starts(o));
      if (!day.length) day = all.filter((o) => !!o.was && o.was.date === op.date && starts(o.was)); // named by where it was
      const on = day.filter((o) => o.status !== "cancelled");
      if (on.length > 1) return "which class is unclear";
      found = on[0] ?? day[0];
      if (!found) return "not a class in the timetable";
    } else {
      const sent = Math.max(...sources.map((m) => Date.parse(m.sentAt)));
      const at = (t: number) => Object.values(instantToLocal(new Date(t))).join(" ");
      found = all.find((o) => (starts(o) || (!!o.was && starts(o.was))) && o.status !== "cancelled" && `${o.date} ${o.end}` > at(sent) && `${o.date} ${o.start}` <= at(sent + 86_400_000));
      if (!found) return "no class in the next 24 hours";
    }
    return found.status === "cancelled" ? "the class is cancelled" : { ...base, date: found.date, start: found.start };
  }

  /** Why an operation can't be applied, or null when it can. */
  function problem(op: Operation): string | null {
    if (!op.sourceMessageIds.every((id) => batchIds.has(id))) return "source message not in this batch";
    switch (op.op) {
      case "cancel_occurrence":
        return isClass(op.classSessionId, op.date) ? null : "not a class in the timetable";
      case "reschedule_occurrence":
        if (!isClass(op.classSessionId, op.date)) return "not a class in the timetable";
        return times(op.newStart, op.newEnd) ?? (inSemester(op.newDate) ? null : "date outside the Semester");
      case "add_extra_session":
        if (!courses.has(op.courseId)) return "unknown Course";
        if (ctx.occurrences.some((o) => o.status === "extra" && o.courseId === op.courseId && o.date === op.date && o.start === op.start)) return REPEATS;
        return times(op.start, op.end) ?? (inSemester(op.date) ? null : "date outside the Semester");
      case "update_session_change": {
        const c = changes.get(op.sessionChangeId);
        if (!c) return "unknown Session Change";
        const kind = op.fields.kind ? CHANGE_KIND[op.fields.kind] : c.status === "extra" ? "extra" : c.status === "cancelled" ? "cancel" : "reschedule";
        if ((c.status === "extra") !== (kind === "extra")) return "an extra session can't become a change to a weekly class";
        if (kind === "cancel") return null;
        // The change as it would be: a cancelled one has no new date or times of its own yet.
        const had = c.status !== "cancelled";
        const date = op.fields.newDate ?? (had ? c.date : null);
        const start = op.fields.newStart ?? (had ? c.start : null);
        const end = op.fields.newEnd ?? (had ? c.end : null);
        if (!date || !start || !end) return "give the new date, start and end";
        return times(start, end) ?? (inSemester(date) ? null : "date outside the Semester");
      }
      case "remove_session_change":
        return changes.has(op.sessionChangeId) ? null : "unknown Session Change";
      case "extend_semester":
        if (!ctx.semester || op.semesterId !== ctx.semester.id) return "unknown Semester";
        return isRealDate(op.newEndDate) && op.newEndDate > ctx.semester.endDate ? null : "the Semester can only end later";
      case "set_weekly_classes": {
        if (!courses.has(op.courseId)) return "unknown Course";
        const sources = ctx.messages.filter((m) => op.sourceMessageIds.includes(m.id));
        const posted = sources.find((m) => m.file);
        if (!posted) return "a weekly timetable comes from a file"; // one message about one class must not replace the rest
        if (!op.classes.length) return "no classes";
        if (!op.classes.every((c) => isQuoted(c, namedBy(op.courseId), { text: posted.file!.text, caption: posted.text }))) return "not what the file says";
        const late = op.classes.map((c) => times(c.start, c.end)).find(Boolean);
        if (late) return late;
        if (op.classes.some((c) => c.sessionGroup && !findGroup(groupsOf(op.courseId), c.sessionGroup))) return "unknown Session Group";
        const sent = new Date(Math.max(...sources.map((m) => Date.parse(m.sentAt))));
        if (!inSemester(op.effectiveFrom) || (sem && !inSemester(startsOn(op.effectiveFrom, sent, sem.startDate)))) return "date outside the Semester";
        return unclear(op.courseId);
      }
      case "set_online_link": {
        const t = linkTarget(op);
        if (typeof t === "string") return t;
        linkTargets.set(op, t);
        return null;
      }
      case "create_assignment":
      case "create_exam": {
        if (!courses.has(op.courseId)) return "unknown Course";
        const isA = op.op === "create_assignment";
        const date = isA ? op.dueDate : op.date;
        if (!inSemester(date, !isA)) return "date outside the Semester";
        const type = isA ? "assignment" : "exam";
        if (ctx.suppressions.some((s) => s.entityType === type && s.courseId === op.courseId && titleKey(s.title) === titleKey(op.title) && s.dueDate === (date ?? null)))
          return SUPERSEDED;
        const existing = isA ? ctx.assignments : ctx.exams;
        if (existing.some(same(type, op.courseId, op.title, date))) return REPEATS;
        return null;
      }
      case "update_assignment":
      case "cancel_assignment":
        if (!assignments.has(op.assignmentId)) return "unknown Assignment";
        return op.op === "update_assignment" && !inSemester(op.fields.dueDate) ? "date outside the Semester" : null;
      case "update_exam":
      case "cancel_exam":
        if (!exams.has(op.examId)) return "unknown Exam";
        return op.op === "update_exam" && !inSemester(op.fields.date, true) ? "date outside the Semester" : null;
      default:
        return "not supported";
    }
  }

  const max = ctx.messages.some((m) => m.file) ? MAX_FILE_OPERATIONS : MAX_OPERATIONS;
  const valid: Operation[] = [];
  const dropped: Dropped[] = [];
  for (const op of parsed.data.operations) {
    const reason = problem(op);
    if (reason) dropped.push({ op, reason, messageIds: op.sourceMessageIds });
    else valid.push(op.op === "set_weekly_classes" ? { ...op, classes: joinSlots(op.classes) } : op.op === "set_online_link" ? linkTargets.get(op)! : op);
  }
  const decisions = new Map<string, Decision>(parsed.data.messages.map((m) => [m.id, { decision: m.decision, reason: m.reason }]));
  // A timetable that names a Course of the Student's, with nothing read for it (#137), is never quiet.
  const weekly = parsed.data.operations.filter((o) => o.op === "set_weekly_classes");
  const posted = ctx.messages.find((m) => m.file);
  if (weekly.length && posted && decisions.get(posted.id)?.decision !== "possibly_missed") {
    const read = new Set(weekly.flatMap((o) => (courses.has(o.courseId) ? namedBy(o.courseId).map((c) => c.id) : [])));
    const unread = ctx.courses.filter((c) => !read.has(c.id) && namesCourse(posted.file!.text, [{ code: c.code, name: "", nicknames: [] }]));
    if (unread.length) decisions.set(posted.id, { decision: "possibly_missed", reason: `${unread.map((c) => c.code).join(", ")}: not clear in the timetable` });
  }
  return {
    ok: true,
    decisions,
    valid: valid.slice(0, max),
    overflow: valid.slice(max),
    dropped,
    unknownCourses: parsed.data.unknownCourses,
  };
}
