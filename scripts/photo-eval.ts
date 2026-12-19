// The class photo test (#139, docs/class-photo-test.md): can an image-reading model on the NVIDIA account read a timetable
// photo or scan? Each image in $AI_EVAL_DIR/photos whose name starts with a key in its answers.json (written by hand
// before any model ran) goes to every model, twice. The images and answers stay on the laptop: this repository is public.
//   node --env-file=.env --import tsx scripts/photo-eval.ts                   every model below
//   node --env-file=.env --import tsx scripts/photo-eval.ts --models a,b      only these
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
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
const PROMPT = `This image is a weekly class timetable. List every weekly class session in it as JSON, and nothing else:
{"sessions":[{"code":"ABC1234","weekday":1,"start":"09:00","end":"11:00","location":"Room 1"}]}
- code: the course code as printed, without spaces.
- weekday: 1 = Monday ... 7 = Sunday.
- start, end: 24-hour HH:MM. Afternoon times like 1.30 mean 13:30.
- Merge consecutive 1-hour slots of the same course on the same day into one session.
- location: the room as printed, or "" if none is shown.
List only sessions printed in the image; never guess one.`;

type Session = { code: string; weekday: number; start: string; end: string; location: string };
type Score = { exact: number; wrong: number; missing: number; invented: number; locations: number };

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
function normalise(s: Record<string, unknown>): Session {
  const day = String(s.weekday ?? "").toLowerCase();
  const time = (t: unknown) => String(t ?? "").replace(".", ":").replace(/^(\d):/, "0$1:");
  return {
    code: String(s.code ?? "").replace(/\s+/g, "").toUpperCase(),
    weekday: /^\d$/.test(day) ? Number(day) : DAYS.indexOf(day.slice(0, 3)) + 1,
    start: time(s.start),
    end: time(s.end),
    location: String(s.location ?? ""),
  };
}

function score(expected: Session[], got: Session[]): Score {
  const left = [...got];
  const take = (f: (g: Session) => boolean) => {
    const i = left.findIndex(f);
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const r: Score = { exact: 0, wrong: 0, missing: 0, invented: 0, locations: 0 };
  const loose = (s: string) => s.replace(/\W+/g, "").toLowerCase();
  const unmatched = expected.filter((e) => {
    const g = take((g) => g.code === e.code && g.weekday === e.weekday && g.start === e.start && g.end === e.end);
    if (!g) return true;
    r.exact++;
    if (loose(g.location) === loose(e.location)) r.locations++;
    return false;
  });
  for (const e of unmatched) if (take((g) => g.code === e.code && g.weekday === e.weekday)) r.wrong++; else r.missing++;
  // Left over: an unmerged slot of a real session counts as wrong, anything else as invented.
  for (const g of left) if (expected.some((e) => e.code === g.code && e.weekday === g.weekday)) r.wrong++; else r.invented++;
  return r;
}

{
  const s = (code: string, weekday: number, start: string, end: string): Session => ({ code, weekday, start, end, location: "" });
  assert.deepEqual(score([s("A1", 1, "09:00", "11:00"), s("B2", 2, "13:30", "14:30"), s("C3", 3, "10:00", "11:00")], [s("A1", 1, "09:00", "10:00"), s("A1", 1, "10:00", "11:00"), s("B2", 2, "13:30", "14:30"), s("D4", 4, "09:00", "10:00")]), { exact: 1, wrong: 2, missing: 1, invented: 1, locations: 1 });
  assert.deepEqual(normalise({ code: "AB 12", weekday: "Tuesday", start: "9.00", end: "13:30" }), s("AB12", 2, "09:00", "13:30"));
}

function parseSessions(content: string): Session[] {
  const answer = content.split("</think>").at(-1) ?? "";
  const json = answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1);
  const sessions = (JSON.parse(json) as { sessions?: Record<string, unknown>[] }).sessions;
  if (!Array.isArray(sessions)) throw new Error("no sessions array");
  return sessions.map(normalise);
}

