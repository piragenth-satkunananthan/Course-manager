import { describe, expect, it } from "vitest";
import { coursesInText, otherCourseRows } from "@/server/domain/class-files";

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

describe("5-digit codes (#256)", () => {
  it("count as Courses, also with a space", () => {
    expect(otherCourseRows("ABC30101  x\nABC 20102  y\nABC30103  z", ["ABC30103"])).toBe(2);
  });
});

describe("coursesInText (#256): the Courses a file names", () => {
  const names = (text: string, have: string[] = []) => coursesInText(text, have).map((c) => `${c.code}: ${c.name}`);
  it("a list, whatever parts its columns", () => {
    expect(names("No  Code      Module                Credits\n1   ABC30101  Software Engineering  3\n2   ABC30102  Computer Networks II  3")).toEqual(["ABC30101: Software Engineering", "ABC30102: Computer Networks II"]);
    expect(names("Code | Name | Lecturer\nSE3010 | Software Engineering | Dr Example")).toEqual(["SE3010: Software Engineering"]);
    expect(names("SE 3010 - Software Engineering\nCS3020: Operating Systems (Core)")).toEqual(["SE3010: Software Engineering", "CS3020: Operating Systems (Core)"]);
  });
  it("the name before its code", () => {
    expect(names("Software Engineering  SE3010  3")).toEqual(["SE3010: Software Engineering"]);
    expect(names("Software Engineering (SE3010)")).toEqual(["SE3010: "]); // one cell: left for the Student to type
  });
  it("each once, with the first name found, without the Courses the Student has", () => {
    expect(names("SE3010\nCS2010  Data Structures\nse-3010  Software Engineering\nSE3010  Something else", ["CS 2010"])).toEqual(["SE3010: Software Engineering"]);
  });
  it("a timetable grid gives codes, never a day, a time, a room or another code as a name", () => {
    expect(names("Time         Monday   Tuesday\n09:00-11:00  SE3010   CS3020\nMonday  MA3030  10.00 - 12.00  Hall 2\nIT3040 / IT3050  Lecture")).toEqual(["SE3010: ", "CS3020: ", "MA3030: ", "IT3040: ", "IT3050: "]);
  });
  it("nothing in ordinary text", () => {
    expect(names("Final Exam 2026 on 14 December 2026 at 09:00 in Hall 2040")).toEqual([]);
  });
});
