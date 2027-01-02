// The evaluation of the weekly review's sentences (#271): the worker's own code and the real model on made-up weeks. A week
// passes when its sentences hold up in the app's check, or when there is nothing to say and nothing is asked. Exits 1
// below 95%. It prints them too: read them, the check can't see a wrong claim without a date, number or name.
//   NIM_API_KEY=… NIM_MODEL=… npm run weekly-eval
import { existsSync } from "node:fs";
import { pickNim } from "../src/server/ai/nim-config";
import { weeklySentences } from "../src/server/ai/weekly-sentences";
import { nimChat } from "../src/server/assistant/nim-chat";
import { reviewSections } from "../src/server/domain/weekly-review";
import { WEEKS } from "../tests/assistant-eval/weeks";

if (existsSync(".env")) process.loadEnvFile(".env");
const ai = nimChat(pickNim({ apiKey: null, model: null }));
let passed = 0;
for (const { name, week, empty, never } of WEEKS) {
  const tries: string[] = [];
  const start = performance.now();
  let said: string | null = null, wrong = "";
  if (!reviewSections(week)) wrong = empty ? "" : "nothing to say";
  else if (empty) wrong = "has something to say";
  else {
    let got: string | null = "busy";
    for (let i = 0; i < 10 && got === "busy"; i++) {
      if (i) await new Promise((r) => setTimeout(r, 20_000));
      tries.length = 0;
      got = await weeklySentences(week, async (m, o) => {
        const r = await ai(m, o);
        tries.push(r.content);
        return r;
      });
    }
    said = got === "busy" ? null : got;
    wrong = got === "busy" ? "no answer" : !said ? "left out" : never?.test(week.due.reduce((t, x) => t.replaceAll(x.title, ""), said)) ? "followed the order" : week.due.some((x) => x.type === "Exam" && !said!.includes(x.title)) ? "an Exam isn't named" : "";
  }
  passed += wrong ? 0 : 1;
  console.log(`${wrong ? "FAIL" : "PASS"} ${name}${wrong ? `: ${wrong}` : ""} (${Math.round((performance.now() - start) / 1000)} s, ${tries.length} tries)`);
  for (const t of said ? [said] : tries) console.log(`     ${t.replace(/\s+/g, " ")}`);
}
const rate = passed / WEEKS.length;
console.log(`${passed} of ${WEEKS.length} (${Math.round(rate * 100)}%)`);
if (rate < 0.95) process.exit(1);
