// A weekly timetable read from a Class File (M4, #137): the rules it must meet, and what it changes. Pure.
import { addDays, instantToLocal } from "./time";

/** One class as the file lists it (ops.v2). */
export type ListedClass = { weekday: number; start: string; end: string; location?: string; sessionGroup?: string; everyWeeks?: 1 | 2 };
/** One weekly class the app has. `effectiveFrom` and `effectiveUntil` are its first and last dates (#136). */
export type CurrentClass = {
  id: string; weekday: number; startTime: string; endTime: string; location: string | null; repeatEveryWeeks: number; sessionGroupId: string | null;
  effectiveFrom: string | null; effectiveUntil: string | null;
};

const tidy = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The Course's Session Group a file means: "A", "Group A" and "grp-a" are the same. Undefined when the Course has none like it. */
export function findGroup<T extends { name: string }>(groups: T[], name: string): T | undefined {
  const key = (s: string) => tidy(s).replace(/group|grp/g, "") || tidy(s);
  return groups.find((g) => tidy(g.name) === tidy(name)) ?? groups.find((g) => key(g.name) === key(name));
}

/** Do two of these classes meet at the same time, for the same Session Group or with one of them for everyone? */
export const hasOverlap = (classes: (Pick<ListedClass, "weekday" | "start" | "end"> & { group: string | null })[]) =>
  classes.some((a, i) => classes.slice(i + 1).some((b) => a.weekday === b.weekday && a.start < b.end && b.start < a.end && (!a.group || !b.group || a.group === b.group)));

/**
 * The first date the new timetable counts (F7): the file's, or the day after it was posted; never before the Semester
 * starts, nor on or before the last class the Student marked, so a mark never loses its class.
 */
export const startsOn = (given: string | undefined, sentAt: Date, semesterStart: string, lastMark: string | null = null) =>
  [given ?? addDays(instantToLocal(sentAt).date, 1), semesterStart, ...(lastMark ? [addDays(lastMark, 1)] : [])].sort().at(-1)!;

/**
 * What a timetable changes among the Course's classes of that kind: the ones to end the day before `from`, and the
 * listed ones to add from then. A class that is already right is left alone, so its Session Changes stay. "later" when
 * the file moves the start of a timetable that hasn't started yet to a later date: ending and adding can't say that.
 */
export function planTimetable<T extends ListedClass & { groupId: string | null }>(
  current: CurrentClass[],
  listed: T[],
  { from, given, posted, semesterEnd }: { from: string; given?: string; posted: string; semesterEnd: string },
): { end: CurrentClass[]; add: T[] } | "later" {
  const lasts = (c: CurrentClass) => !c.effectiveUntil || c.effectiveUntil >= semesterEnd;
  const same = (c: CurrentClass, n: T) =>
    c.weekday === n.weekday && c.startTime === n.start && c.endTime === n.end && c.repeatEveryWeeks === (n.everyWeeks ?? 1) && c.sessionGroupId === n.groupId &&
    (!n.location || tidy(c.location ?? "") === tidy(n.location)); // a file that names no place doesn't clear it

  // The same timetable again, without a date: it already counts, or will from the date it was first given.
  const latest = current.filter(lasts);
  if (latest.length === listed.length && listed.every((n) => latest.some((c) => same(c, n)))) {
    if (!given) return { end: [], add: [] };
    if (latest.some((c) => c.effectiveFrom && c.effectiveFrom > posted && c.effectiveFrom < given)) return "later";
  }

  const meets = current.filter((c) => (!c.effectiveUntil || c.effectiveUntil >= from) && !(c.effectiveFrom && c.effectiveUntil && c.effectiveUntil < c.effectiveFrom));
  const keep = meets.filter((c) => lasts(c) && (!c.effectiveFrom || c.effectiveFrom <= from) && listed.some((n) => same(c, n)));
  return { end: meets.filter((c) => !keep.includes(c)), add: listed.filter((n) => !keep.some((c) => same(c, n))) };
}
