// The Calendar Feed's file (#60): escaping, 75-byte folding (multi-byte safe), CRLF, UTC and whole-day times, DTSTAMP,
// SEQUENCE from the version, and event ids that survive a moved class.
import { describe, expect, it } from "vitest";
import { buildCalendar, feedEvents, fold, icsText } from "@/server/domain/ics";
import type { Assignment } from "@/shared/schemas/assignment";
import type { Exam } from "@/shared/schemas/exam";
import type { Occurrence } from "@/shared/schemas/timetable";

const occ = (o: Partial<Occurrence>): Occurrence => ({
  classSessionId: "s1", courseId: "c1", courseCode: "CS2010", colour: "blue", date: "2026-12-03", startTime: "08:00", endTime: "10:00", location: "Hall A",
  kind: "lecture", status: "normal", originalDate: null, originalStartTime: null, sessionChangeId: null, sessionChangeVersion: null, sessionGroupName: null, attendance: null, onlineLink: null, onlineLinkEvery: false, onlineLinkFrom: null, recordingLink: null, recordingError: null, ...o,
});
const now = new Date("2026-12-02T03:04:05.678Z");

describe("ics", () => {
  it("escapes text and folds at 75 bytes without splitting a character", () => {
    expect(icsText("a;b,c\\d\ne")).toBe(String.raw`a\;b\,c\\d\ne`);
    expect(icsText("x\rLOCATION:evil\r\ny\u2028z\u0007")).toBe(String.raw`x\nLOCATION:evil\ny\nz`); // no line can be injected
    const line = `SUMMARY:${"x".repeat(66)}தமிழ்`; // Tamil letters are 3 bytes each
    const parts = fold(line).split("\r\n");
    expect(parts.map((p) => new TextEncoder().encode(p).length).every((n) => n <= 75)).toBe(true);
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(line);
  });

  it("writes CRLF, UTC times, whole days, DTSTAMP and SEQUENCE", () => {
    const ics = buildCalendar([{ uid: "u1", summary: "A", start: new Date("2026-12-03T02:30:00Z"), end: "2026-12-04", sequence: 3, url: "https://x/calendar?day=2026-12-03" }], now);
    expect(ics).toMatch(/^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/\n/);
    expect(ics).toContain("DTSTAMP:20261202T030405Z\r\n");
    expect(ics).toContain("DTSTART:20261203T023000Z\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20261204\r\n");
    expect(ics).toContain("SEQUENCE:3\r\n");
  });

  it("gives classes stable ids, leaves out cancelled ones, and times Deadlines as designed", () => {
    const events = feedEvents(
      "https://app",
      [
        occ({}),
        occ({ date: "2026-12-05", originalDate: "2026-12-04", status: "rescheduled", sessionChangeId: "ch1", sessionChangeVersion: 2 }),
        occ({ date: "2026-12-06", status: "cancelled" }),
        occ({ classSessionId: null, status: "extra", sessionChangeId: "ch2", sessionChangeVersion: 1, kind: "lab" }),
      ],
      [{ id: "a1", courseCode: "CS2010", title: "Lab 4", dueDate: "2026-12-07", timeAnnounced: false, dueAt: "2026-12-07T18:29:00.000Z", version: 4 } as Assignment],
      [
        { id: "e1", courseCode: "CS2010", title: "Mid", date: "2026-12-10", startTime: "09:00", location: null, version: 1 } as Exam,
        { id: "e2", courseCode: "CS2010", title: "Final", date: "2026-12-20", startTime: null, location: null, version: 2 } as Exam,
      ],
    );
    expect(events.map((e) => [e.uid, e.summary])).toEqual([
      ["occ-s1-2026-12-03@course-manager", "CS2010 Lecture"],
      ["occ-s1-2026-12-04@course-manager", "CS2010 Lecture (moved)"], // keeps the original date's id
      ["extra-ch2@course-manager", "CS2010 Lab (extra)"],
      ["assignment-a1@course-manager", "Due: CS2010 Lab 4 (time not announced)"],
      ["exam-e1@course-manager", "Exam: CS2010 Mid"],
      ["exam-e2@course-manager", "Exam: CS2010 Final"],
    ]);
    expect(events[0]).toMatchObject({ start: new Date("2026-12-03T02:30:00Z"), sequence: 0, location: "Hall A", url: "https://app/calendar?day=2026-12-03" });
    expect(events[1]!.sequence).toBe(2);
    expect(events[3]).toMatchObject({ start: new Date("2026-12-07T17:59:00Z"), end: new Date("2026-12-07T18:29:00Z"), sequence: 4 }); // 23:29–23:59
    expect(events[4]).toMatchObject({ start: new Date("2026-12-10T03:30:00Z"), end: new Date("2026-12-10T04:30:00Z") });
    expect(events[5]).toMatchObject({ start: "2026-12-20", end: "2026-12-21", sequence: 2 });
  });
});
