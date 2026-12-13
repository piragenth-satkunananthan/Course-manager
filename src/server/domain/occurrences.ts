// Occurrences are calculated, never stored (design §3, file 22). Identity: (classSessionId, original date).
import { addDays, localToInstant, weekdayOf } from "./time";

type Kind = "lecture" | "tutorial" | "lab";
/** A Semester's off-days (M2, #44): its Holidays, and its Break Weeks by their Monday. No weekly class meets on them. */
export type OffDays = { holidays: ReadonlySet<string>; breakWeeks: ReadonlySet<string> };
export const NO_OFF_DAYS: OffDays = { holidays: new Set(), breakWeeks: new Set() };
export type SessionInput = {
  id: string; courseId: string; kind: Kind; weekday: number; startTime: string; endTime: string; location: string | null;
  semesterStart: string; semesterEnd: string; offDays: OffDays; // required, so a class built by hand can't skip the off-days
  repeatEveryWeeks: number; startsWeek: number; // #46: 1 or 2, and 1-30; required for the same reason
  effectiveFrom: string | null; effectiveUntil: string | null; // #136: the first and last date it meets, if not the Semester's
};
export type ChangeInput = {
  id: string; version: number; courseId: string; classSessionId: string | null; kind: "cancel" | "reschedule" | "extra";
  sessionKind: Kind | null; originalDate: string | null; newDate: string | null; newStartTime: string | null; newEndTime: string | null; newLocation: string | null;
};
export type Occurrence = {
  classSessionId: string | null; courseId: string; kind: Kind; date: string; startTime: string; endTime: string; location: string | null;
  status: "normal" | "cancelled" | "rescheduled" | "extra";
  originalDate: string | null; originalStartTime: string | null; // where a rescheduled class was moved from
  sessionChangeId: string | null; sessionChangeVersion: number | null;
};

/** The Monday of the Monday-to-Sunday week a date is in. */
export const mondayOf = (date: string) => addDays(date, 1 - weekdayOf(date));

type Semesterly = Pick<SessionInput, "semesterStart" | "semesterEnd" | "offDays">;

/**
 * The Teaching Week a date is in (M2, #46): the Semester's Monday-to-Sunday weeks numbered from 1, where a week counts
 * if any of its days is in the Semester. Break Weeks have no number, so the count carries on after a break (U25).
 * Null in a Break Week or outside the Semester.
 */
export function teachingWeekOf(s: Semesterly, date: string): number | null {
  const week = mondayOf(date);
  if (addDays(week, 6) < s.semesterStart || week > s.semesterEnd || s.offDays.breakWeeks.has(week)) return null;
  let n = 0;
  for (let m = mondayOf(s.semesterStart); m <= week; m = addDays(m, 7)) if (!s.offDays.breakWeeks.has(m)) n++;
  return n;
}

/** Is `date` within the weekly class's own first and last dates (#136)? */
const inEffect = (s: Pick<SessionInput, "effectiveFrom" | "effectiveUntil">, date: string) =>
  (!s.effectiveFrom || date >= s.effectiveFrom) && (!s.effectiveUntil || date <= s.effectiveUntil);

/**
 * Is `date` an Occurrence of the weekly class (design M2, rules 1-6): in its Semester and its own dates (#136), on its
 * weekday, not a Holiday, not in a Break Week, and in one of its Teaching Weeks (every week or every 2 weeks, from week N).
 */
export function isOccurrenceDate(s: Pick<SessionInput, "weekday" | "repeatEveryWeeks" | "startsWeek" | "effectiveFrom" | "effectiveUntil"> & Semesterly, date: string) {
  if (!inEffect(s, date)) return false;
  if (date < s.semesterStart || date > s.semesterEnd || weekdayOf(date) !== s.weekday) return false;
  if (s.offDays.holidays.has(date) || s.offDays.breakWeeks.has(mondayOf(date))) return false;
  const every = s.repeatEveryWeeks, from = s.startsWeek;
  if (every === 1 && from === 1) return true;
  const w = teachingWeekOf(s, date)!;
  return w >= from && (w - from) % every === 0;
}

/** Every Occurrence in [from, to] (local dates), with active Session Changes applied. Off-days hide weekly classes, not changes. */
export function expandOccurrences(sessions: SessionInput[], changes: ChangeInput[], range: { from: string; to: string }): Occurrence[] {
  const inRange = (d: string | null): d is string => !!d && d >= range.from && d <= range.to;
  const changeFor = new Map(changes.filter((c) => c.kind !== "extra").map((c) => [`${c.classSessionId}|${c.originalDate}`, c]));
  const out: Occurrence[] = [];
  const base = (s: SessionInput, date: string, c?: ChangeInput) => ({
    classSessionId: s.id, courseId: s.courseId, kind: s.kind, date, startTime: s.startTime, endTime: s.endTime, location: s.location,
    originalDate: null, originalStartTime: null, sessionChangeId: c?.id ?? null, sessionChangeVersion: c?.version ?? null,
  });

  for (const s of sessions) {
    // Originals in range: normal or cancelled (a cancel on a later off-day is hidden, not deleted). Rescheduled ones go on their new date below.
    for (let d = range.from > s.semesterStart ? range.from : s.semesterStart; d <= range.to && d <= s.semesterEnd; d = addDays(d, 1)) {
      if (!isOccurrenceDate(s, d)) continue;
      const c = changeFor.get(`${s.id}|${d}`);
      if (!c) out.push({ ...base(s, d), status: "normal" });
      else if (c.kind === "cancel") out.push({ ...base(s, d, c), status: "cancelled" });
    }
    for (const c of changes) {
      // An announced move beats the general rule: it shows even if its original day later became an off-day or a week
      // the class no longer meets (only the M1 check: in the Semester, on its weekday).
      const m1 = { ...s, offDays: NO_OFF_DAYS, repeatEveryWeeks: 1, startsWeek: 1, effectiveFrom: null, effectiveUntil: null };
      if (c.kind !== "reschedule" || c.classSessionId !== s.id || !inRange(c.newDate) || !isOccurrenceDate(m1, c.originalDate!)) continue;
      if (!inEffect(s, c.originalDate!) && !inEffect(s, c.newDate)) continue; // #136: one held early, before the class ended, keeps its mark
      out.push({
        ...base(s, c.newDate, c), status: "rescheduled", startTime: c.newStartTime ?? s.startTime, endTime: c.newEndTime ?? s.endTime,
        location: c.newLocation ?? s.location, originalDate: c.originalDate, originalStartTime: s.startTime,
      });
    }
  }
  for (const c of changes) {
    if (c.kind !== "extra" || !inRange(c.newDate)) continue;
    out.push({
      classSessionId: null, courseId: c.courseId, kind: c.sessionKind ?? "lecture", date: c.newDate, startTime: c.newStartTime!, endTime: c.newEndTime!,
      location: c.newLocation, status: "extra", originalDate: null, originalStartTime: null, sessionChangeId: c.id, sessionChangeVersion: c.version,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
}

/** A class can be marked once it has started (#50): not cancelled, and its start (the new one if moved) is past. */
export const canMark = (o: Pick<Occurrence, "status" | "date" | "startTime">, now: Date) => o.status !== "cancelled" && localToInstant(o.date, o.startTime) <= now;

/** The class happening now gets the "Now" badge (design-system §6.2). A cancelled class never is. */
export const isHappeningNow = (o: Occurrence, now: Date) =>
  o.status !== "cancelled" && localToInstant(o.date, o.startTime) <= now && now < localToInstant(o.date, o.endTime);
