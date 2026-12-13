// Class Files (M4, #134): what is worked out from a file's text without the AI.

/** A course code such as "CS2010", "CS 2010" or "cs-2010". */
const CODE = /\b([a-z]{2,5})[ -]?(\d{4})\b/gi;
// Words that stand before a year or a room number in timetables.
const NOT_CODES = /^(jan|feb|mar|march|apr|april|may|jun|june|jul|july|aug|sep|sept|oct|nov|dec|year|batch|room|hall|lab|page|intake|in|on|of|to|the|no)$/i;
const norm = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();

/**
 * How many rows name only Courses the Student doesn't have (F6). Counted here, not by the AI, which counts badly.
 * shortcut: a row that gives a course's name with no code isn't counted, upgrade if real files leave codes out.
 */
export function otherCourseRows(text: string, myCodes: string[]) {
  const mine = new Set(myCodes.map(norm));
  return text.split("\n").filter((line) => {
    const codes = [...line.matchAll(CODE)].filter((m) => !NOT_CODES.test(m[1]!)).map((m) => norm(m[1]! + m[2]!));
    return codes.length > 0 && !codes.some((c) => mine.has(c));
  }).length;
}
