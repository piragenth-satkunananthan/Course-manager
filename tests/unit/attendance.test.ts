// attendanceSummary (#51, U21 "whole Semester"): each Occurrence counts once; N = floor(T × (100 − min) / 100) − A.
import { describe, expect, it } from "vitest";
import { attendanceSummary } from "@/server/domain/attendance";

type Status = "normal" | "cancelled" | "rescheduled" | "extra";
type Mark = "present" | "absent" | "excused" | null;
const now = new Date("2026-11-20T06:00:00Z"); // Fri 20 Nov, 11:30 in Colombo
const past = (attendance: Mark, status: Status = "normal") => ({ status, date: "2026-11-19", startTime: "10:00", attendance });
const future = (attendance: Mark = null, status: Status = "normal") => ({ status, date: "2026-11-27", startTime: "10:00", attendance });
const many = <T>(n: number, x: T) => Array.from({ length: n }, () => x);

describe("attendanceSummary", () => {
  it("counts Present and Absent, leaves out cancelled, Excused and unmarked classes, and rounds the rate down", () => {
    const s = attendanceSummary([...many(6, past("present")), past("absent"), past("excused"), past(null), past("present", "cancelled"), ...many(3, future())], 80, now);
    // P 6, A 1, F 3 → T 10; N = floor(10 × 20 / 100) − 1 = 1
    expect(s).toEqual({ present: 6, absent: 1, unmarked: 1, ratePercent: 85, canMiss: 1, state: "amber" }); // 6/7 = 85.7 → 85
  });

  it("counts a rescheduled class and an extra session like any class", () => {
    const s = attendanceSummary([past("present", "rescheduled"), past("absent", "extra"), future(null, "extra")], 50, now);
    expect(s).toMatchObject({ present: 1, absent: 1, ratePercent: 50, canMiss: 0 }); // T 3; floor(1.5) − 1 = 0
  });

  it("counts a marked class moved into the future once, as a class still to come, with its mark ignored", () => {
    const before = attendanceSummary([past("present"), ...many(9, future())], 80, now);
    const moved = attendanceSummary([future("present", "rescheduled"), ...many(9, future())], 80, now);
    expect(moved).toMatchObject({ present: 0, unmarked: 0, canMiss: before.canMiss }); // T stays 10, N stays 2
  });

  it("ignores an orphan mark (one that matches no Occurrence) and lowers N for an unmarked past class", () => {
    expect(attendanceSummary([], 80, now)).toEqual({ present: 0, absent: 0, unmarked: 0, ratePercent: null, canMiss: null, state: "none" }); // T = 0
    const marked = attendanceSummary([past("present"), ...many(9, future())], 80, now);
    const unmarked = attendanceSummary([past(null), ...many(9, future())], 80, now);
    expect([marked.canMiss, unmarked.canMiss]).toEqual([2, 1]); // marking it Present raises N by one
  });

  it("with a 100% minimum, any absence is red", () => {
    expect(attendanceSummary([past("present"), future()], 100, now)).toMatchObject({ canMiss: 0, state: "amber" });
    expect(attendanceSummary([past("absent"), future()], 100, now)).toMatchObject({ canMiss: -1, state: "red" });
  });

  it("is ok from 3, amber at 2, 1 and 0, red below 0", () => {
    // min 80%: floor(T / 5) − A
    expect(attendanceSummary(many(15, future()), 80, now)).toMatchObject({ canMiss: 3, state: "ok" });
    expect(attendanceSummary(many(10, future()), 80, now)).toMatchObject({ canMiss: 2, state: "amber" });
    expect(attendanceSummary([past("absent"), past("absent"), ...many(8, future())], 80, now)).toMatchObject({ canMiss: 0, state: "amber" });
    expect(attendanceSummary([past("absent"), past("absent"), past("absent"), ...many(7, future())], 80, now)).toMatchObject({ canMiss: -1, state: "red" });
  });
});
