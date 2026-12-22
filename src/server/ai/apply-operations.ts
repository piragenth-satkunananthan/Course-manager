// Applies validated AI operations (design §9, file 64a), inside the caller's transaction: each through writeEntity
// (actor ai, setAt = its source message's sent time), then an Auto Change with its summary, risk and sources.
// A write that changes nothing makes no Auto Change. Shared by the worker and Unknown Course resolution (#14).
import { withDefaultDueTime } from "@/server/domain/defaults";
import { getPrefs } from "@/server/data/settings";
import { and, eq, inArray, isNull, max } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { assignment, attendance, autoChange, autoChangeSource, classSession, course, entityVersion, exam, onlineLinkChange, semester, sessionChange, sessionGroup } from "@/server/db/schema";
import { riskOf } from "@/server/domain/auto-change";
import { teachingWeekOf } from "@/server/domain/occurrences";
import { addDays, instantToLocal, weekdayOf } from "@/server/domain/time";
import { findGroup, planTimetable, startsOn } from "@/server/domain/weekly-timetable";
import { formatDate, WEEKDAYS } from "@/lib/format";
import { offDaysBySemester } from "@/server/data/off-days";
import { activeChangeFor, assertOccurrence, checkSessionChange } from "@/server/data/timetable";
import { applyAiLink, type LinkWrite } from "@/server/data/online-classes";
import { type EntityType, snapshot, writeEntity } from "@/server/data/write-entity";
import { AppError, invalid, notFound } from "@/server/http/errors";
import { CHANGE_KIND, type Operation } from "@/shared/schemas/ai-ops";

type When = { date: string | null; time: string | null };
const when = (d: string | null | undefined, t: string | null | undefined): string => (d ? `${formatDate(d)}${t ? `, ${t}` : ""}` : "date TBA");
type Base = { studentId: string; actor: "ai"; setAt: string };
/** What one write did, for its Auto Change; null when it changed nothing. */
type Done = {
  entityType: EntityType | "online_link"; row: { id: string; version: number }; kind: "create" | "update" | "delete"; summary: string; risk: "normal" | "moved_later" | "cancelled" | "timetable";
  linkUndo?: LinkWrite["undo"]; // #128: a Zoom link is not versioned; its Undo keeps what it replaced here
} | null;
const noDto = async () => null;

type AssessmentOp = Extract<Operation, { op: "create_assignment" | "update_assignment" | "cancel_assignment" | "create_exam" | "update_exam" | "cancel_exam" }>;
const isAssessmentOp = (op: Operation): op is AssessmentOp => /_(assignment|exam)$/.test(op.op);

async function applyAssessment(tx: Tx, base: Base, op: AssessmentOp): Promise<Done> {
  const isA = op.op.endsWith("_assignment");
  const entityType = isA ? ("assignment" as const) : ("exam" as const);
  const table = isA ? assignment : exam;
  const dateOf = (r: Record<string, unknown>): When => ({ date: (isA ? r.dueDate : r.date) as string | null, time: (isA ? r.dueTime : r.startTime) as string | null });

  let result: { row: Record<string, unknown> & { id: string; version: number }; noChange: boolean };
  let before: Record<string, unknown> | null = null;
  let kind: "create" | "update" | "delete";
  if (op.op === "create_assignment" || op.op === "create_exam") {
    const fields = Object.fromEntries(Object.entries(op).filter(([k]) => k !== "op" && k !== "sourceMessageIds"));
    // An announced Assignment with no time gets the Student's default due time (#83), like one added by hand.
    const proposed = isA ? withDefaultDueTime(fields, (await getPrefs(base.studentId)).dueTime) : fields;
    kind = "create";
    result = await writeEntity(tx, { ...base, entityType, op: "create", proposed });
  } else {
    const entityId = "assignmentId" in op ? op.assignmentId : op.examId;
    const [row] = await tx.select().from(table).where(and(eq(table.studentId, base.studentId), eq(table.id, entityId)));
    before = row ? snapshot(entityType, row) : null;
    kind = op.op.startsWith("cancel") ? "delete" : "update";
    result =
      kind === "delete"
        ? await writeEntity(tx, { ...base, entityType, op: "delete", entityId, toDto: noDto })
        : await writeEntity(tx, { ...base, entityType, op: "update", entityId, proposed: (op as { fields: Record<string, unknown> }).fields, toDto: noDto });
  }
  if (result.noChange) return null; // a repeat or an older message: nothing to log or undo

  const after = snapshot(entityType, result.row);
  const title = String(after.title);
  const b = before && dateOf(before);
  const n = dateOf(after);
  const summary =
    kind === "create"
      ? `${title}: ${isA ? "due" : "on"} ${when(n.date, n.time)}`
      : kind === "delete"
        ? `${title} cancelled`
        : b && (b.date !== n.date || b.time !== n.time)
          ? `${title}: ${when(b.date, b.time)} → ${when(n.date, n.time)}`
          : `${title} updated`;
  return { entityType, row: result.row, kind, summary, risk: riskOf(kind, b, n) };
}

