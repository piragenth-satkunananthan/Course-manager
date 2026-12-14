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

/** Every time of day written in a text, as HH:mm. One without am or pm ("2.00", "01.30") also counts as the afternoon's. */
function timesIn(text: string) {
  const found = new Set<string>();
  const add = (h: string, m = "00", half?: string) => {
    const hour = Number(h);
    if (hour > 23 || Number(m) > 59) return;
    const hours = half ? [(hour % 12) + (half === "p" ? 12 : 0)] : hour < 12 ? [hour, hour + 12] : [hour];
    for (const x of hours) found.add(`${String(x).padStart(2, "0")}:${m}`);
  };
  const t = text.toLowerCase();
  for (const [, h, m, half] of t.matchAll(/\b(\d{1,2})[.:](\d{2})(?:\s*([ap])\.?m)?/g)) add(h!, m, half); // 08:30, 2.00 pm
  for (const [, h, half] of t.matchAll(/\b(\d{1,2})\s*([ap])\.?m/g)) add(h!, "00", half); // 2 pm
  for (const [, h] of t.matchAll(/\b(\d{1,2})(?=\s*(?:-|–|to)\s*\d{1,2}\b)/g)) add(h!); // 8 - 10
  for (const [, h, m] of t.matchAll(/\b(\d{2})(\d{2})(?=\s*(?:-|–|to|h))/g)) add(h!, m); // 0830-1030
  return found;
}
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const daysIn = (text: string) => [...text.toLowerCase().matchAll(/\b(mon|tue|wed|thu|fri|sat|sun)(?:s|nes|rs|ur)?(?:day)?s?\b/g)].map((m) => DAYS.indexOf(m[1]!) + 1);

const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** Does the text name one of these Courses: the code however it is spaced, the name or a nickname as whole words? */
export const namesCourse = (text: string, courses: { code: string; name: string; nicknames: string[] }[]) =>
  courses.some((c) => tidy(text).includes(tidy(c.code)) || [c.name, ...c.nicknames].some((n) => n.trim() && words(text).includes(words(n))));

/**
 * Does the file say this about the Course? The AI copies the file's own words for each class: they must be in the file,
 * name the Course (or its caption does, when the file never does), and agree with the day and start it gives. Models mix
 * up rows, and a wrong class is worse than none.
 */
export function isQuoted(c: { weekday: number; start: string; quote: string[] }, courses: Parameters<typeof namesCourse>[1], file: { text: string; caption: string }) {
  const text = tidy(file.text);
  if (!c.quote.every((q) => text.includes(tidy(q)))) return false;
  const said = c.quote.join(" | ");
  if (!namesCourse(said, courses) && (namesCourse(file.text, courses) || !namesCourse(file.caption, courses))) return false;
  const days = daysIn(said);
  return (!days.length || days.includes(c.weekday)) && timesIn(said).has(c.start);
}

/** One class for slots that follow each other in the same place, for the same group: a grid gives a 2-hour class an hour at a time. */
export function joinSlots<T extends ListedClass & { quote: string[] }>(classes: T[]): T[] {
  const alike = (c: T) => JSON.stringify([c.weekday, tidy(c.sessionGroup ?? ""), tidy(c.location ?? ""), c.everyWeeks ?? 1]);
  const out: T[] = [];
  for (const c of [...classes].sort((a, b) => a.start.localeCompare(b.start))) {
    const i = out.findIndex((p) => p.end === c.start && alike(p) === alike(c));
    if (i < 0) out.push(c);
    else out[i] = { ...out[i]!, end: c.end, quote: [...out[i]!.quote, ...c.quote] };
  }
  return out;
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
