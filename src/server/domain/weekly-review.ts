// The weekly review (#268). The app counts and lists everything here; the AI only writes the sentences on top, and they
// are used only when every date, number, Course and title in them is in the same data (checkSentences).
import { formatDate, formatTime, plural, WEEKDAYS } from "@/lib/format";
import type { TimeFormat, WeeklyReviewSettings } from "@/shared/schemas/settings";
import { inQuietHours, type NotifyPrefs } from "./reminders";
import { addDays, instantToLocal, localToInstant, weekdayOf } from "./time";

/** What happened in the 7 days to `today`, and what comes in the 7 after it. Dates are local, "YYYY-MM-DD". */
export type WeekData = {
  today: string;
  submitted: { course: string; title: string; date: string }[];
  late: { course: string; title: string; date: string }[];
  missed: { course: string; kind: string; date: string }[];
  unmarked: number;
  whatsapp: string[];
  due: { course: string; title: string; type: "Assignment" | "Exam"; date: string; time: string | null }[];
  classes: { course: string; kind: string; change: "cancelled" | "moved" | "extra"; date: string; time: string; from: string | null }[];
  daysOff: { kind: "Holiday" | "Break Week"; name: string | null; date: string }[];
  attendance: { course: string; rate: number | null; min: number; canMiss: number }[];
  possiblyMissed: number;
};
export type Review = { sentences: string | null; sections: { title: string; lines: string[] }[] };

const LATE_HOURS = 12; // a worker that was down sends it until then; after that the next one is soon enough
/** The day whose review should go out now, or null. Never in quiet hours: it waits for their end. */
export function reviewDue(now: Date, prefs: WeeklyReviewSettings, quiet: Pick<NotifyPrefs, "quietStart" | "quietEnd">): { day: string; since: number } | null {
  const local = instantToLocal(now);
  if (!prefs.on || inQuietHours(local.time, quiet)) return null;
  const back = (weekdayOf(local.date) - prefs.day + 7) % 7;
  for (const days of [back, back + 7]) { // on its day but before its time, the last one was a week ago: too old
    const day = addDays(local.date, -days);
    const since = +now - +localToInstant(day, prefs.time);
    if (since >= 0) return since < LATE_HOURS * 3_600_000 ? { day, since } : null;
  }
  return null;
}

/** Days with two or more Deadlines. */
const busyDays = (d: WeekData) => [...Map.groupBy(d.due, (x) => x.date)].filter(([, x]) => x.length > 1).map(([date, x]) => ({ date, count: x.length }));