// ---- The timetable and the Semester (#16) ----

type ChangeRow = typeof sessionChange.$inferSelect;
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);

/** "CS2010 lecture Tue 24 Nov" and the like, for the Auto Change summary. */
async function describe(tx: Tx, studentId: string, c: { courseId: string; classSessionId: string | null; sessionKind: string | null }) {
  const [co] = await tx.select({ code: course.code }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, c.courseId)));
  const [s] = c.classSessionId ? await tx.select({ kind: classSession.kind }).from(classSession).where(and(eq(classSession.studentId, studentId), eq(classSession.id, c.classSessionId))) : [];
  return `${co?.code ?? "Class"} ${s?.kind ?? c.sessionKind ?? "class"}`;
}

/** The summary and risk of a Session Change as it is after the write. Cancelling a class, or an extra one, is risky (U3). */
async function sessionSummary(tx: Tx, studentId: string, row: ChangeRow, removed: boolean): Promise<{ summary: string; risk: "normal" | "cancelled" }> {
  const what = await describe(tx, studentId, row);
  const at = `${formatDate(row.newDate ?? row.originalDate!)}, ${hhmm(row.newStartTime)}–${hhmm(row.newEndTime)}${row.newLocation ? `, ${row.newLocation}` : ""}`;
  if (row.kind === "extra") return removed ? { summary: `Extra ${what} ${formatDate(row.newDate!)} cancelled`, risk: "cancelled" } : { summary: `Extra ${what} ${at}`, risk: "normal" };
  if (removed) return { summary: `${what} ${formatDate(row.originalDate!)} is back on`, risk: "normal" };
  if (row.kind === "cancel") return { summary: `${what} ${formatDate(row.originalDate!)} cancelled`, risk: "cancelled" };
  return { summary: `${what} ${formatDate(row.originalDate!)} → ${at}`, risk: "normal" };
}

type WeeklyOp = Extract<Operation, { op: "set_weekly_classes" }>;

/**
 * A Class File's weekly timetable (M4, #137), for one kind of class of one Course: classes that change are ended the day
 * before it counts, and the new ones added from then. Each is its own write and Auto Change, so Undo all puts every one
 * back. Nothing is edited in place or deleted: Attendance hangs off the old class.
 */
