// Class Files (M4, #134): what is worked out from a file's text without the AI.

const CODE = /\b([a-z]{2,5})([ -]?)(\d{4,5})\b/gi;
// Words that stand before a year, a time or a room number in timetables.
const NOT_CODES = /^(jan|feb|mar|march|apr|april|may|jun|june|jul|july|aug|sep|sept|oct|nov|dec|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|year|sem|exam|exams|batch|week|time|room|hall|lab|page|intake|from|until|till|for|by|at|in|on|of|to|the|no)$/i;
const norm = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();

/**
 * The Course codes in one line. With a space inside, only capitals count as a code, and not before a year: "SE 3010", not
 * "Final 2026".
 * shortcut: so "SE 2010" with a space isn't found, nor a Course given by name with no code; upgrade if real files do that.
 */
const codesIn = (line: string) =>
  [...line.matchAll(CODE)].filter(([, letters, gap, digits]) => !NOT_CODES.test(letters!) && (gap !== " " || (letters === letters!.toUpperCase() && (digits!.length === 5 || !/^(19|20|0)/.test(digits!)))));

/** How many rows name only Courses the Student doesn't have (F6). Counted here, not by the AI, which counts badly. */
export function otherCourseRows(text: string, myCodes: string[]) {
  const mine = new Set(myCodes.map(norm));
  return text.split("\n").filter((line) => {
    if ([...line.matchAll(CODE)].some((m) => mine.has(norm(m[0])))) return false;
    return codesIn(line).length > 0;
  }).length;
}

// Cells that stand beside a code and aren't a Course's name.
const NOT_NAMES = /^(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?$|^(lecture|tutorial|lab|practical|core|compulsory|optional|elective|credits?|(lecture )?hall|room|lab)\b.{0,8}$|\d{1,2}[:.]\d{2}|\d{4}-\d{2}-\d{2}|^\d/i;
const nameIn = (cell: string) => {
  const name = cell.replace(/^[\s:.,()\[\]–—-]+|[\s:,(\[–—-]+$/g, "").replace(/\s+/g, " ");
  return name.length <= 120 && (name.match(/\p{L}/gu)?.length ?? 0) >= 4 && !NOT_NAMES.test(name) && !codesIn(name).length ? name : "";
};

/**
 * The Courses a file names that the Student doesn't have (#256), in the file's order, each once. The name is what follows
 * the code in its cell, else the next cell, else the one before; empty when none looks like a name. The Student checks
 * and ticks them, so a wrong guess adds nothing.
 */
export function coursesInText(text: string, myCodes: string[]) {
  const mine = new Set(myCodes.map(norm));
  const found = new Map<string, { code: string; name: string }>();
  for (const line of text.split("\n")) {
    const cells = line.split(/\s*\|\s*|\t|\s{2,}/);
    cells.forEach((cell, i) => {
      const codes = codesIn(cell);
      codes.forEach((m, n) => {
        const code = norm(m[0]);
        if (mine.has(code) || found.get(code)?.name) return;
        const after = cell.slice(m.index + m[0].length, codes[n + 1]?.index);
        found.set(code, { code, name: nameIn(after) || (codes.length > 1 ? "" : nameIn(cells[i + 1] ?? "") || nameIn(cells[i - 1] ?? "")) });
      });
    });
  }
  return [...found.values()];
}
