import { describe, expect, it } from "vitest";
import { otherCourseRows } from "@/server/domain/class-files";

const mine = ["CS2010", "IT 2020"];
describe("otherCourseRows (F6): rows about Courses the Student doesn't have", () => {
  it("counts rows that name only other course codes", () => {
    expect(otherCourseRows("Code    Date\nCS2010  14 Dec\nSE3010  15 Dec\nCS3020  15 Dec\nIT2020  16 Dec", mine)).toBe(2);
  });
  it("matches codes however they are written", () => {
    expect(otherCourseRows("cs 2010  14 Dec\nCS-2010  14 Dec\nit2020\nSE 3010  x", mine)).toBe(1);
  });
  it("counts a row shared with one of the Student's Courses as theirs", () => {
    expect(otherCourseRows("SE3010 / CS2010  15 Dec", mine)).toBe(0);
  });
  it("doesn't take a date, a room or a heading for a course", () => {
    expect(otherCourseRows("DEC 2026\n14 December 2026\nYEAR 2026\nHall 101\nROOM 2040\nBatch 2022\nSemester 2026\n\n", mine)).toBe(0);
    expect(otherCourseRows("Final Exam 2026\nEXAM 2026\nSem 2026\nMon 0900\nMON 1300\nfrom 2026\nFROM 2026\nSEM2026", mine)).toBe(0);
  });
});