async function applyWeeklyClasses(tx: Tx, base: Base, op: WeeklyOp): Promise<NonNullable<Done>[]> {
  const { studentId } = base;
  const [c] = await tx
    .select({ code: course.code, semesterId: course.semesterId, start: semester.startDate, end: semester.endDate })
    .from(course)
    .innerJoin(semester, eq(semester.id, course.semesterId))
    .where(and(eq(course.studentId, studentId), eq(course.id, op.courseId)));
  if (!c) throw notFound("Course");
  const rows = await tx.select().from(classSession).where(and(eq(classSession.studentId, studentId), eq(classSession.courseId, op.courseId), eq(classSession.kind, op.kind), isNull(classSession.deletedAt)));
  // "Most recently sent wins": classes set by a later message, or by the Student since, stay.
  if (rows.some((r) => Object.values(r.fieldSetAt).some((t) => Date.parse(t) >= Date.parse(base.setAt)))) return [];

  const groups = await tx.select({ id: sessionGroup.id, name: sessionGroup.name }).from(sessionGroup).where(and(eq(sessionGroup.studentId, studentId), eq(sessionGroup.courseId, op.courseId)));
  const listed = op.classes.map((n) => {
    const g = n.sessionGroup ? findGroup(groups, n.sessionGroup) : undefined;
    if (n.sessionGroup && !g) throw invalid("sessionGroup", "This Course has no such Session Group");
    return { ...n, groupId: g?.id ?? null };
  });
  const ids = rows.map((r) => r.id);
  const [mark] = ids.length ? await tx.select({ last: max(attendance.occurrenceDate) }).from(attendance).where(and(eq(attendance.studentId, studentId), inArray(attendance.classSessionId, ids))) : [];
  const sent = new Date(base.setAt);
  const from = startsOn(op.effectiveFrom, sent, c.start, mark?.last);
  if (from > c.end) throw invalid("effectiveFrom", "Choose a date inside the Semester");
  const current = rows.map((r) => ({ ...r, startTime: hhmm(r.startTime)!, endTime: hhmm(r.endTime)! }));
  const plan = planTimetable(current, listed, { from, given: op.effectiveFrom, posted: instantToLocal(sent).date, semesterEnd: c.end });
  if (plan === "later") throw invalid("effectiveFrom", "This timetable was already due to start earlier");

  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const describeClass = (x: { weekday: number; startTime: string; endTime: string; sessionGroupId: string | null }) =>
    `${c.code} ${op.kind}${x.sessionGroupId ? ` (${groupName.get(x.sessionGroupId)})` : ""} ${WEEKDAYS[x.weekday - 1]!.slice(0, 3)} ${x.startTime}–${x.endTime}`;
  const done: NonNullable<Done>[] = [];
  const until = addDays(from, -1);
  for (const old of plan.end) {
    const r = await writeEntity(tx, { ...base, entityType: "class_session", op: "update", entityId: old.id, proposed: { effectiveUntil: until }, toDto: noDto });
    const met = until >= (old.effectiveFrom ?? c.start);
    done.push({ entityType: "class_session", row: r.row, kind: "update", summary: `${describeClass(old)} ${met ? `ends ${formatDate(until)}` : "replaced"}`, risk: "timetable" });
  }
  const semesterly = { semesterStart: c.start, semesterEnd: c.end, offDays: (await offDaysBySemester(tx, studentId, [c.semesterId]))(c.semesterId) };
  for (const n of plan.add) {
    const fields = { weekday: n.weekday, startTime: n.start, endTime: n.end, sessionGroupId: n.groupId };
    // shortcut: a class every 2 weeks starts in its first week after `from`; the file's own week letters aren't read.
    let first = addDays(from, (n.weekday - weekdayOf(from) + 7) % 7);
    while (first <= c.end && !teachingWeekOf(semesterly, first)) first = addDays(first, 7);
    const startsWeek = n.everyWeeks === 2 && (teachingWeekOf(semesterly, first) ?? 1) % 2 === 0 ? 2 : 1;
    const r = await writeEntity(tx, {
      ...base, entityType: "class_session", op: "create",
      proposed: { courseId: op.courseId, kind: op.kind, ...fields, location: n.location, repeatEveryWeeks: n.everyWeeks ?? 1, startsWeek, effectiveFrom: from === c.start ? null : from },
    });
    done.push({
      entityType: "class_session", row: r.row, kind: "create", risk: "timetable",
      summary: `${describeClass(fields)}${n.location ? `, ${n.location}` : ""}${n.everyWeeks === 2 ? ", every 2 weeks" : ""}${from === c.start ? "" : `, from ${formatDate(from)}`}`,
    });
  }
  return done;
}

