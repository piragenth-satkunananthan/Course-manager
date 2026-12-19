// Made-up class images for the photo test (#139, docs/class-photo-test.md). Each fixture's data draws its image and is
// its right answers, so the answers exist before any model runs. Codes, rooms and dates are invented; nothing real.
// Writes the images and their entries of answers.json into $AI_EVAL_DIR/photos, keeping every other entry.
//   node --import tsx scripts/photo-fixtures.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

type Session = { code: string; weekday: number; start: string; end: string; location: string };
type Dated = { code: string; title: string; date: string; start: string; end: string; location: string };
type Item = Dated & { say?: string }; // say: the notice's wording, with {title} {code} {when} {location} filled in from the item
type Answers = { note: string; sessions?: Session[]; dated?: Dated[] };

const NOTE = "Made up by scripts/photo-fixtures.ts";
if (!process.env.AI_EVAL_DIR) throw new Error("AI_EVAL_DIR isn't set: the folder with photos/ and answers.json, outside the repository");
const dir = join(process.env.AI_EVAL_DIR, "photos");
const SUBJECTS: Record<string, string> = {
  KLM2041: "Applied Statistics",
  PQR2013: "Database Systems",
  TVX2105: "Embedded Programming",
  NRS2032: "Technical Writing",
  HJW2120: "Numerical Methods",
  BDF2207: "Digital Logic",
  QWE2318: "Software Testing",
  ZXC2150: "Operations Research",
  MNB2264: "Signals and Systems",
  RTY2099: "Professional Ethics",
};

