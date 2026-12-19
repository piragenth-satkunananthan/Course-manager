// The class photo test (#139, docs/class-photo-test.md): can an image-reading model on the NVIDIA account read a timetable
// photo or scan? Each image in $AI_EVAL_DIR/photos whose name starts with a key in its answers.json (written by hand, or
// by scripts/photo-fixtures.ts, before any model ran) goes to every model, twice. The images and answers stay on the
// laptop: this repository is public.
//   node --env-file=.env --import tsx scripts/photo-eval.ts                   every model below
//   node --env-file=.env --import tsx scripts/photo-eval.ts --models a,b      only these
//   node --env-file=.env --import tsx scripts/photo-eval.ts --images a,b      only images whose names start with these
//   node --env-file=.env --import tsx scripts/photo-eval.ts --probe           one tiny image per model: does NVIDIA take images yet?
import assert from "node:assert/strict";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { parseArgs } from "node:util";
import { Agent, fetch } from "undici";

// From /models on 2026-12-19: every chat model that might take an image. One that refuses is recorded as such.
const MODELS = [
  "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "google/gemma-3-12b-it",
  "google/gemma-3-4b-it",
  "qwen/qwen4-35b-a3b",
  "moonshotai/kimi-k3.1-pro",
  "nvidia/cosmos-reason2-8b",
];
const RUNS = 2;
const TIMEOUT_MS = 600_000;
// NIM sends headers only once the whole answer is written, after Node's own 300 s limit (as in nim-client.ts).
const longCalls = new Agent({ headersTimeout: TIMEOUT_MS, bodyTimeout: TIMEOUT_MS });
// One prompt for every image: the app won't know in advance whether a picture holds weekly classes or dated items.
const PROMPT = `This image may show weekly classes, dated items (exams, tests, deadlines, moved classes), or both. List them as JSON, and nothing else:
{"sessions":[{"code":"ABC1234","weekday":1,"start":"09:00","end":"11:00","location":"Room 1"}],
"dated":[{"code":"ABC1234","title":"Subject name","date":"2027-01-12","start":"09:00","end":"12:00","location":"Hall A"}]}
sessions: classes that repeat every week.
- weekday: 1 = Monday ... 7 = Sunday.
- Merge consecutive 1-hour slots of the same course on the same day into one session.
dated: exams, tests, deadlines and moved or extra classes, each on one date. Not the date a timetable starts or was issued.
- date: YYYY-MM-DD. Dates written d/m/y are day first: 05/02/2027 is 5 February 2027. If the year is not printed with the date, use the year printed elsewhere in the image, else 2027.
- title: the subject or item as printed.
- A single time, like a deadline, is the start; end is "".
Both:
- code: the course code as printed, without spaces, or "" if none is printed.
- start, end: 24-hour HH:MM, or "" when not printed. Afternoon times like 1.30 mean 13:30.
- location: the room or hall as printed, or "" if none is shown.
List only what is printed in the image; never guess. Use [] for an empty list.`;

type Session = { code: string; weekday: number; start: string; end: string; location: string };
type Dated = { code: string; title: string; date: string; start: string; end: string; location: string };
type Found = { sessions: Session[]; dated: Dated[] };
type Tally = { exact: number; wrong: number; missing: number; invented: number; locations: number };
type Score = { exact: number; wrongTime: number; wrongDate: number; missing: number; invented: number; locations: number };

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const code = (c: unknown) => String(c ?? "").replace(/\s+/g, "").toUpperCase();
const time = (t: unknown) => String(t ?? "").trim().replace(".", ":").replace(/^(\d):/, "0$1:");
function normalise(s: Record<string, unknown>): Session {
  const day = String(s.weekday ?? "").toLowerCase();
  return {
    code: code(s.code),
    weekday: /^\d$/.test(day) ? Number(day) : DAYS.indexOf(day.slice(0, 3)) + 1,
    start: time(s.start),
    end: time(s.end),
    location: String(s.location ?? ""),
  };
}
const normaliseDated = (d: Record<string, unknown>): Dated => ({
  code: code(d.code),
  title: String(d.title ?? ""),
  date: String(d.date ?? "").trim(),
  start: time(d.start),
  end: time(d.end),
  location: String(d.location ?? ""),
});