/** The lists under the sentences; null when there is nothing to say. */
export function reviewSections(d: WeekData, tf: TimeFormat = "24h"): Review["sections"] | null {
  const busy = busyDays(d);
  if (![d.submitted, d.late, d.missed, d.whatsapp, d.due, d.classes, d.daysOff, d.attendance].some((x) => x.length) && !d.possiblyMissed) return null;
  const shown = d.whatsapp.slice(0, 10);
  const last = [
    ...d.submitted.map((x) => `Submitted: ${x.course} · ${x.title}`),
    ...d.late.map((x) => `Not submitted: ${x.course} · ${x.title}, was due ${formatDate(x.date)}`),
    ...d.missed.map((x) => `Missed: ${x.course} ${x.kind} on ${formatDate(x.date)}`),
    ...(d.unmarked ? [`${plural(d.unmarked, "class", "classes")} without an Attendance mark`] : []),
    ...shown.map((x) => `From WhatsApp: ${x}`),
    ...(d.whatsapp.length > shown.length ? [`And ${plural(d.whatsapp.length - shown.length, "more change")} from WhatsApp`] : []),
  ];
  const next = [
    ...d.due.map((x) => `${x.type}: ${x.course} · ${x.title}, ${formatDate(x.date)}${x.time ? `, ${formatTime(x.time, tf)}` : ""}`),
    ...d.classes.map((x) =>
      x.change === "cancelled" ? `Cancelled: ${x.course} ${x.kind} on ${formatDate(x.date)}`
      : x.change === "moved" ? `Moved: ${x.course} ${x.kind}${x.from && x.from !== x.date ? ` from ${formatDate(x.from)}` : ""} to ${formatDate(x.date)}, ${formatTime(x.time, tf)}`
      : `Extra: ${x.course} ${x.kind} on ${formatDate(x.date)}, ${formatTime(x.time, tf)}`),
    ...d.daysOff.map((x) => `${x.kind}${x.name ? ` (${x.name})` : ""}: ${formatDate(x.date)}`),
  ];
  const attention = [
    ...d.attendance.map((x) => `${x.course} attendance: ${x.rate === null ? "no marks yet" : `${x.rate}%`} (min ${x.min}%). ${x.canMiss < 0 ? `You can't reach ${x.min}% any more` : x.canMiss === 0 ? "You can't miss any more classes" : `You can miss ${plural(x.canMiss, "more class", "more classes")}`}`),
    ...(d.possiblyMissed ? [`${plural(d.possiblyMissed, "message")} from WhatsApp to check (Possibly Missed)`] : []),
    ...busy.map((x) => `${x.count} Deadlines on ${formatDate(x.date)}`),
  ];
  return [{ title: "Last week", lines: last }, { title: "Next 7 days", lines: next }, { title: "Needs attention", lines: attention }].filter((s) => s.lines.length);
}

/** What the AI gets (W6): Course codes, titles, dates and counts. Of WhatsApp only how many changes there were. */
export function reviewFacts(d: WeekData) {
  const on = <T extends { date: string }>(xs: T[]) => xs.map((x) => ({ ...x, date: formatDate(x.date) }));
  return {
    lastWeek: { submitted: on(d.submitted), notSubmittedAndLate: on(d.late), missedClasses: on(d.missed), classesWithoutAttendanceMark: d.unmarked, changesFromWhatsApp: d.whatsapp.length },
    next7Days: { due: on(d.due), changedClasses: on(d.classes).map((x) => ({ ...x, from: x.from && formatDate(x.from) })), daysOff: on(d.daysOff) },
    attention: { attendance: d.attendance, messagesToCheck: d.possiblyMissed, daysWithSeveralDeadlines: on(busyDays(d)) },
  };
}

const MONTHS = ["Jan(?:uary)?", "Feb(?:ruary)?", "Mar(?:ch)?", "Apr(?:il)?", "May", "June?", "July?", "Aug(?:ust)?", "Sept?(?:ember)?", "Oct(?:ober)?", "Nov(?:ember)?", "Dec(?:ember)?"];
const DAY = "(?:Mon|Tue|Tues|Wed|Wednes|Thu|Thur|Thurs|Fri|Sat|Satur|Sun)(?:day)?";
const DATE = new RegExp(`(?:\\b(${DAY}),? )?\\b(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS.join("|")})\\b(?: \\d{4})?`, "g");
const NUMBER = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** Names the app and its screens have: allowed with a capital in the middle of a sentence. */
const OURS = new Set(["Assignment", "Assignments", "Exam", "Exams", "Deadline", "Deadlines", "Course", "Courses", "Lecture", "Lectures", "Lab", "Labs", "Tutorial", "Tutorials", "Attendance", "Holiday", "Break", "Week", "WhatsApp", "Possibly", "Missed", "I"]);

/**
 * Null when the AI's sentences say nothing the data doesn't; otherwise what is wrong, for its second try. It looks at
 * names, dates, times and numbers, and that a date belongs to the title or Course named in the same sentence.
 */
export function checkSentences(text: string, d: WeekData): string | null {
  const items = [
    ...d.submitted.map((x) => ({ ...x, dates: [x.date] })), ...d.late.map((x) => ({ ...x, dates: [x.date] })), ...d.due.map((x) => ({ ...x, dates: [x.date] })),
    ...d.missed.map((x) => ({ course: x.course, title: null, dates: [x.date] })), ...d.classes.map((x) => ({ course: x.course, title: null, dates: [x.date, ...(x.from ? [x.from] : [])] })),
    ...d.attendance.map((x) => ({ course: x.course, title: null, dates: [] })),
  ];
  const everyDate = [...items.flatMap((x) => x.dates), ...d.daysOff.map((x) => x.date)];
  const times = new Set([...d.due, ...d.classes].flatMap((x) => (x.time ? [x.time, formatTime(x.time, "12h")] : [])).map((t) => t.toLowerCase().replace(/\s/g, "")));
  const counts = new Set([
    7, d.submitted.length, d.late.length, d.missed.length, d.unmarked, d.whatsapp.length, d.due.length, d.due.filter((x) => x.type === "Exam").length, d.due.filter((x) => x.type === "Assignment").length,
    d.classes.length, ...(["cancelled", "moved", "extra"] as const).map((k) => d.classes.filter((x) => x.change === k).length), d.daysOff.length, d.possiblyMissed, ...busyDays(d).map((x) => x.count), ...d.attendance.flatMap((x) => [x.min, x.canMiss, ...(x.rate === null ? [] : [x.rate])]),
  ]);
  // Known names become one private character each, so a full stop or a number inside a title doesn't count as the AI's own.
  const names = [...new Set([...items.map((x) => x.title), ...items.map((x) => x.course), ...d.daysOff.map((x) => x.name)].filter((x): x is string => !!x))].sort((a, b) => b.length - a.length);
  const mark = (i: number) => String.fromCharCode(0xe000 + i);
  let rest = text;
  names.forEach((n, i) => (rest = rest.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), mark(i))));
  const sentences = rest.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
  if (sentences.length < 2 || sentences.length > 6 || text.length > 900) return "Write 3 to 5 short sentences.";
  // No link, whoever wrote it: mail programs make them clickable, and a title can come from a WhatsApp message.
  if (/https?:|www\.|@/i.test(text) || /[\w-]+\.[a-z]{2,}/.test(rest)) return "Don't write a link or an address.";
  if (/\b(today|tonight|tomorrow|yesterday)\b/i.test(rest)) return "Name the date instead of today, tonight, tomorrow or yesterday.";

  for (const s of sentences) {
    const named = names.filter((_, i) => s.includes(mark(i)));
    const byTitle = items.filter((x) => x.title && named.includes(x.title));
    // "You missed the CS2010 Lecture on Tue 12 Jan and EE2050 Report is late": a Course without a title of its own here brings its dates too.
    const about = [...byTitle, ...items.filter((x) => named.includes(x.course) && !byTitle.some((t) => t.course === x.course))];
    const dates = about.length ? about.flatMap((x) => x.dates) : everyDate;
    let bad: string | null = null;
    let left = s.replace(DATE, (said, day: string | undefined, n: string, month: string) => {
      const fits = dates.some((x) => Number(x.slice(8)) === Number(n) && Number(x.slice(5, 7)) === MONTHS.findIndex((m) => new RegExp(`^${m}$`).test(month)) + 1 && (!day || WEEKDAYS[weekdayOf(x) - 1]!.startsWith(day.slice(0, 3))));
      if (!fits) bad ??= said;
      return " ";
    });
    left = left.replace(/\b\d{1,2}[:.]\d{2}(?:\s?[ap]m)?\b|\b\d{1,2}\s?[ap]m\b/gi, (t) => {
      const key = t.toLowerCase().replace(/\s/g, "").replace(".", ":");
      if (![...times].some((x) => x === key || x === `0${key}` || x.replace(":00", "") === key)) bad ??= t;
      return " ";
    });
    left = left.replace(new RegExp(`\\b${DAY}\\b`, "g"), (w) => {
      if (!dates.some((x) => WEEKDAYS[weekdayOf(x) - 1]!.startsWith(w.slice(0, 3)))) bad ??= w;
      return " ";
    });
    for (const [w] of left.matchAll(/\d+/g)) if (!counts.has(Number(w))) bad ??= w;
    for (const [w] of left.matchAll(/\b[a-z]+\b/gi)) if (NUMBER.indexOf(w.toLowerCase()) > 1 && !counts.has(NUMBER.indexOf(w.toLowerCase()))) bad ??= w;
    // A name that isn't known: a capital letter inside a sentence.
    for (const m of left.matchAll(/(?<![\p{L}\p{N}'’])\p{Lu}[\p{L}\p{N}]*/gu)) if (left.slice(0, m.index).trim() && !OURS.has(m[0])) bad ??= m[0];
    if (/[A-Z]{2,}\s?\d{3,}/.test(s)) bad ??= /[A-Z]{2,}\s?\d{3,}/.exec(s)![0];
    if (bad) return `"${bad}" isn't in the data, or not for what the sentence names.`;
  }
  return null;
}
