// The Assistant's evaluation (M5, #144; docs/designs/assistant.md): made-up questions answered by the real prompt, tools
// and model over a made-up Semester, in a database of its own beside the test database. Run by hand on every model,
// prompt or tool change; exits 1 below the bar (95%).
//   NIM_API_KEY=… NIM_MODEL=… npm run assistant-eval              every question
//   npm run assistant-eval -- --only due                          only the ones whose id starts with this
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { Pool } from "pg";
import { TEST_DATABASE_URL } from "../tests/test-db";
import { CASES, NOW } from "../tests/assistant-eval/questions";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({ options: { only: { type: "string" } } });
const model = process.env.NIM_MODEL ?? "";
const url = new URL(TEST_DATABASE_URL);
const name = `${url.pathname.slice(1)}_assistant_${model.replace(/\W+/g, "_").toLowerCase().slice(0, 30)}`; // one per model, so they can run side by side
const admin = new Pool({ connectionString: TEST_DATABASE_URL });
await admin.query(`drop database if exists "${name}" with (force)`);
await admin.query(`create database "${name}"`);
url.pathname = `/${name}`;
process.env.DATABASE_URL = url.href; // before anything that opens the database is loaded

const { migrate } = await import("drizzle-orm/node-postgres/migrator");
const { db, pool } = await import("../src/server/db/client");
const { seed } = await import("../tests/assistant-eval/seed");
const { answer, NoAnswer } = await import("../src/server/assistant/answer");
const { nimChat } = await import("../src/server/assistant/nim-chat");
const { startAsk } = await import("../src/server/assistant/tools");
const { pickNim } = await import("../src/server/ai/nim-config");

await migrate(db, { migrationsFolder: "drizzle" });
const studentId = await seed();
const ai = nimChat(pickNim({ apiKey: null, model: null }));
const cases = CASES.filter((c) => c.id.startsWith(values.only ?? ""));
console.log(`${cases.length} questions, model ${model}`);
const quiet = console.log;
let passed = 0;
const seconds: number[] = [];
for (const c of cases) {
  let reply = { text: "", links: [] as { label: string; href: string }[] };
  const used: string[] = [];
  let failed = "";
  // The free tier is often busy for minutes: that says nothing about the answer, so ask again.
  for (let attempt = 1; attempt <= 20; attempt++) {
    used.length = 0;
    const start = performance.now();
    console.log = console.warn = () => {}; // the app's own log lines
    try {
      reply = await answer(await startAsk(studentId, NOW), c.before ?? [], c.ask, { ai, doing: (t) => used.push(t) });
      failed = "";
      seconds.push((performance.now() - start) / 1000);
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
      failed = e.message;
    } finally {
      console.log = quiet;
    }
    if (!/busy/.test(failed)) break;
    await new Promise((r) => setTimeout(r, 30_000));
  }
  const missing = c.says.filter((r) => !r.test(reply.text)).map(String);
  const wrong = (c.never ?? []).filter((r) => r.test(reply.text)).map(String);
  const link = !c.link || reply.links.some((l) => c.link!.test(l.href));
  const pass = !failed && !missing.length && !wrong.length && link;
  passed += pass ? 1 : 0;
  console.log(`${pass ? "PASS" : "FAIL"} ${c.id} (${Math.round(seconds.at(-1) ?? 0)} s, ${Math.max(0, used.length - 1)} look-ups)`);
  if (!pass) console.log(JSON.stringify({ failed: failed || undefined, missing, wrong, link: link ? undefined : reply.links, answer: reply.text }));
}
const rate = passed / cases.length;
console.log(`${passed} of ${cases.length} (${Math.round(rate * 100)}%); slowest ${Math.round(Math.max(0, ...seconds))} s, average ${Math.round(seconds.reduce((a, b) => a + b, 0) / (seconds.length || 1))} s`);
await pool.end();
await admin.query(`drop database "${name}" with (force)`);
await admin.end();
if (rate < 0.95) process.exit(1);
