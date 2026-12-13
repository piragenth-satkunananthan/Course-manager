import { describe, expect, it } from "vitest";
import { attendanceKey } from "@/lib/occurrence-key";
import { canMark, expandOccurrences, isHappeningNow, NO_OFF_DAYS, teachingWeekOf, type ChangeInput, type SessionInput } from "@/server/domain/occurrences";

// Semester Mon 2 Nov – Fri 27 Nov 2026. Thursday lecture 10:00–12:00, Monday lab 14:00–16:00.
const sem = { semesterStart: "2026-11-02", semesterEnd: "2026-11-27", offDays: NO_OFF_DAYS, repeatEveryWeeks: 1, startsWeek: 1, effectiveFrom: null, effectiveUntil: null };
const lecture: SessionInput = { id: "lec", courseId: "c1", kind: "lecture", weekday: 4, startTime: "10:00", endTime: "12:00", location: "B2", ...sem };
const lab: SessionInput = { id: "lab", courseId: "c1", kind: "lab", weekday: 1, startTime: "14:00", endTime: "16:00", location: "L3", ...sem };
const change = (c: Partial<ChangeInput> & Pick<ChangeInput, "id" | "kind">): ChangeInput => ({
  version: 1, courseId: "c1", classSessionId: "lec", sessionKind: null, originalDate: null, newDate: null, newStartTime: null, newEndTime: null, newLocation: null, ...c,
});
const brief = (o: ReturnType<typeof expandOccurrences>[number]) => `${o.date} ${o.startTime} ${o.classSessionId ?? "extra"} ${o.status}`;

describe("expandOccurrences", () => {
  it("repeats each weekly Class Session on its weekday, only between the Semester's dates", () => {
    const occ = expandOccurrences([lecture, lab], [], { from: "2026-10-26", to: "2026-11-08" });
    expect(occ.map(brief)).toEqual(["2026-11-02 14:00 lab normal", "2026-11-05 10:00 lec normal"]);
  });

  it("applies a cancel on the original day, a reschedule on its new day and time, and an extra session", () => {
    const changes = [
      change({ id: "x1", kind: "cancel", originalDate: "2026-11-12" }),
      change({ id: "x2", kind: "reschedule", originalDate: "2026-11-19", newDate: "2026-11-20", newStartTime: "15:00", newEndTime: "17:00" }),
      change({ id: "x3", kind: "extra", classSessionId: null, sessionKind: "tutorial", newDate: "2026-11-18", newStartTime: "08:00", newEndTime: "09:00", newLocation: "T1" }),
    ];
    const occ = expandOccurrences([lecture], changes, { from: "2026-11-12", to: "2026-11-21" });
    expect(occ.map(brief)).toEqual(["2026-11-12 10:00 lec cancelled", "2026-11-18 08:00 extra extra", "2026-11-20 15:00 lec rescheduled"]);
    const moved = occ.find((o) => o.status === "rescheduled")!;
    expect(moved).toMatchObject({ originalDate: "2026-11-19", originalStartTime: "10:00", location: "B2", sessionChangeId: "x2", sessionChangeVersion: 1 });
    expect(occ.find((o) => o.status === "extra")).toMatchObject({ kind: "tutorial", location: "T1", classSessionId: null });
  });

  it("shows a class moved into the range even when its original day is outside it", () => {
    const changes = [change({ id: "x", kind: "reschedule", originalDate: "2026-11-05", newDate: "2026-11-09", newStartTime: "10:00", newEndTime: "12:00", newLocation: "Hall A" })];
    expect(expandOccurrences([lecture], changes, { from: "2026-11-09", to: "2026-11-09" }).map(brief)).toEqual(["2026-11-09 10:00 lec rescheduled"]);
    expect(expandOccurrences([lecture], changes, { from: "2026-11-05", to: "2026-11-05" })).toEqual([]);
  });
});

describe("expandOccurrences, edge cases", () => {
  it("drops a reschedule whose original date isn't one of the class's days", () => {
    const changes = [change({ id: "x", kind: "reschedule", originalDate: "2026-11-11", newDate: "2026-11-13", newStartTime: "10:00", newEndTime: "12:00" })];
    expect(expandOccurrences([lecture], changes, { from: "2026-11-09", to: "2026-11-15" }).map(brief)).toEqual(["2026-11-12 10:00 lec normal"]);
  });

  it("shows both when a class is moved onto a day that has its own occurrence", () => {
    const changes = [change({ id: "x", kind: "reschedule", originalDate: "2026-11-05", newDate: "2026-11-12", newStartTime: "14:00", newEndTime: "16:00" })];
    expect(expandOccurrences([lecture], changes, { from: "2026-11-12", to: "2026-11-12" }).map(brief)).toEqual(["2026-11-12 10:00 lec normal", "2026-11-12 14:00 lec rescheduled"]);
  });
});