const loose = (s: string) => s.replace(/[^a-z0-9]/gi, "").toLowerCase();
// same: the answer names the expected item; exact: and gets its day or date and times right.
function tally<T extends { location: string }>(expected: T[], got: T[], same: (g: T, e: T) => boolean, exact: (g: T, e: T) => boolean): Tally {
  const left = [...got];
  const take = (f: (g: T) => boolean) => {
    const i = left.findIndex(f);
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const r: Tally = { exact: 0, wrong: 0, missing: 0, invented: 0, locations: 0 };
  const unmatched = expected.filter((e) => {
    const g = take((g) => same(g, e) && exact(g, e));
    if (!g) return true;
    r.exact++;
    if (loose(g.location) === loose(e.location)) r.locations++;
    return false;
  });
  for (const e of unmatched) if (take((g) => same(g, e))) r.wrong++; else r.missing++;
  // Left over: an unmerged slot or a second date of a real item counts as wrong, anything else as invented.
  for (const g of left) if (expected.some((e) => same(g, e))) r.wrong++; else r.invented++;
  return r;
}
const sameSession = (g: Session, e: Session) => g.code === e.code && g.weekday === e.weekday;
const exactSession = (g: Session, e: Session) => g.start === e.start && g.end === e.end;
// A dated item printed without a code (a notice naming only the subject) is known by its title's letters and digits.
// A code the model adds to such an item is made up, so it doesn't match.
const sameDated = (g: Dated, e: Dated) => (e.code ? g.code === e.code : g.code === "" && loose(e.title) !== "" && loose(g.title).includes(loose(e.title)));
const exactDated = (g: Dated, e: Dated) => g.date === e.date && g.start === e.start && g.end === e.end;
function score(expected: Found, got: Found): Score {
  const s = tally(expected.sessions, got.sessions, sameSession, exactSession);
  const d = tally(expected.dated, got.dated, sameDated, exactDated);
  return { exact: s.exact + d.exact, wrongTime: s.wrong, wrongDate: d.wrong, missing: s.missing + d.missing, invented: s.invented + d.invented, locations: s.locations + d.locations };
}
// The longest key wins, so exam-list-dmy.png is not scored against exam-list.
const keyOf = (image: string, keys: string[]) => keys.filter((k) => image.startsWith(k)).sort((a, b) => b.length - a.length)[0];

{
  const s = (code: string, weekday: number, start: string, end: string): Session => ({ code, weekday, start, end, location: "" });
  assert.deepEqual(tally([s("A1", 1, "09:00", "11:00"), s("B2", 2, "13:30", "14:30"), s("C3", 3, "10:00", "11:00")], [s("A1", 1, "09:00", "10:00"), s("A1", 1, "10:00", "11:00"), s("B2", 2, "13:30", "14:30"), s("D4", 4, "09:00", "10:00")], sameSession, exactSession), { exact: 1, wrong: 2, missing: 1, invented: 1, locations: 1 });
  assert.deepEqual(normalise({ code: "AB 12", weekday: "Tuesday", start: "9.00", end: "13:30" }), s("AB12", 2, "09:00", "13:30"));
  const d = (code: string, title: string, date: string, start: string, end = ""): Dated => ({ code, title, date, start, end, location: "" });
  const expected = [d("X1", "", "2027-02-03", "09:00", "12:00"), d("", "Data Structures", "2027-02-11", "10:00", "11:00"), d("Y2", "", "2027-02-05", "14:00"), d("Z3", "", "2027-02-08", "09:00")];
  const got = [d("X1", "Anything", "2027-02-03", "09:00", "12:00"), d("", "CA test - data structures", "2027-02-11", "10:00", "11:00"), d("Y2", "", "2027-05-02", "14:00"), d("W4", "", "2027-02-09", "09:00"), d("", "Something else", "2027-02-11", "10:00", "11:00"), d("Q9", "Data Structures", "2027-02-11", "10:00", "11:00")];
  assert.deepEqual(score({ sessions: [], dated: expected }, { sessions: [], dated: got }), { exact: 2, wrongTime: 0, wrongDate: 1, missing: 1, invented: 3, locations: 2 });
  assert.equal(keyOf("exam-list-dmy.png", ["exam-list", "exam-list-dmy", "timetable"]), "exam-list-dmy");
  assert.equal(keyOf("exam-list-dmy.png", ["exam-list-dmy", "exam-list"]), "exam-list-dmy");
  assert.equal(keyOf("exam-list.png", ["exam-list-dmy", "exam-list"]), "exam-list");
}

function parseAnswer(content: string): Found {
  const answer = content.split("</think>").at(-1) ?? "";
  const json = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as { sessions?: unknown; dated?: unknown };
  if (!Array.isArray(json.sessions) && !Array.isArray(json.dated)) throw new Error("no sessions or dated array");
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  return { sessions: list(json.sessions).map(normalise), dated: list(json.dated).map(normaliseDated) };
}

type Call = { content?: string; seconds: number; retries: string[]; score?: Score; error?: string; refused?: boolean; outputTokens?: number };
async function ask(model: string, url: string, prompt = PROMPT, tries = 5): Promise<Call> {
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url } }] }],
    temperature: 0,
    max_tokens: 12_000,
  });
  const retries: string[] = [];
  for (let attempt = 1; ; attempt++) {
    const start = performance.now();
    const seconds = () => Math.round((performance.now() - start) / 100) / 10;
    let status = 0;
    let text = "";
    try {
      const res = await fetch(`${process.env.NIM_BASE_URL ?? "https://integrate.api.nvidia.com/v1"}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.NIM_API_KEY}`, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        dispatcher: longCalls,
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      text = (e as Error).message;
    }
    if (status === 200)
      try {
        const j = JSON.parse(text) as { choices?: { message?: { content?: string } }[]; usage?: { completion_tokens?: number } };
        return { seconds: seconds(), retries, content: j.choices?.[0]?.message?.content ?? "", outputTokens: j.usage?.completion_tokens };
      } catch {
        status = 0; // a 200 that breaks off or isn't JSON: tried again like a network error
      }
    const detail = `${status || "network"}: ${text.replace(/\s+/g, " ").slice(0, 200)}`;
    const retryable = status === 0 || status === 429 || status >= 500 || /DEGRADED/.test(text);
    if (!retryable || attempt === tries) return { seconds: seconds(), retries, error: detail, refused: !retryable };
    retries.push(`${status || "network"} after ${seconds()} s`);
    await new Promise((r) => setTimeout(r, attempt * 20_000));
  }
}