type LinkOp = Extract<Operation, { op: "set_online_link" }>;

/** #128: each class or weekly class whose Zoom link changed is its own Auto Change. */
async function applyLink(tx: Tx, base: Base, op: LinkOp): Promise<NonNullable<Done>[]> {
  return (await applyAiLink(tx, base.studentId, op, base.setAt)).map((w) => ({
    entityType: "online_link", row: { id: w.entityId, version: 0 /* not versioned */ }, kind: w.undo.beforeEnc ? "update" : "create", summary: w.summary, risk: "normal", linkUndo: w.undo,
  }));
}

type TimetableOp = Exclude<Operation, AssessmentOp | WeeklyOp | LinkOp>;

async function applyTimetable(tx: Tx, base: Base, op: TimetableOp): Promise<Done> {
  const { studentId } = base;
  if (op.op === "extend_semester") {
    const [s] = await tx.select({ endDate: semester.endDate }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, op.semesterId)));
    const r = await writeEntity(tx, { ...base, entityType: "semester", op: "update", entityId: op.semesterId, proposed: { endDate: op.newEndDate }, toDto: noDto });
    if (r.noChange) return null;
    return { entityType: "semester", row: r.row, kind: "update", summary: `Semester ends ${formatDate(s!.endDate)} → ${formatDate(op.newEndDate)}`, risk: "normal" };
  }

  // Each occurrence has at most one active change: naming the occurrence again updates it, never duplicates it (§9).
  let existing: ChangeRow | undefined;
  let kind: "create" | "update" | "delete";
  let r: { row: Record<string, unknown> & { id: string; version: number }; noChange: boolean };
  const change = (id: string) => tx.select().from(sessionChange).where(and(eq(sessionChange.studentId, studentId), eq(sessionChange.id, id))).then((x) => x[0]);
  switch (op.op) {
    case "cancel_occurrence":
    case "reschedule_occurrence": {
      existing = await activeChangeFor(tx, studentId, op.classSessionId, op.date);
      const fields =
        op.op === "cancel_occurrence"
          ? { kind: "cancel", newDate: null, newStartTime: null, newEndTime: null, newLocation: null }
          : { kind: "reschedule", newDate: op.newDate, newStartTime: op.newStart, newEndTime: op.newEnd, ...(op.newLocation ? { newLocation: op.newLocation } : {}) };
      if (existing) {
        kind = "update";
        r = await writeEntity(tx, { ...base, entityType: "session_change", op: "update", entityId: existing.id, proposed: fields, toDto: noDto });
      } else {
        const s = await assertOccurrence(tx, studentId, op.classSessionId, op.date); // deleted since validation, or ended before a week this batch added (#136)
        kind = "create";
        r = await writeEntity(tx, { ...base, entityType: "session_change", op: "create", proposed: { courseId: s.courseId, classSessionId: op.classSessionId, originalDate: op.date, ...fields } });
      }
      break;
    }
    case "add_extra_session":
      kind = "create";
      r = await writeEntity(tx, {
        ...base, entityType: "session_change", op: "create",
        proposed: { courseId: op.courseId, kind: "extra", sessionKind: op.kind, newDate: op.date, newStartTime: op.start, newEndTime: op.end, newLocation: op.location },
      });
      break;
    case "update_session_change": {
      const f = op.fields;
      kind = "update";
      // A change turned into a cancellation drops its new date and times, as cancel_occurrence does.
      const cancel = f.kind === "cancelled" ? { newDate: null, newStartTime: null, newEndTime: null, newLocation: null } : {};
      const proposed = { kind: f.kind && CHANGE_KIND[f.kind], newDate: f.newDate, newStartTime: f.newStart, newEndTime: f.newEnd, newLocation: f.newLocation, ...cancel };
      r = await writeEntity(tx, { ...base, entityType: "session_change", op: "update", entityId: op.sessionChangeId, proposed: Object.fromEntries(Object.entries(proposed).filter(([, v]) => v !== undefined)), toDto: noDto });
      break;
    }
    case "remove_session_change":
      kind = "delete";
      r = await writeEntity(tx, { ...base, entityType: "session_change", op: "delete", entityId: op.sessionChangeId, toDto: noDto });
      break;
  }
  if (r.noChange) return null;
  if (kind !== "delete") await checkSessionChange(tx, studentId, r.row); // validation should have caught it; this keeps the rows sound
  const row = await change(r.row.id);
  // Re-cancelling a rescheduled class is a cancellation; moving a cancelled one back is not.
  const { summary, risk } = await sessionSummary(tx, studentId, row!, kind === "delete");
  return { entityType: "session_change", row: r.row, kind, summary, risk };
}