describe("expandOccurrences, Break Weeks and Holidays (#44)", () => {
  // Thu 12 Nov is a Holiday; the week of Mon 16 Nov is a Break Week.
  const offDays = { holidays: new Set(["2026-11-12"]), breakWeeks: new Set(["2026-11-16"]) };
  const off = (s: SessionInput): SessionInput => ({ ...s, offDays });

  it("skips a Holiday", () => {
    expect(expandOccurrences([off(lecture)], [], { from: "2026-11-09", to: "2026-11-15" })).toEqual([]);
  });

  it("skips every day of a Break Week, and carries on after it", () => {
    const occ = expandOccurrences([off(lecture), off(lab)], [], { from: "2026-11-16", to: "2026-11-23" });
    expect(occ.map(brief)).toEqual(["2026-11-23 14:00 lab normal"]);
  });

  it("hides a cancel on a date that later became a Holiday", () => {
    const changes = [change({ id: "x", kind: "cancel", originalDate: "2026-11-12" })];
    expect(expandOccurrences([off(lecture)], changes, { from: "2026-11-12", to: "2026-11-12" })).toEqual([]);
  });

  it("still shows a reschedule on its new date when its original date later became a Holiday", () => {
    const changes = [change({ id: "x", kind: "reschedule", originalDate: "2026-11-12", newDate: "2026-11-11", newStartTime: "14:00", newEndTime: "16:00" })];
    expect(expandOccurrences([off(lecture)], changes, { from: "2026-11-09", to: "2026-11-15" }).map(brief)).toEqual(["2026-11-11 14:00 lec rescheduled"]);
  });

  it("shows a class rescheduled onto a Holiday", () => {
    const changes = [change({ id: "x", kind: "reschedule", originalDate: "2026-11-05", newDate: "2026-11-12", newStartTime: "14:00", newEndTime: "16:00" })];
    expect(expandOccurrences([off(lecture)], changes, { from: "2026-11-12", to: "2026-11-12" }).map(brief)).toEqual(["2026-11-12 14:00 lec rescheduled"]);
  });

  it("shows an extra session on a Holiday", () => {
    const changes = [change({ id: "x", kind: "extra", classSessionId: null, sessionKind: "lab", newDate: "2026-11-12", newStartTime: "08:00", newEndTime: "10:00" })];
    expect(expandOccurrences([off(lecture)], changes, { from: "2026-11-12", to: "2026-11-12" }).map(brief)).toEqual(["2026-11-12 08:00 extra extra"]);
  });
});

describe("expandOccurrences, from and until a date (#136)", () => {
  const all = { from: "2026-11-01", to: "2026-11-30" };
  const dates = (s: Partial<SessionInput>, changes: ChangeInput[] = []) => expandOccurrences([{ ...lecture, ...s }], changes, all).map((o) => o.date);

  it("meets only from its first date and until its last, both included", () => {
    expect(dates({ effectiveFrom: "2026-11-12" })).toEqual(["2026-11-12", "2026-11-19", "2026-11-26"]);
    expect(dates({ effectiveFrom: "2026-11-13" })).toEqual(["2026-11-19", "2026-11-26"]);
    expect(dates({ effectiveUntil: "2026-11-12" })).toEqual(["2026-11-05", "2026-11-12"]);
    expect(dates({ effectiveFrom: "2026-11-06", effectiveUntil: "2026-11-18" })).toEqual(["2026-11-12"]);
  });

  it("keeps its every-2-weeks rhythm, counted from the Semester's first week", () => {
    expect(dates({ repeatEveryWeeks: 2, effectiveFrom: "2026-11-09" })).toEqual(["2026-11-19"]);
  });

  it("hides a cancel after its last date, and a move that is wholly after it", () => {
    const changes = [change({ id: "c", kind: "cancel", originalDate: "2026-11-19" }), change({ id: "m", kind: "reschedule", originalDate: "2026-11-26", newDate: "2026-11-27", newStartTime: "10:00", newEndTime: "12:00" })];
    expect(dates({ effectiveUntil: "2026-11-15" }, changes)).toEqual(["2026-11-05", "2026-11-12"]);
  });

  it("keeps a moved class when either its old or its new day is within its dates, so a mark on it still counts", () => {
    const move = (originalDate: string, newDate: string) => [change({ id: "m", kind: "reschedule", originalDate, newDate, newStartTime: "10:00", newEndTime: "12:00" })];
    expect(dates({ effectiveUntil: "2026-11-15" }, move("2026-11-19", "2026-11-13"))).toEqual(["2026-11-05", "2026-11-12", "2026-11-13"]); // held early, before the end
    expect(dates({ effectiveUntil: "2026-11-15" }, move("2026-11-12", "2026-11-17"))).toEqual(["2026-11-05", "2026-11-17"]); // held late
  });
});