type Call = { content?: string; seconds: number; retries: string[]; score?: Score; error?: string; refused?: boolean; outputTokens?: number };
async function ask(model: string, image: string): Promise<Call> {
  const mime = extname(image) === ".png" ? "image/png" : "image/jpeg";
  const url = `data:${mime};base64,${readFileSync(image).toString("base64")}`;
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, { type: "image_url", image_url: { url } }] }],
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
    if (status === 200) {
      const j = JSON.parse(text) as { choices?: { message?: { content?: string } }[]; usage?: { completion_tokens?: number } };
      return { seconds: seconds(), retries, content: j.choices?.[0]?.message?.content ?? "", outputTokens: j.usage?.completion_tokens };
    }
    const detail = `${status || "network"}: ${text.replace(/\s+/g, " ").slice(0, 200)}`;
    const retryable = status === 0 || status === 429 || status >= 500 || /DEGRADED/.test(text);
    if (!retryable || attempt === 5) return { seconds: seconds(), retries, error: detail, refused: !retryable };
    retries.push(`${status || "network"} after ${seconds()} s`);
    await new Promise((r) => setTimeout(r, attempt * 20_000));
  }
}

const { values } = parseArgs({ options: { models: { type: "string" } } });
if (!process.env.NIM_API_KEY) throw new Error("NIM_API_KEY isn't set: run with node --env-file=.env");
const dir = join(process.env.AI_EVAL_DIR ?? "/tmp/claude-1000/s/954077424187/scratchpad", "photos");
const answers = JSON.parse(readFileSync(join(dir, "answers.json"), "utf8")) as Record<string, { sessions: Record<string, unknown>[] }>;
const images = readdirSync(dir)
  .filter((f) => /\.(png|jpe?g)$/i.test(f) && Object.keys(answers).some((k) => f.startsWith(k)))
  .sort();
if (!images.length) throw new Error(`no images in ${dir} named after a key of answers.json`);
const models = values.models?.split(",") ?? MODELS;
console.log(`${images.length} images × ${models.length} models × ${RUNS} runs`);

// Models side by side (each has its own limits); one model's calls one at a time, so its seconds are its own.
const results = await Promise.all(
  models.map(async (model) => {
    const calls: (Call & { image: string; run: number })[] = [];
    for (let run = 1; run <= RUNS; run++)
      for (const image of images) {
        const key = Object.keys(answers).find((k) => image.startsWith(k)) ?? "";
        const r = await ask(model, join(dir, image));
        const call = { image, run, content: r.content, seconds: r.seconds, retries: r.retries, error: r.error, refused: r.refused, outputTokens: r.outputTokens } as Call & { image: string; run: number };
        if (r.content !== undefined)
          try {
            call.score = score(answers[key]?.sessions.map(normalise) ?? [], parseSessions(r.content));
          } catch (e) {
            call.error = `unreadable answer: ${(e as Error).message}`;
          }
        calls.push(call);
        console.log(`  ${model} run ${run} ${image}: ${call.score ? JSON.stringify(call.score) : call.error} (${call.seconds} s${call.retries.length ? `, retried ${call.retries.join("; ")}` : ""})`);
        if (call.refused) return { model, calls }; // a refused request will be refused again
      }
    return { model, calls };
  }),
);

const total = (k: string) => answers[Object.keys(answers).find((a) => k.startsWith(a)) ?? ""]?.sessions.length ?? 0;
console.log("\n| Model | Image | Run | Exact | Wrong time | Missing | Invented | Location right | Seconds | Retries / errors |");
console.log("|---|---|---|---|---|---|---|---|---|---|");
for (const { model, calls } of results)
  for (const c of calls) {
    const s = c.score;
    const cells = s ? [`${s.exact}/${total(c.image)}`, s.wrong, s.missing, s.invented, `${s.locations}/${s.exact}`] : ["-", "-", "-", "-", "-"];
    console.log(`| ${model} | ${c.image} | ${c.run} | ${cells.join(" | ")} | ${c.seconds} | ${[...c.retries, ...(c.error ? [c.error] : [])].join("; ") || "-"} |`);
  }
console.log("\n| Model | Verdict |\n|---|---|");
for (const { model, calls } of results) {
  const pass = calls.length === RUNS * images.length && calls.every((c) => c.score && c.score.exact === total(c.image) && c.score.wrong === 0 && c.score.invented === 0);
  console.log(`| ${model} | ${pass ? "PASS" : calls.some((c) => c.refused) ? "FAIL (refused)" : "FAIL"} |`);
}
// The raw results stay beside the images: they hold what the timetable says.
writeFileSync(join(dir, `results-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify(results, null, 2));