export async function applyOperations(
  tx: Tx,
  a: { studentId: string; batchId: string; operations: Operation[]; sentAt: Map<string, Date>; modelId: string; promptVersion: string },
) {
  let applied = 0;
  const failed: string[] = []; // source messages of operations that couldn't be applied: the caller flags them Possibly Missed
  // Extensions first, so a change in the new weeks passes the Semester check (validation already allowed it); Zoom links
  // last, so a link for an extra class finds the class the same batch adds (#128).
  const rank = (o: Operation) => (o.op === "extend_semester" ? 0 : o.op === "set_online_link" ? 2 : 1);
  // The message's time decides "most recently sent wins"; for several sources, the latest.
  const sent = (op: Operation) =>
    Math.max(
      ...op.sourceMessageIds.map((id) => {
        const t = a.sentAt.get(id);
        if (!t) throw new Error("operation source isn't in the batch"); // validation drops these; never write with a 1970 time
        return +t;
      }),
    );
  // Zoom links in the order they were sent, whatever order the AI lists them in.
  const ordered = [...a.operations].sort((x, y) => rank(x) - rank(y) || (rank(x) === 2 ? sent(x) - sent(y) : 0));
  for (const op of ordered) {
    const setAt = new Date(sent(op)).toISOString();
    const base = { studentId: a.studentId, actor: "ai" as const, setAt };
    // Each operation in its own savepoint: one that breaks a rule validation couldn't see (a field kept by "most
    // recently sent wins", a row gone meanwhile) is dropped alone, never the whole batch (design §9, rule 1).
    let all: Done[];
    try {
      all = await tx.transaction(async (sp) =>
        op.op === "set_weekly_classes"
          ? applyWeeklyClasses(sp, base, op)
          : op.op === "set_online_link"
            ? applyLink(sp, base, op)
            : [await (isAssessmentOp(op) ? applyAssessment(sp, base, op) : applyTimetable(sp, base, op))],
      );
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      failed.push(...op.sourceMessageIds);
      continue;
    }
    for (const done of all) {
      if (!done) continue;

      // A link has no version: its place in the batch stands in, so an Undo of the batch takes the newest first.
      const [change] = await tx
        .insert(autoChange)
        .values({ studentId: a.studentId, batchId: a.batchId, entityType: done.entityType, entityId: done.row.id, op: done.kind, afterVersion: done.linkUndo ? applied : done.row.version, summary: done.summary, risk: done.risk, modelId: a.modelId, promptVersion: a.promptVersion })
        .returning({ id: autoChange.id });
      await tx.insert(autoChangeSource).values(op.sourceMessageIds.map((inboxMessageId) => ({ autoChangeId: change!.id, inboxMessageId })));
      if (done.linkUndo) await tx.insert(onlineLinkChange).values({ autoChangeId: change!.id, ...done.linkUndo });
      else await tx
        .update(entityVersion)
        .set({ autoChangeId: change!.id })
        .where(and(eq(entityVersion.studentId, a.studentId), eq(entityVersion.entityType, done.entityType), eq(entityVersion.entityId, done.row.id), eq(entityVersion.version, done.row.version)));
      applied++;
    }
  }
  return { applied, failed };
}
