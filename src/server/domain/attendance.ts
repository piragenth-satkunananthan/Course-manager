// The attendance numbers for one Course (M2, #51; decision A1/U21, "whole Semester"). Pure: the caller passes every
// Occurrence of the Course in its Semester, each with its mark, and the minimum.
import { canMark, type Occurrence } from "./occurrences";

type Counted = Pick<Occurrence, "status" | "date" | "startTime"> & { attendance: "present" | "absent" | "excused" | null };
export type AttendanceNumbers = { present: number; absent: number; unmarked: number; ratePercent: number | null; canMiss: number | null; state: "none" | "ok" | "amber" | "red" };

/**
 * Each Occurrence counts once (cancelled ones not at all): a started one by its mark (Present P, Absent A; Excused and
 * unmarked don't count), one not started yet in F with any mark ignored. N = floor(T × (100 − min) / 100) − A with
 * T = P + A + F, assuming every class left is attended; unmarked past classes are left out of T (the safe direction).
 */
export function attendanceSummary(occurrences: Counted[], minPercent: number, now: Date): AttendanceNumbers {
  let present = 0, absent = 0, unmarked = 0, toCome = 0;
  for (const o of occurrences) {
    if (o.status === "cancelled") continue;
    if (!canMark(o, now)) toCome++;
    else if (o.attendance === "present") present++;
    else if (o.attendance === "absent") absent++;
    else if (!o.attendance) unmarked++;
  }
  const total = present + absent + toCome;
  const canMiss = total ? Math.floor((total * (100 - minPercent)) / 100) - absent : null;
  return {
    present, absent, unmarked,
    ratePercent: present + absent ? Math.floor((100 * present) / (present + absent)) : null,
    canMiss,
    state: canMiss === null ? "none" : canMiss < 0 ? "red" : canMiss <= 2 ? "amber" : "ok",
  };
}
