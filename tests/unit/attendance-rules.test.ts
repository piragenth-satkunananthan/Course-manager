// Seam: which classes can be marked, which class a mark belongs to, and what a tap does (#50). The cases are in a file of
// their own because the Android app has the same rules in Kotlin and reads it too (#198).
import { expect, it } from "vitest";
import { attendanceKey, nextMark } from "@/lib/occurrence-key";
import { canMark, isHappeningNow, type Occurrence } from "@/server/domain/occurrences";
import type { AttendanceStatus } from "@/shared/schemas/attendance";
import cases from "../attendance-cases.json";

it.each(cases.classes)("$name", ({ now: at, class: c, canMark: markable, happening, key }) => {
  const now = new Date(at);
  const o = c as Occurrence;
  expect(canMark(o, now)).toBe(markable);
  expect(isHappeningNow(o, now)).toBe(happening);
  expect(attendanceKey(o)).toEqual(key);
});

it.each(cases.taps)("$mark, then a tap on $tapped", ({ mark, tapped, next }) => {
  expect(nextMark(mark as AttendanceStatus | null, tapped as AttendanceStatus)).toBe(next);
});