describe("expandOccurrences, every 2 weeks and from week N (#46)", () => {
  // An 8-week Semester, Mon 2 Nov – Fri 25 Dec 2026; a Monday lab. Teaching Weeks skip Break Weeks (U25).
  const long = { semesterStart: "2026-11-02", semesterEnd: "2026-12-25", offDays: NO_OFF_DAYS };
  const mondays = (s: Partial<SessionInput>) =>
    expandOccurrences([{ ...lab, ...long, ...s }], [], { from: "2026-11-01", to: "2027-01-10" }).map((o) => o.date);
  const breakOn = (...weeks: string[]) => ({ holidays: new Set<string>(), breakWeeks: new Set(weeks) });

  it("every 2 weeks from week 1, and from week 2", () => {
    expect(mondays({ repeatEveryWeeks: 2 })).toEqual(["2026-11-02", "2026-11-16", "2026-11-30", "2026-12-14"]);
    expect(mondays({ repeatEveryWeeks: 2, startsWeek: 2 })).toEqual(["2026-11-09", "2026-11-23", "2026-12-07", "2026-12-21"]);
  });

  it("starts in week 3", () => {
    expect(mondays({ startsWeek: 3 })).toEqual(["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
  });

  it("keeps its rhythm across a Break Week instead of flipping", () => {
    // Weeks: 2 Nov = 1, 9 Nov = 2, 16 Nov = break, 23 Nov = 3, 30 Nov = 4, 7 Dec = 5, 14 Dec = 6, 21 Dec = 7.
    expect(mondays({ repeatEveryWeeks: 2, offDays: breakOn("2026-11-16") })).toEqual(["2026-11-02", "2026-11-23", "2026-12-07", "2026-12-21"]);
  });

  it("counts week 1 from the first week that isn't a Break Week", () => {
    expect(mondays({ repeatEveryWeeks: 2, offDays: breakOn("2026-11-02") })).toEqual(["2026-11-09", "2026-11-23", "2026-12-07", "2026-12-21"]);
  });

  it("carries the numbering on when the Semester is extended", () => {
    expect(mondays({ repeatEveryWeeks: 2, startsWeek: 2, semesterEnd: "2027-01-08" })).toEqual(["2026-11-09", "2026-11-23", "2026-12-07", "2026-12-21", "2027-01-04"]);
  });

  it("renumbers the weeks when the start date moves", () => {
    expect(mondays({ repeatEveryWeeks: 2, startsWeek: 2, semesterStart: "2026-11-09" })).toEqual(["2026-11-16", "2026-11-30", "2026-12-14"]);
  });

  it("numbers Teaching Weeks, with none in a Break Week or outside the Semester", () => {
    const sem = { ...long, offDays: breakOn("2026-11-16") };
    expect(["2026-11-04", "2026-11-16", "2026-11-26", "2027-01-04"].map((d) => teachingWeekOf(sem, d))).toEqual([1, null, 3, null]);
  });
});

describe("isHappeningNow", () => {
  const occ = expandOccurrences([lecture], [], { from: "2026-11-05", to: "2026-11-05" })[0]!;
  it("is true between start and end in Colombo", () => {
    expect(isHappeningNow(occ, new Date("2026-11-05T04:30:00Z"))).toBe(true); // 10:00
    expect(isHappeningNow(occ, new Date("2026-11-05T06:30:00Z"))).toBe(false); // 12:00, ended
    expect(isHappeningNow({ ...occ, status: "cancelled" }, new Date("2026-11-05T05:00:00Z"))).toBe(false);
  });
});

describe("canMark and attendanceKey (#50)", () => {
  // Thu 5 Nov 2026, 10:00 in Colombo is 04:30 UTC.
  const o = { status: "normal" as const, date: "2026-11-05", startTime: "10:00" };
  it("allows marking from the class's start, never for a cancelled one, and by the new time when moved", () => {
    expect(canMark(o, new Date("2026-11-05T04:29:00Z"))).toBe(false); // a minute before
    expect(canMark(o, new Date("2026-11-05T04:31:00Z"))).toBe(true); // a minute after
    expect(canMark({ ...o, status: "cancelled" }, new Date("2026-11-06T00:00:00Z"))).toBe(false);
    const moved = { status: "rescheduled" as const, date: "2026-11-06", startTime: "14:00" }; // from Thursday to Friday 14:00
    expect(canMark(moved, new Date("2026-11-05T05:00:00Z"))).toBe(false); // the old time has passed, the new one hasn't
    expect(canMark(moved, new Date("2026-11-06T08:31:00Z"))).toBe(true);
  });

  it("keys a weekly class by its original date, even when moved or cancelled, and an extra by its change", () => {
    expect(attendanceKey({ classSessionId: "s1", date: "2026-11-06", originalDate: "2026-11-05", sessionChangeId: "sc1" })).toEqual({ classSessionId: "s1", date: "2026-11-05" });
    expect(attendanceKey({ classSessionId: "s1", date: "2026-11-05", originalDate: null, sessionChangeId: null })).toEqual({ classSessionId: "s1", date: "2026-11-05" });
    expect(attendanceKey({ classSessionId: null, date: "2026-11-07", originalDate: null, sessionChangeId: "sc2" })).toEqual({ sessionChangeId: "sc2" });
  });
});
