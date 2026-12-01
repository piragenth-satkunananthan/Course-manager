// The Calendar Feed's file (#60; design M2 Setup and extras), RFC 5545 by hand: CRLF, escaped text, lines folded at 75
// bytes without splitting a UTF-8 character, times in UTC (Asia/Colombo has no daylight saving), whole days as dates.
import { SESSION_KIND_LABEL } from "@/lib/format";
import type { Assignment } from "@/shared/schemas/assignment";
import type { Exam } from "@/shared/schemas/exam";
import type { Occurrence } from "@/shared/schemas/timetable";
import { addDays, localToInstant } from "./time";

export type IcsEvent = { uid: string; summary: string; location?: string | null; start: Date | string; end: Date | string; sequence: number; url: string };

// Escapes \ ; , and turns every line break (CRLF, CR, LF, NEL, U+2028/9) into \n; other control characters are
// dropped. So a title or place can never start a new line in the file.
export const icsText = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, "\\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const day = (d: string) => d.replace(/-/g, "");

/** Splits a line into 75-byte pieces, never inside a UTF-8 character; each later piece starts with a space. */
export function fold(line: string) {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) { // later lines lose a byte to the leading space
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function buildCalendar(events: IcsEvent[], now: Date) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Course-manager//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Course-manager", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  for (const e of events) {
    const when = (k: string, v: Date | string) => (typeof v === "string" ? `${k};VALUE=DATE:${day(v)}` : `${k}:${utc(v)}`);
    lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${utc(now)}`, when("DTSTART", e.start), when("DTEND", e.end), `SEQUENCE:${e.sequence}`, `SUMMARY:${icsText(e.summary)}`);
    if (e.location) lines.push(`LOCATION:${icsText(e.location)}`);
    lines.push(`URL:${e.url}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

const HOUR = 3_600_000;
/** One event per Occurrence (cancelled ones left out) and per open Deadline, with ids that survive a moved class. */
export function feedEvents(origin: string, occurrences: Occurrence[], assignments: Assignment[], exams: Exam[]): IcsEvent[] {
  const link = (date: string) => `${origin}/calendar?day=${date}`;
  const classes = occurrences
    .filter((o) => o.status !== "cancelled")
    .map((o) => ({
      uid: o.status === "extra" ? `extra-${o.sessionChangeId}@course-manager` : `occ-${o.classSessionId}-${o.originalDate ?? o.date}@course-manager`,
      summary: `${o.courseCode} ${SESSION_KIND_LABEL[o.kind]}${o.status === "rescheduled" ? " (moved)" : o.status === "extra" ? " (extra)" : ""}`,
      location: o.location,
      start: localToInstant(o.date, o.startTime),
      end: localToInstant(o.date, o.endTime),
      sequence: o.sessionChangeVersion ?? 0,
      url: link(o.date),
    }));
  const due = assignments.map((a) => {
    const end = new Date(a.dueAt); // 23:59 when no time was announced
    return { uid: `assignment-${a.id}@course-manager`, summary: `Due: ${a.courseCode} ${a.title}${a.timeAnnounced ? "" : " (time not announced)"}`, start: new Date(end.getTime() - HOUR / 2), end, sequence: a.version, url: link(a.dueDate) };
  });
  const tests = exams
    .filter((e) => e.date)
    .map((e) => ({
      uid: `exam-${e.id}@course-manager`,
      summary: `Exam: ${e.courseCode} ${e.title}`,
      location: e.location,
      start: e.startTime ? localToInstant(e.date!, e.startTime) : e.date!,
      end: e.startTime ? new Date(localToInstant(e.date!, e.startTime).getTime() + HOUR) : addDays(e.date!, 1),
      sequence: e.version,
      url: link(e.date!),
    }));
  return [...classes, ...due, ...tests];
}
