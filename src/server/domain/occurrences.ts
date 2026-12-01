// Occurrences are calculated, never stored (design §3, file 22). Identity: (classSessionId, original date).
import { addDays, localToInstant, weekdayOf } from "./time";

type Kind = "lecture" | "tutorial" | "lab";
/** A Semester's off-days (M2, #44): its Holidays, and its Break Weeks by their Monday. No weekly class meets on them. */
export type OffDays = { holidays: ReadonlySet<string>; breakWeeks: ReadonlySet<string> };
export const NO_OFF_DAYS: OffDays = { holidays: new Set(), breakWeeks: new Set() };
export type SessionInput = {
  id: string; courseId: string; kind: Kind; weekday: number; startTime: string; endTime: string; location: string | null;
  semesterStart: string; semesterEnd: string; offDays: OffDays; // required, so a class built by hand can't skip the off-days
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

/** Is `date` an Occurrence of the weekly class (design M2, rules 1-4): in its Semester, on its weekday, not a Holiday, not in a Break Week. */
export function isOccurrenceDate(s: Pick<SessionInput, "weekday" | "semesterStart" | "semesterEnd" | "offDays">, date: string) {
  return (
    date >= s.semesterStart && date <= s.semesterEnd && weekdayOf(date) === s.weekday &&
    !s.offDays.holidays.has(date) && !s.offDays.breakWeeks.has(mondayOf(date))
  );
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
      // An announced move beats the general rule: it shows even if its original day later became an off-day.
      if (c.kind !== "reschedule" || c.classSessionId !== s.id || !inRange(c.newDate) || !isOccurrenceDate({ ...s, offDays: NO_OFF_DAYS }, c.originalDate!)) continue;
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

/** The class happening now gets the "Now" badge (design-system §6.2). A cancelled class never is. */
export const isHappeningNow = (o: Occurrence, now: Date) =>
  o.status !== "cancelled" && localToInstant(o.date, o.startTime) <= now && now < localToInstant(o.date, o.endTime);
