// Class Files (M4, #134): what is worked out from a file's text without the AI.

const CODE = /\b([a-z]{2,5})([ -]?)(\d{4})\b/gi;
// Words that stand before a year, a time or a room number in timetables.
const NOT_CODES = /^(jan|feb|mar|march|apr|april|may|jun|june|jul|july|aug|sep|sept|oct|nov|dec|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|year|sem|exam|exams|batch|week|time|room|hall|lab|page|intake|from|until|till|for|by|at|in|on|of|to|the|no)$/i;
const norm = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();

/**
 * How many rows name only Courses the Student doesn't have (F6). Counted here, not by the AI, which counts badly.
 * With a space inside, only capitals count as a code, and not before a year: "SE 3010", not "Final 2026".
 * shortcut: so "SE 2010" with a space isn't counted, nor a row that gives a course's name with no code; upgrade if real
 * files do that.
 */
export function otherCourseRows(text: string, myCodes: string[]) {
  const mine = new Set(myCodes.map(norm));
  return text.split("\n").filter((line) => {
    const codes = [...line.matchAll(CODE)];
    if (codes.some((m) => mine.has(norm(m[0])))) return false;
    return codes.some(([, letters, gap, digits]) => !NOT_CODES.test(letters!) && (gap !== " " || (letters === letters!.toUpperCase() && !/^(19|20|0)/.test(digits!))));
  }).length;
}