const subject = (code: string) => {
  const s = SUBJECTS[code];
  assert(s, `no subject for ${code}`);
  return s;
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const parts = (iso: string) => iso.split("-").map(Number) as [number, number, number];
const dayName = (iso: string) => new Date(`${iso}T00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
const ordinal = (n: number) => `${n}${[11, 12, 13].includes(n) ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const pad = (n: number) => String(n).padStart(2, "0");
// "13:30" → "1.30 p.m."; noon is written "12.00 noon" as on printed exam lists.
function ampm(t: string, short = false) {
  const [h, m] = t.split(":").map(Number) as [number, number];
  const suffix = h === 12 && m === 0 ? (short ? "pm" : "noon") : h < 12 ? (short ? "am" : "a.m.") : short ? "pm" : "p.m.";
  return `${h % 12 || 12}.${pad(m)}${short ? "" : " "}${suffix}`;
}
const fill = (it: Item, when: string) =>
  (it.say ?? "").replace("{title}", it.title).replace("{code}", it.code).replace("{when}", when).replace("{location}", it.location);
const answer = (items: Item[]): Dated[] => items.map(({ code, title, date, start, end, location }) => ({ code, title, date, start, end, location }));

// a. Days as rows, hours as columns, one lunch column down every day.
const gridSessions: Session[] = [
  { code: "KLM2041", weekday: 1, start: "08:00", end: "10:00", location: "B204" },
  { code: "PQR2013", weekday: 1, start: "10:00", end: "12:00", location: "Lab 3" },
  { code: "TVX2105", weekday: 2, start: "09:00", end: "11:00", location: "A110" },
  { code: "KLM2041", weekday: 2, start: "13:00", end: "15:00", location: "Lab 2" },
  { code: "NRS2032", weekday: 3, start: "08:00", end: "10:00", location: "Hall C" },
  { code: "PQR2013", weekday: 3, start: "14:00", end: "16:00", location: "B204" },
  { code: "TVX2105", weekday: 4, start: "13:00", end: "16:00", location: "Lab 1" },
  { code: "NRS2032", weekday: 5, start: "10:00", end: "12:00", location: "A110" },
  { code: "HJW2120", weekday: 5, start: "13:00", end: "15:00", location: "B106" },
];
function gridHtml(sessions: Session[]) {
  const hour = (t: string) => Number(t.slice(0, 2));
  for (const s of sessions) assert(s.start.endsWith(":00") && s.end.endsWith(":00") && (hour(s.end) <= 12 || hour(s.start) >= 13), `${s.code} must sit on whole hours, off lunch`);
  const head = Array.from({ length: 10 }, (_, i) => `<th>${pad(8 + i)}:00–${pad(9 + i)}:00</th>`).join("");
  const rows = DAY.slice(1, 6).map((name, i) => {
    const cells: string[] = [];
    for (let h = 8; h < 18; ) {
      const s = sessions.find((s) => s.weekday === i + 1 && hour(s.start) === h);
      if (h === 12) cells.push(i === 0 ? `<td rowspan="5" class="lunch">L<br>U<br>N<br>C<br>H</td>` : "");
      else if (s) cells.push(`<td colspan="${hour(s.end) - h}" class="s"><b>${s.code}</b><br>${s.location.startsWith("Lab") ? "Practical" : "Lecture"}<br>${s.location}</td>`);
      else cells.push("<td></td>");
      h = s ? hour(s.end) : h + 1;
    }
    return `<tr><th class="day">${name.toUpperCase()}</th>${cells.join("")}</tr>`;
  });
  const legend = [...new Set(sessions.map((s) => s.code))].map((c) => `<span><b>${c}</b> ${subject(c)}</span>`).join("");
  return `<style>body{font:15px "Liberation Sans";margin:24px;background:#fff}h1{font-size:22px;margin:0}h2{font-size:16px;font-weight:normal;margin:4px 0 14px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #333;padding:6px;text-align:center;height:62px}th{background:#dde6f0;font-size:13px}
.day{width:110px}.s{background:#fdf3c4}.lunch{background:#eee;font-weight:bold;width:40px;letter-spacing:2px}.legend{margin-top:14px;display:flex;flex-wrap:wrap;gap:8px 28px}</style>
<h1>WEEKLY TIMETABLE — LEVEL 2, SEMESTER 1 (2027)</h1><h2>Intake 2026 · Valid from 4 January 2027 · All sessions weekly unless announced</h2>
<table><tr><th>Day / Time</th>${head}</tr>${rows.join("")}</table><div class="legend">${legend}</div>`;
}

// b. A final exam list over three weeks of January 2027, one date style throughout.
const AM = { start: "09:00", end: "12:00" };
const PM = { start: "13:30", end: "16:30" };
const examItems: Item[] = [
  { code: "KLM2041", date: "2027-01-11", ...AM, location: "Main Hall" },
  { code: "PQR2013", date: "2027-01-12", ...PM, location: "Hall B" },
  { code: "TVX2105", date: "2027-01-14", ...AM, location: "Main Hall" },
  { code: "NRS2032", date: "2027-01-15", ...PM, location: "Hall C" },
  { code: "HJW2120", date: "2027-01-18", ...AM, location: "Hall B" },
  { code: "BDF2207", date: "2027-01-18", ...PM, location: "Main Hall" },
  { code: "QWE2318", date: "2027-01-20", ...AM, location: "Hall C" },
  { code: "ZXC2150", date: "2027-01-22", ...PM, location: "Hall B" },
  { code: "MNB2264", date: "2027-01-26", ...AM, location: "Main Hall" },
  { code: "RTY2099", date: "2027-01-28", start: "09:00", end: "11:00", location: "Hall C" },
].map((it) => ({ ...it, title: subject(it.code) }));
function examHtml(items: Item[]) {
  const dMonY = (iso: string) => { const [y, m, d] = parts(iso); return `${pad(d)}-${MON[m - 1]}-${y}`; };
  const rows = items.map((it) => `<tr><td>${dMonY(it.date)}</td><td>${dayName(it.date)}</td><td>${ampm(it.start)} - ${ampm(it.end)}</td><td>${it.code}</td><td class="l">${it.title}</td><td>${it.location}</td></tr>`);
  return `<style>body{font:16px "Nimbus Sans";margin:30px;background:#fff}h1{text-align:center;font-size:21px;margin:0}p{text-align:center;margin:4px 0 16px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:8px 10px;text-align:center}th{background:#e8e8e8}.l{text-align:left}small{display:block;margin-top:14px}</style>
<h1>FINAL EXAMINATIONS — SEMESTER 1</h1><p>Level 2 · Time Table of Examinations · January 2027</p>
<table><tr><th>Date</th><th>Day</th><th>Time</th><th>Course Code</th><th>Subject</th><th>Hall</th></tr>${rows.join("")}</table>
<small>Candidates must be seated 15 minutes before the start of each paper. Bring your student record book.</small>`;
}

// c. Day-first dates: five of them read as a different, real date if taken month first.
const dmyItems: Item[] = [
  { code: "PQR2013", date: "2027-02-03", start: "09:30", end: "11:30", location: "Room A110" },
  { code: "KLM2041", date: "2027-02-05", start: "14:00", end: "16:00", location: "Room A110" },
  { code: "HJW2120", date: "2027-02-08", start: "09:30", end: "11:30", location: "Lab 2" },
  { code: "NRS2032", date: "2027-02-10", start: "14:00", end: "16:00", location: "Room B204" },
  { code: "BDF2207", date: "2027-02-12", start: "09:30", end: "11:30", location: "Room A110" },
  { code: "TVX2105", date: "2027-02-16", start: "14:00", end: "16:00", location: "Lab 1" },
  { code: "QWE2318", date: "2027-02-18", start: "09:30", end: "11:30", location: "Room B204" },
  { code: "MNB2264", date: "2027-02-23", start: "14:00", end: "16:00", location: "Room A110" },
].map((it) => ({ ...it, title: subject(it.code) }));
function dmyHtml(items: Item[]) {
  const dmy = (iso: string) => { const [y, m, d] = parts(iso); return `${pad(d)}/${pad(m)}/${y}`; };
  const dots = (t: string) => t.replace(":", ".");
  const rows = items.map((it, i) => `<tr><td>${i + 1}</td><td>${it.code}</td><td class="l">${it.title}</td><td>${dmy(it.date)}</td><td>${dots(it.start)} – ${dots(it.end)}</td><td>${it.location}</td></tr>`);
  return `<style>body{font:17px "Liberation Serif";margin:36px;background:#fcfcf8}h1{font-size:22px;text-align:center;margin:0 0 4px;text-decoration:underline}
h2{font-size:17px;text-align:center;font-weight:normal;margin:0 0 18px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:7px 9px;text-align:center}.l{text-align:left}</style>
<h1>REPEAT EXAMINATIONS 2027</h1><h2>Schedule for Level 2 repeat candidates (dates are day/month/year)</h2>
<table><tr><th>No.</th><th>Course Code</th><th>Course Title</th><th>Date</th><th>Time</th><th>Venue</th></tr>${rows.join("")}</table>`;
}

// d. A handwritten notice naming subjects only (no codes); the year is in its heading.
const handItems: Item[] = [
  { code: "", title: "Data Structures", date: "2027-02-11", start: "10:00", end: "11:00", location: "Lab 3", say: "{title} CA test: {when}, {location}" },
  { code: "", title: "Operating Systems", date: "2027-02-15", start: "16:00", end: "", location: "", say: "{title} lab report due {when} (upload to the class page)" },
  { code: "", title: "Computer Networks", date: "2027-02-17", start: "13:00", end: "15:00", location: "Room B106", say: "{title} lecture moved to {when}, {location}" },
];
function handHtml(items: Item[]) {
  const when = (it: Item) => `${dayName(it.date)} ${ordinal(parts(it.date)[2])} ${MON[parts(it.date)[1] - 1]}, ${ampm(it.start, true)}${it.end ? ` – ${ampm(it.end, true)}` : ""}`;
  const lines = items.map((it, i) => `<p>${i + 1}. ${fill(it, when(it))}</p>`).join("");
  return `<style>body{margin:0;padding:50px;background:#6b5a4a}div{font:34px/58px "Z003";color:#1f2a5a;background:#f4ecd6 repeating-linear-gradient(transparent 0 57px,#b9c7dd 57px 58px);
padding:40px 60px;transform:rotate(-1.6deg);box-shadow:6px 8px 18px #0006}h1{font:inherit;font-size:46px;text-align:center;margin:0 0 10px;text-decoration:underline}p{margin:0 0 6px}</style>
<div><h1>Notice to Level 2 students — Semester 1, 2027</h1>${lines}<p style="text-align:right">— Class rep</p></div>`;
}

// e. A dark-mode phone screenshot of a chat message; dates are d/m without a year, the year is in the chat's date chip.
const chatItems: Item[] = [
  { code: "KLM2041", title: "", date: "2027-02-22", start: "08:30", end: "", location: "Room B204", say: "{code} quiz – {when}, {location}" },
  { code: "PQR2013", title: "", date: "2027-02-24", start: "23:59", end: "", location: "", say: "{code} assignment due {when} (online)" },
  { code: "TVX2105", title: "", date: "2027-02-25", start: "13:00", end: "16:00", location: "Lab 1", say: "{code} practical exam – {when}, {location}" },
  { code: "NRS2032", title: "", date: "2027-02-27", start: "07:00", end: "", location: "Main gate", say: "{code} field visit – {when}, meet at the {location}" },
];
function chatHtml(items: Item[]) {
  const when = (it: Item) => { const [, m, d] = parts(it.date); return `${dayName(it.date).slice(0, 3)} ${pad(d)}/${pad(m)}, ${ampm(it.start, true)}${it.end ? `–${ampm(it.end, true)}` : ""}`; };
  const lines = items.map((it) => `<li>${fill(it, when(it))}</li>`).join("");
  return `<style>body{margin:0;width:1080px;height:2340px;background:#0b141a;color:#e9edef;font:38px/1.4 "Noto Sans";overflow:hidden}
.bar{display:flex;justify-content:space-between;padding:22px 48px;font-size:34px}.head{background:#202c33;padding:30px 40px;font-size:42px}.head small{display:block;font-size:30px;color:#8696a0}
.chip{margin:50px auto 30px;width:fit-content;background:#182229;color:#8696a0;padding:10px 28px;border-radius:14px;font-size:30px}
.msg{background:#005c4b;margin:0 40px 0 160px;padding:26px 30px 14px;border-radius:22px}.msg ul{margin:10px 0;padding-left:44px}.msg li{margin-bottom:12px}
.t{text-align:right;font-size:26px;color:#a8c7bf}.input{position:absolute;bottom:40px;left:30px;right:30px;background:#202c33;border-radius:60px;padding:28px 44px;color:#8696a0}</style>
<div class="bar"><span>22:31</span><span>5G ▂▄▆ 87%</span></div><div class="head">L2 Batch – Class Updates<small>Class Rep, you and 61 others</small></div>
<div class="chip">Friday, 19 February 2027</div>
<div class="msg">📌 Reminders for next week:<ul>${lines}</ul>Please share with anyone not in this group.<div class="t">10:24 pm ✓✓</div></div>
<div class="input">Message</div>`;
}

const rendered = [
  { key: "grid-rows", html: gridHtml(gridSessions), width: 1500, scale: 2, answers: { note: `${NOTE}: days as rows, hours as columns, lunch column`, sessions: gridSessions } },
  { key: "exam-list", html: examHtml(examItems), width: 1200, scale: 2, answers: { note: `${NOTE}: final exam list, dd-Mon-yyyy, a.m./p.m. times`, dated: answer(examItems) } },
  { key: "exam-list-dmy", html: dmyHtml(dmyItems), width: 1100, scale: 2, answers: { note: `${NOTE}: dd/mm/yyyy day-first dates, 5 with day <= 12`, dated: answer(dmyItems) } },
  { key: "notice-hand", html: handHtml(handItems), width: 1500, scale: 1.5, answers: { note: `${NOTE}: handwritten-style notice, subjects without codes, year only in the heading`, dated: answer(handItems) } },
  { key: "screenshot", html: chatHtml(chatItems), width: 1080, height: 2340, scale: 1, answers: { note: `${NOTE}: dark-mode phone screenshot, d/m dates without a year`, dated: answer(chatItems) } },
];

const magick = (...args: string[]) => execFileSync("magick", args, { encoding: "utf8" });
const size = (file: string) => magick("identify", "-format", "%w %h", file).split(" ").map(Number) as [number, number];
// Damaged copies: each gets its own key, holding a copy of its source's answers.
const derived: { key: string; from: string; note: string; make: (src: string, out: string) => void }[] = [
  ...["grid-rows", "exam-list"].map((from) => ({
    key: `${from}-wa`,
    from,
    note: "WhatsApp-style copy: 1600 px, JPEG quality 55, slight sharpening",
    make: (src: string, out: string) => void magick(src, "-resize", "1600x1600>", "-unsharp", "0x0.7+0.6+0.01", "-quality", "55", out),
  })),
  {
    key: "screen-photo",
    from: "exam-list",
    note: "the exam list photographed off a laptop screen: skew, glare, moire, noise, blur, JPEG",
    make: (src: string, out: string) => {
      const flat = join(dir, "..", "screen-flat.png");
      magick(src, "-resize", "1800x", "-bordercolor", "#151515", "-border", "60", flat);
      const [w, h] = size(flat);
      const [gw, gh] = [Math.round(w * 0.8), Math.round(h * 0.8)];
      magick(
        flat,
        "-virtual-pixel", "background", "-background", "#2b2622",
        "-distort", "Perspective", `0,0 ${w * 0.06},${h * 0.07}  ${w},0 ${w * 0.97},${h * 0.01}  0,${h} ${w * 0.02},${h * 0.95}  ${w},${h} ${w * 0.9},${h * 0.9}`,
        "(", "-size", `${gw}x${gh}`, "radial-gradient:white-black", "-evaluate", "multiply", "0.45", ")", "-geometry", `+${Math.round(w * 0.35)}-${Math.round(h * 0.1)}`, "-compose", "Screen", "-composite",
        "(", "-size", `${w}x${h}`, "xc:", "-fx", "0.93+0.07*sin(i*1.31+j*0.17)*sin(j*1.27)", ")", "-compose", "Multiply", "-composite",
        "-attenuate", "0.35", "+noise", "Gaussian", "-blur", "0x1.1", "-quality", "70", out,
      );
    },
  },
];

const file = join(dir, "answers.json");
const before = (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}) as Record<string, Answers>;
const after: Record<string, Answers> = { ...before };
const keys = [...rendered.map((f) => f.key), ...derived.map((f) => f.key)];
// Never overwrite an entry written by hand (the real timetable's).
for (const k of keys) assert(!before[k] || before[k].note?.startsWith(NOTE), `answers.json already has a hand-written "${k}"`);

const browser = await chromium.launch();
for (const f of rendered) {
  const page = await browser.newPage({ viewport: { width: f.width, height: f.height ?? 100 }, deviceScaleFactor: f.scale });
  await page.setContent(`<!doctype html><meta charset="utf-8">${f.html}`);
  await page.screenshot({ path: join(dir, `${f.key}.png`), fullPage: !f.height });
  await page.close();
  after[f.key] = f.answers;
}
await browser.close();
for (const f of derived) {
  f.make(join(dir, `${f.from}.png`), join(dir, `${f.key}.jpg`));
  after[f.key] = { ...after[f.from], note: `${NOTE}: ${f.note}` };
}
writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`);
const written = JSON.parse(readFileSync(file, "utf8")) as Record<string, Answers>;
for (const k of Object.keys(before)) if (!keys.includes(k)) assert.deepEqual(written[k], before[k], `"${k}" must stay as it was`);
for (const k of keys) console.log(`${k}: ${(after[k]?.sessions?.length ?? 0) + (after[k]?.dated?.length ?? 0)} items`);
