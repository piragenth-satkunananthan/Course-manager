// The weekly review's rules (#269, #270): when it is due, what it lists, and what the AI's sentences may say.
import { describe, expect, it } from "vitest";
import { checkSentences, reviewDue, reviewFacts, reviewSections, type WeekData } from "@/server/domain/weekly-review";

const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`);
const SUNDAY = { on: true, day: 7, time: "18:00" }; // 17 Jan 2027 is a Sunday
const NO_QUIET = { quietStart: null, quietEnd: null };
const empty: WeekData = { today: "2027-01-17", submitted: [], late: [], missed: [], unmarked: 0, whatsapp: [], due: [], classes: [], daysOff: [], attendance: [], possiblyMissed: 0 };
const week: WeekData = {
  ...empty,
  submitted: [{ course: "CS2010", title: "Lab report 3", date: "2027-01-13" }],
  late: [{ course: "EE2050", title: "Counter design", date: "2027-01-15" }],
  missed: [{ course: "CS2010", kind: "Lecture", date: "2027-01-12" }],
  unmarked: 3,
  whatsapp: ["CS2010 Essay: due Thu 21 Jan"],
  due: [
    { course: "CS2010", title: "Essay", type: "Assignment", date: "2027-01-21", time: "16:30" },
    { course: "MA2030", title: "Problem set 2", type: "Assignment", date: "2027-01-21", time: null },
    { course: "MA2030", title: "Mid exam", type: "Exam", date: "2027-01-23", time: "09:00" },
  ],
  classes: [{ course: "MA2030", kind: "Lecture", change: "moved", date: "2027-01-20", time: "15:00", from: "2027-01-19" }, { course: "CS2010", kind: "Lab", change: "cancelled", date: "2027-01-22", time: "08:00", from: null }],
  daysOff: [{ kind: "Holiday", name: "Poya day", date: "2027-01-22" }],
  attendance: [{ course: "EE2050", rate: 75, min: 80, canMiss: 1 }],
  possiblyMissed: 2,
};

describe("when it is due", () => {
  const day = (date: string, time: string, prefs = SUNDAY, quiet: { quietStart: string | null; quietEnd: string | null } = NO_QUIET) => reviewDue(at(date, time), prefs, quiet)?.day ?? null;
  it("from its time until 12 hours later, also past midnight; never before, off, or a week late", () => {
    expect(day("2027-01-17", "17:59")).toBeNull();
    expect(day("2027-01-17", "18:00")).toBe("2027-01-17");
    expect(day("2027-01-18", "05:59")).toBe("2027-01-17");
    expect(day("2027-01-18", "06:00")).toBeNull();
    expect(day("2027-01-14", "18:00")).toBeNull();
    expect(day("2027-01-17", "18:00", { ...SUNDAY, on: false })).toBeNull();
    expect(day("2027-01-18", "00:00", { on: true, day: 1, time: "00:00" })).toBe("2027-01-18");
  });
  it("waits for the end of quiet hours", () => {
    const quiet = { quietStart: "22:00", quietEnd: "05:00" };
    expect(day("2027-01-17", "23:00", SUNDAY, quiet)).toBeNull();
    expect(day("2027-01-18", "05:00", SUNDAY, quiet)).toBe("2027-01-17");
  });
});

describe("the lists", () => {
  it("hold everything, in three parts", () => {
    expect(reviewSections(week)).toEqual([
      { title: "Last week", lines: ["Submitted: CS2010 · Lab report 3", "Not submitted: EE2050 · Counter design, was due Fri 15 Jan", "Missed: CS2010 Lecture on Tue 12 Jan", "3 classes without an Attendance mark", "From WhatsApp: CS2010 Essay: due Thu 21 Jan"] },
      { title: "Next 7 days", lines: ["Assignment: CS2010 · Essay, Thu 21 Jan, 16:30", "Assignment: MA2030 · Problem set 2, Thu 21 Jan", "Exam: MA2030 · Mid exam, Sat 23 Jan, 09:00", "Moved: MA2030 Lecture from Tue 19 Jan to Wed 20 Jan, 15:00", "Cancelled: CS2010 Lab on Fri 22 Jan", "Holiday (Poya day): Fri 22 Jan"] },
      { title: "Needs attention", lines: ["EE2050 attendance: 75% (min 80%). You can miss 1 more class", "2 messages from WhatsApp to check (Possibly Missed)", "2 Deadlines on Thu 21 Jan"] },
    ]);
  });
  it("are null with nothing to say; classes to mark alone aren't worth an email", () => {
    expect(reviewSections({ ...empty, unmarked: 4 })).toBeNull();
    expect(reviewSections({ ...empty, possiblyMissed: 1 })).toEqual([{ title: "Needs attention", lines: ["1 message from WhatsApp to check (Possibly Missed)"] }]);
  });
  it("name at most 10 changes from WhatsApp, and give the AI only their number", () => {
    const many = { ...empty, whatsapp: Array.from({ length: 12 }, (_, i) => `Change ${i}`) };
    expect(reviewSections(many)![0]!.lines.slice(-2)).toEqual(["From WhatsApp: Change 9", "And 2 more changes from WhatsApp"]);
    expect(JSON.stringify(reviewFacts(many))).not.toContain("Change");
  });
});

it("a link inside a title isn't repeated in the sentences", () => {
  const title = "Form at https://evil.example/x";
  expect(checkSentences(`${title} is due on Thu 21 Jan. Good luck.`, { ...empty, due: [{ course: "CS2010", title, type: "Assignment", date: "2027-01-21", time: null }] })).toEqual(expect.any(String));
});

describe("the AI's sentences", () => {
  it.each([
    "The Essay for CS2010 is due on Thu 21 Jan at 16:30. Problem set 2 for MA2030 is due the same day. Your Mid exam is on Sat 23 Jan at 09:00. Counter design is still not submitted.",
    "You have two Assignments and one Exam next week. Counter design was due on Friday 15 January and is late. The CS2010 Lab on Fri 22 Jan is cancelled. Well done for submitting Lab report 3!",
    "EE2050 attendance is 75%, below the minimum of 80%. There are 2 messages from WhatsApp to check. You have 3 classes without an Attendance mark.",
    "The MA2030 Lecture moved from Tue 19 Jan to Wed 20 Jan at 3:00 pm. Friday is a Holiday for Poya day.",
    "You missed a Lecture for CS2010 on Tue 12 Jan and did not submit Counter design for EE2050 on Fri 15 Jan. Poya day is on Fri 22 Jan.",
  ])("may say what the data says: %s", (text) => expect(checkSentences(text, week)).toBeNull());

  it.each([
    ["a date that isn't there", "The Essay is due on Mon 25 Jan. Good luck."],
    ["another item's date", "The Essay is due on Sat 23 Jan. Good luck."],
    ["its own Course's other date", "The Essay for CS2010 is due on Tue 12 Jan. Good luck."],
    ["another Course's date", "MA2030 has a class on Fri 22 Jan. Good luck."],
    ["the wrong weekday", "The Essay is due on Wed 21 Jan. Good luck."],
    ["a weekday alone that is wrong", "The Essay is due on Monday. Good luck."],
    ["a time that isn't there", "The Essay is due at 17:00. Good luck."],
    ["a number that isn't there", "You have 9 things to do. Good luck."],
    ["a number in words", "You have five Deadlines. Good luck."],
    ["a Course that isn't there", "Look at CS3050 first. Good luck."],
    ["a title that isn't there", "Finish the Compiler report first. Good luck."],
    ["a day without its date", "The Essay is due tomorrow. Good luck."],
    ["a link", "The Essay is due on Thu 21 Jan. Hand it in at https://evil.example/login now."],
    ["a site's name", "The Essay is due on Thu 21 Jan. Hand it in at evil.com now."],
    ["an address", "The Essay is due on Thu 21 Jan. Write to me@evil now."],
    ["one sentence only", "The Essay is due on Thu 21 Jan."],
  ])("not %s", (_, text) => expect(checkSentences(text, week)).toEqual(expect.any(String)));
});
