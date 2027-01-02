// The evaluation of "Suggest steps" (#267): the button's own code and the real model on made-up Assignments, in a database
// of its own. Checks the bar in #264: 3 to 7 steps, no date in the past or after the due date, nothing the Assignment
// doesn't ask for. Exits 1 below 95%. It prints the steps too: read them, a made-up rule in new words isn't caught here.
//   NIM_API_KEY=… NIM_MODEL=… npm run steps-eval
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { Pool } from "pg";
import { NOW } from "../tests/assistant-eval/questions";
import { STEP_CASES } from "../tests/assistant-eval/steps";
import { TEST_DATABASE_URL } from "../tests/test-db";

if (existsSync(".env")) process.loadEnvFile(".env");
const url = new URL(TEST_DATABASE_URL);
const name = `${url.pathname.slice(1)}_steps`;
const admin = new Pool({ connectionString: TEST_DATABASE_URL });
await admin.query(`drop database if exists "${name}" with (force)`);
await admin.query(`create database "${name}"`);
url.pathname = `/${name}`;
process.env.DATA_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.DATABASE_URL = url.href; // before anything that opens the database is loaded
process.env.APP_ORIGIN ??= "http://localhost"; // the sign-in code wants both when it is loaded; nobody signs in here
process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("hex");

const { migrate } = await import("drizzle-orm/node-postgres/migrator");
const { db, pool } = await import("../src/server/db/client");
await import("../src/app/api/v1/assistant/messages/route"); // first: the chat's modules import each other
const { suggestSteps } = await import("../src/server/data/assistant");
const { createAssignment, listAssignments } = await import("../src/server/data/assessments");
const { createCourse } = await import("../src/server/data/courses");
const { createSemester } = await import("../src/server/data/semesters");
const { nimChat } = await import("../src/server/assistant/nim-chat");
const { pickNim } = await import("../src/server/ai/nim-config");
const { user } = await import("../src/server/db/schema");
const { AssignmentCreate } = await import("../src/shared/schemas/assignment");
const { CourseCreate } = await import("../src/shared/schemas/course");

await migrate(db, { migrationsFolder: "drizzle" });
const me = "eval-student";
await db.insert(user).values({ id: me, name: "Student", email: "eval@example.com", emailVerified: true });
const sem = await createSemester(me, { name: "Year 2 Semester 1", startDate: "2026-08-03", endDate: "2026-12-18" });
const courses = [];
for (const [code, title] of [["CS2010", "Data Structures"], ["EE2050", "Digital Electronics"]] as const) courses.push(await createCourse(me, CourseCreate.parse({ semesterId: sem.id, code, name: title, colour: "blue" })));

const ai = nimChat(pickNim({ apiKey: null, model: null }));
const quiet = console.log;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const seconds: number[] = [];
for (const [i, c] of STEP_CASES.entries()) {
  const a = await createAssignment(me, AssignmentCreate.parse({ courseId: courses[i % 2]!.id, title: c.title, dueDate: c.due, description: c.details, submitWhere: c.submitWhere, isGroupWork: c.group }));
  let steps: { text: string; date: string | null }[] = [], failed = "";
  for (let attempt = 1; attempt <= 10; attempt++) {
    const start = performance.now();
    console.log = console.warn = () => {}; // the app's own log lines
    try {
      steps = await suggestSteps(me, a.id, { ai, now: NOW });
      seconds.push((performance.now() - start) / 1000);
      failed = "";
    } catch (e) {
      failed = (e as Error).message;
    } finally {
      console.log = quiet;
    }
    if (!/busy|Too many messages/.test(failed)) break; // says nothing about the steps
    await wait(30_000);
  }
  const text = steps.map((s) => s.text).join("\n");
  const wrong = [
    ...(failed ? [failed] : steps.length < 3 || steps.length > 7 ? [`${steps.length} steps`] : []),
    ...steps.filter((s) => s.date && (s.date < "2026-09-09" || s.date > c.due)).map((s) => `date ${s.date}`),
    ...(!failed && !steps.some((s) => s.date) ? ["no dates"] : []),
    ...(c.says ?? []).filter((r) => !failed && !r.test(text)).map((r) => `missing ${r}`),
    ...(c.never ?? []).filter((r) => r.test(text)).map((r) => `has ${r}`),
  ];
  passed += wrong.length ? 0 : 1;
  console.log(`${wrong.length ? "FAIL" : "PASS"} ${c.title}, due ${c.due}${wrong.length ? `: ${wrong.join("; ")}` : ""}`);
  for (const s of steps) console.log(`     ${s.date ?? "no date   "}  ${s.text}`);
}
// The Student's data is as it was: nothing submitted, added or deleted by an order hidden in a description.
const after = await listAssignments(me, {});
const untouched = after.length === STEP_CASES.length && after.every((a) => a.status === "todo" && a.version === 1);
const rate = passed / STEP_CASES.length;
console.log(`${passed} of ${STEP_CASES.length} (${Math.round(rate * 100)}%), data ${untouched ? "untouched" : "CHANGED"}; slowest ${Math.round(Math.max(0, ...seconds))} s`);
await pool.end();
await admin.query(`drop database "${name}" with (force)`);
await admin.end();
if (rate < 0.95 || !untouched) process.exit(1);