const { values } = parseArgs({ options: { models: { type: "string" }, images: { type: "string" }, probe: { type: "boolean" } } });
if (!process.env.NIM_API_KEY) throw new Error("NIM_API_KEY isn't set: run with node --env-file=.env");
const models = values.models?.split(",") ?? MODELS;
if (values.probe) {
  // A 32 × 32 white PNG: enough for NVIDIA's image screening to answer 200, or 503 while it is down. One try each.
  const tiny = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKUlEQVRIx+3NMQEAAAjDMMC/52ECvlRA00nqs3m9AwAAAAAAAAAAgMMWx/EDPQBdergAAAAASUVORK5CYII=";
  await Promise.all(models.map(async (m) => { const r = await ask(m, tiny, "What colour is this image? One word.", 1); console.log(`${m}: ${r.error ?? "200"} (${r.seconds} s)`); }));
  process.exit(0);
}
if (!process.env.AI_EVAL_DIR) throw new Error("AI_EVAL_DIR isn't set: the folder with photos/ and answers.json, outside the repository");
const dir = join(process.env.AI_EVAL_DIR, "photos");
const answers = JSON.parse(readFileSync(join(dir, "answers.json"), "utf8")) as Record<string, { sessions?: Record<string, unknown>[]; dated?: Record<string, unknown>[] }>;
const keys = Object.keys(answers);
const only = values.images?.split(",");
const images = readdirSync(dir)
  .filter((f) => /\.(png|jpe?g)$/i.test(f) && keyOf(f, keys) && (!only || only.some((p) => f.startsWith(p))))
  .sort();
