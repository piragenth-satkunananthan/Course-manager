import { describe, expect, it } from "vitest";
import { type CurrentClass, findGroup, hasOverlap, isQuoted, joinSlots, planTimetable, startsOn } from "@/server/domain/weekly-timetable";
import { selectDigest } from "@/server/domain/digest";

const now = (o: Partial<CurrentClass> = {}): CurrentClass => ({ id: "mon", weekday: 1, startTime: "08:00", endTime: "10:00", location: "Hall A", repeatEveryWeeks: 1, sessionGroupId: null, effectiveFrom: null, effectiveUntil: null, ...o });
const listed = (o: object = {}) => ({ weekday: 1, start: "08:00", end: "10:00", groupId: null, ...o });
const at = { from: "2026-11-21", posted: "2026-11-20", semesterEnd: "2026-12-18" };
const ids = (p: ReturnType<typeof planTimetable>) => (p === "later" ? p : [p.end.map((c) => c.id), p.add.length]);

describe("a weekly timetable from a file (#137)", () => {
  it("starts on the file's date or the day after it was posted, never before the Semester or a marked class", () => {
    const sent = new Date("2026-11-20T20:00:00Z"); // 01:30 on the 21st in Colombo
    expect(startsOn(undefined, sent, "2026-08-03")).toBe("2026-11-22");
    expect(startsOn("2026-11-30", sent, "2026-08-03")).toBe("2026-11-30");
    expect(startsOn(undefined, sent, "2027-01-04")).toBe("2027-01-04");
    expect(startsOn("2026-08-03", sent, "2026-08-03", "2026-11-16")).toBe("2026-11-17");
  });

  it("changes only what differs: the same class stays, with or without its place", () => {
    const current = [now(), now({ id: "wed", weekday: 3 })];
    expect(ids(planTimetable(current, [listed({ location: "hall a" }), listed({ weekday: 4 })], at))).toEqual([["wed"], 1]);
    expect(ids(planTimetable(current, [listed({ weekday: 3 }), listed()], at))).toEqual([[], 0]);
    expect(ids(planTimetable([now()], [listed({ location: "Hall B" })], at))).toEqual([["mon"], 1]);
    expect(ids(planTimetable([now()], [listed({ everyWeeks: 2 })], at))).toEqual([["mon"], 1]);
    expect(ids(planTimetable([now()], [listed({ groupId: "g" })], at))).toEqual([["mon"], 1]);
  });

  it("the same timetable again changes nothing, also before it starts", () => {
    const current = [now({ effectiveUntil: "2027-01-04" }), now({ id: "new", weekday: 2, effectiveFrom: "2027-01-05" })];
    const later = { ...at, semesterEnd: "2027-03-01" };
    expect(ids(planTimetable(current, [listed({ weekday: 2 })], later))).toEqual([[], 0]);
    expect(ids(planTimetable(current, [listed({ weekday: 2 })], { ...later, from: "2027-01-05", given: "2027-01-05" }))).toEqual([[], 0]);
    // An earlier start replaces both; a later one can't be said by ending and adding.
    expect(ids(planTimetable(current, [listed({ weekday: 2 })], { ...later, from: "2026-12-28", given: "2026-12-28" }))).toEqual([["mon", "new"], 1]);
    expect(planTimetable(current, [listed({ weekday: 2 })], { ...later, from: "2027-01-12", given: "2027-01-12" })).toBe("later");
  });

  it("finds a Session Group however the file writes it", () => {
    const groups = [{ name: "Group A" }, { name: "B2" }];
    expect([findGroup(groups, "a"), findGroup(groups, "Grp B2"), findGroup(groups, "B")]).toEqual([groups[0], groups[1], undefined]);
  });

  it("sees classes at the same time, unless they are for different groups", () => {
    const c = (o: object) => ({ weekday: 1, start: "08:00", end: "10:00", group: null as string | null, ...o });
    expect(hasOverlap([c({}), c({ start: "09:00", end: "11:00" })])).toBe(true);
    expect(hasOverlap([c({}), c({ start: "10:00", end: "11:00" }), c({ weekday: 2 })])).toBe(false);
    expect(hasOverlap([c({ group: "A" }), c({ group: "B" })])).toBe(false);
    expect(hasOverlap([c({ group: "A" }), c({})])).toBe(true);
  });

  it("believes a class only when the file's own words name the Course, its day and its start", () => {
    const ds = [{ code: "CS2010", name: "Data Structures", nicknames: ["ds"] }];
    const file = { caption: "Timetable", text: "Monday   08:30 - 10:30   SE2010   Software Engineering\nMonday   13:30 - 15:30   CS2010   Data Structures\nTime | Monday | Tuesday\n2.00 pm | IS2040 Hall B | CS 2010 Hall A\nFridays 8-10 only" };
    const ok = (quote: string[], weekday: number, start: string, f = file) => isQuoted({ quote, weekday, start }, ds, f);
    expect(ok(["Monday 13:30 - 15:30 CS2010 Data Structures"], 1, "13:30")).toBe(true);
    expect(ok(["Monday 13:30 - 15:30 CS2010 Data Structures"], 1, "08:30")).toBe(false); // the row above's time
    expect(ok(["Monday 08:30 - 10:30 SE2010 Software Engineering"], 1, "08:30")).toBe(false); // the row above
    expect(ok(["Monday 08:30 - 10:30 CS2010 Data Structures"], 1, "08:30")).toBe(false); // not in the file
    expect(ok(["Monday 13:30 - 15:30 CS2010"], 2, "13:30")).toBe(false);
    expect(ok(["CS 2010 Hall A", "Tuesday", "2.00 pm"], 2, "14:00")).toBe(true);
    expect(ok(["IS2040 Hall B", "Monday", "2.00 pm"], 1, "14:00")).toBe(false);
    // "Fridays" isn't the nickname "ds". A file that never names the Course needs a caption that does.
    expect(ok(["Fridays 8-10 only"], 5, "08:00")).toBe(false);
    const nameless = { caption: "DS lecture times", text: "Friday 8 - 10, Thursday 0830-0930, Sat 1.30" };
    expect([ok(["Friday 8 - 10"], 5, "08:00", nameless), ok(["Thursday 0830-0930"], 4, "08:30", nameless), ok(["Sat 1.30"], 6, "13:30", nameless)]).toEqual([true, true, true]);
    expect(ok(["Friday 8 - 10"], 5, "08:00", { ...nameless, caption: "lecture times" })).toBe(false);
  });

  it("joins slots that follow each other, but not another place, group or day, nor after a gap", () => {
    const c = (weekday: number, start: string, end: string, o: object = {}) => ({ weekday, start, end, location: "Hall A", quote: [start], ...o });
    expect(joinSlots([c(1, "09:30", "10:30", { location: "hall a" }), c(1, "08:30", "09:30"), c(1, "10:30", "11:30")])).toEqual([{ ...c(1, "08:30", "11:30"), quote: ["08:30", "09:30", "10:30"] }]);
    const apart = [c(1, "08:30", "09:30"), c(1, "09:30", "10:30", { location: "Hall B" }), c(1, "11:30", "12:30"), c(2, "09:30", "10:30"), c(1, "09:30", "10:30", { sessionGroup: "A" })];
    expect(joinSlots(apart)).toHaveLength(5);
  });

  it("is one line in the digest's Check these, however many classes changed", () => {
    const risky = (summary: string, risk: "timetable" | "cancelled") => ({ summary, risk });
    expect(selectDigest([], new Set(), "2026-11-20", { riskyChanges: [risky("CS2010 lecture Mon 08:00–10:00 ends Fri 20 Nov", "timetable"), risky("Lab 4 cancelled", "cancelled"), risky("CS2010 lecture Tue 10:00–12:00, from Sat 21 Nov", "timetable")], possiblyMissed: [], unknownCourses: [], paused: false })?.checkThese).toEqual([
      "Weekly timetable changed: CS2010 lecture Mon 08:00–10:00 ends Fri 20 Nov; CS2010 lecture Tue 10:00–12:00, from Sat 21 Nov",
      "Cancelled: Lab 4 cancelled",
    ]);
  });
});
