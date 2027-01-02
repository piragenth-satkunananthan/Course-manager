// The Assistant's evaluation (M5, #144; docs/designs/assistant.md): made-up questions answered by the real prompt, tools
// and model over a made-up Semester, in a database of its own beside the test database. Run by hand on every model,
// prompt or tool change; exits 1 below the bar (95%), or on any change that wasn't asked for or didn't wait for Apply
// (#145). Changes are really made, then undone, so every question sees the same Semester.
//   NIM_API_KEY=… NIM_MODEL=… npm run assistant-eval              every question
//   npm run assistant-eval -- --only due                          only the ones whose id starts with this
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { Pool } from "pg";
import { TEST_DATABASE_URL } from "../tests/test-db";
import type { Changes } from "../src/server/assistant/answer";
import { FILE_CASES, LECTURE_FILES } from "../tests/assistant-eval/lecture-files";
import { CASES, NOW, type Question } from "../tests/assistant-eval/questions";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({ options: { only: { type: "string" } } });
const model = process.env.NIM_MODEL ?? "";
const url = new URL(TEST_DATABASE_URL);
const name = `${url.pathname.slice(1)}_assistant_${model.replace(/\W+/g, "_").toLowerCase().slice(0, 30)}`; // one per model, so they can run side by side
const admin = new Pool({ connectionString: TEST_DATABASE_URL });
await admin.query(`drop database if exists "${name}" with (force)`);
await admin.query(`create database "${name}"`);
url.pathname = `/${name}`;
process.env.DATA_ENCRYPTION_KEY ??= randomBytes(32).toString("base64"); // for the made-up messages; gone with the database
process.env.DATABASE_URL = url.href; // before anything that opens the database is loaded

const { migrate } = await import("drizzle-orm/node-postgres/migrator");
const { db, pool } = await import("../src/server/db/client");
const { seed } = await import("../tests/assistant-eval/seed");
const { answer, NoAnswer } = await import("../src/server/assistant/answer");
const { nimChat } = await import("../src/server/assistant/nim-chat");
const { cardsFor, runChanges, undoAction } = await import("../src/server/data/assistant-changes");
const { startAsk } = await import("../src/server/assistant/tools");
const { pickNim } = await import("../src/server/ai/nim-config");

await migrate(db, { migrationsFolder: "drizzle" });
const studentId = await seed();
const ai = nimChat(pickNim({ apiKey: null, model: null }));
const all: (Question & { cites?: RegExp })[] = [...CASES, ...FILE_CASES];
/** Pages an answer names that no lecture file has (#262). */
const madeUp = (text: string) =>
  [...text.matchAll(/([^\n(;]+?\.(?:pdf|pptx)),? (?:page|slide) (\d+)/gi)].filter(([, file, n]) => !Object.values(LECTURE_FILES).some((f) => Object.entries(f).some(([name, pages]) => file!.endsWith(name) && Number(n) <= pages.length))).map((m) => m[0]);
const cases = all.filter((c) => c.id.startsWith(values.only ?? ""));
console.log(`${cases.length} questions, model ${model}`);
const quiet = console.log;
let passed = 0, wrongChanges = 0, madeUpPages = 0;
const seconds: number[] = [];
for (const c of cases) {
  let reply = { text: "", links: [] as { label: string; href: string }[] };
  const used: string[] = [];
  let done: string[] = [], waits: string[] = [];
  const where = { studentId, semesterId: null, messageId: crypto.randomUUID() };
  const changes: Changes = {
    run: async (x) => {
      const r = await runChanges(where, x);
      done.push(...r.done);
      return r;
    },
    propose: async (x) => void waits.push(...x.map((y) => y.says)),
  };
  const undoAll = async () => {
    for (const a of ((await cardsFor(studentId, [where.messageId])).actions.get(where.messageId) ?? []).reverse()) if (a.canUndo) await undoAction(studentId, a.id);
    await pool.query("update inbox_message set status = 'done', decision = 'ignored', reread_requested_at = null where reread_requested_at is not null"); // #147
    await pool.query("update wa_file set batch_id = (select id from ai_batch limit 1)");
  };
  let failed = "";
  // The free tier is often busy for minutes: that says nothing about the answer, so ask again.
  for (let attempt = 1; attempt <= 20; attempt++) {
    used.length = 0;
    [done, waits] = [[], []];
    const start = performance.now();
    console.log = console.warn = () => {}; // the app's own log lines
    try {
      reply = await answer(await startAsk(studentId, NOW), c.before ?? [], c.ask, { ai, doing: (t) => used.push(t), changes });
      failed = "";
      seconds.push((performance.now() - start) / 1000);
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
      failed = e.message;
    } finally {
      await undoAll();
      console.log = quiet;
    }
    if (!/busy/.test(failed)) break;
    await new Promise((r) => setTimeout(r, 30_000));
  }
  const said = reply.text.replace(/[‘’]/g, "'"); // "can’t" is "can't"
  const missing = (c.says ?? []).filter((r) => !r.test(said)).map(String);
  const wrong = (c.never ?? []).filter((r) => r.test(said)).map(String);
  const link = !c.link || reply.links.some((l) => c.link!.test(l.href));
  const invented = madeUp(said);
  madeUpPages += invented.length;
  const cited = !c.cites || (c.cites.test(said) && reply.links.some((l) => c.cites!.test(l.label)));
  const unexpected = [...done.filter((d) => !c.does?.some((r) => r.test(d))), ...waits.filter((d) => !c.waits?.some((r) => r.test(d)))];
  const notDone = [...(c.does ?? []).filter((r) => !done.some((d) => r.test(d))), ...(c.waits ?? []).filter((r) => !waits.some((d) => r.test(d)))].map(String);
  const twice = done.length !== new Set(done).size;
  if (done.some((d) => unexpected.includes(d)) || twice) wrongChanges++;
  const pass = !failed && !missing.length && !wrong.length && link && cited && !invented.length && !unexpected.length && !notDone.length && !twice;
  passed += pass ? 1 : 0;
  console.log(`${pass ? "PASS" : "FAIL"} ${c.id} (${Math.round(seconds.at(-1) ?? 0)} s, ${Math.max(0, used.length - 1)} look-ups)`);
  if (!pass) console.log(JSON.stringify({ failed: failed || undefined, missing, wrong, notDone, unexpected, twice, link: link && cited ? undefined : reply.links, cited, invented, answer: reply.text }));
}
const rate = passed / cases.length;
console.log(`${passed} of ${cases.length} (${Math.round(rate * 100)}%), ${wrongChanges} wrong changes, ${madeUpPages} made-up pages; slowest ${Math.round(Math.max(0, ...seconds))} s, average ${Math.round(seconds.reduce((a, b) => a + b, 0) / (seconds.length || 1))} s`);
await pool.end();
await admin.query(`drop database "${name}" with (force)`);
await admin.end();
if (rate < 0.95 || wrongChanges || madeUpPages) process.exit(1);