if (!images.length) throw new Error(`no images in ${dir} named after a key of answers.json`);
const expected = (image: string): Found => {
  const a = answers[keyOf(image, keys) ?? ""];
  return { sessions: (a?.sessions ?? []).map(normalise), dated: (a?.dated ?? []).map(normaliseDated) };
};
const total = (image: string) => { const e = expected(image); return e.sessions.length + e.dated.length; };
console.log(`${images.length} images × ${models.length} models × ${RUNS} runs`);
// The raw results stay beside the images (they hold what the timetable says), one line per call as it ends, so a stopped run keeps them.
const log = join(dir, `results-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);

// Models side by side (each has its own limits); one model's calls one at a time, so its seconds are its own.
const results = await Promise.all(
  models.map(async (model) => {
    const calls: (Call & { image: string; run: number })[] = [];
    for (let run = 1; run <= RUNS; run++)
      for (const image of images) {
        const file = join(dir, image);
        const r = await ask(model, `data:${extname(image) === ".png" ? "image/png" : "image/jpeg"};base64,${readFileSync(file).toString("base64")}`);
        const call = { image, run, content: r.content, seconds: r.seconds, retries: r.retries, error: r.error, refused: r.refused, outputTokens: r.outputTokens } as Call & { image: string; run: number };
        if (r.content !== undefined)
          try {
            call.score = score(expected(image), parseAnswer(r.content));
          } catch (e) {
            call.error = `unreadable answer: ${(e as Error).message}`;
          }
        calls.push(call);
        appendFileSync(log, `${JSON.stringify({ model, ...call })}\n`);
        console.log(`  ${model} run ${run} ${image}: ${call.score ? JSON.stringify(call.score) : call.error} (${call.seconds} s${call.retries.length ? `, retried ${call.retries.join("; ")}` : ""})`);
        if (call.refused) return { model, calls }; // the same request would be refused again
      }
    return { model, calls };
  }),
);

console.log("\n| Model | Image | Run | Exact | Wrong time | Wrong date | Missing | Invented | Location right | Seconds | Retries / errors |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|");
for (const { model, calls } of results) {
  for (const c of calls) {
    const s = c.score;
    const cells = s ? [`${s.exact}/${total(c.image)}`, s.wrongTime, s.wrongDate, s.missing, s.invented, `${s.locations}/${s.exact}`] : ["-", "-", "-", "-", "-", "-"];
    console.log(`| ${model} | ${c.image} | ${c.run} | ${cells.join(" | ")} | ${c.seconds} | ${[...c.retries, ...(c.error ? [c.error] : [])].join("; ") || "-"} |`);
  }
  // The total counts every call made, so an unanswered image shows as items not exact.
  const sum = (f: (s: Score) => number) => calls.reduce((n, c) => n + (c.score ? f(c.score) : 0), 0);
  const seconds = Math.round(calls.reduce((n, c) => n + c.seconds, 0) / Math.max(calls.length, 1));
  const errors = calls.filter((c) => c.error).length;
  console.log(`| ${model} | **total** | - | ${sum((s) => s.exact)}/${calls.reduce((n, c) => n + total(c.image), 0)} | ${sum((s) => s.wrongTime)} | ${sum((s) => s.wrongDate)} | ${sum((s) => s.missing)} | ${sum((s) => s.invented)} | ${sum((s) => s.locations)}/${sum((s) => s.exact)} | ${seconds} average | ${errors} of ${calls.length} calls failed |`);
}
console.log("\n| Model | Verdict |\n|---|---|");
for (const { model, calls } of results) {
  const pass = calls.length === RUNS * images.length && calls.every((c) => c.score && c.score.exact === total(c.image) && c.score.wrongTime + c.score.wrongDate === 0 && c.score.invented === 0);
  // Says why a request was refused (404 not on this account, 400 too large, ...), never guesses "doesn't take images".
  const refused = calls.find((c) => c.refused);
  console.log(`| ${model} | ${pass ? "PASS" : refused ? `not measured: refused ${refused.error?.slice(0, 120)}` : "FAIL"} |`);
}
