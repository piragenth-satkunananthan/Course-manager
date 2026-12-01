// Fresh database with the one Student, for each run.
import { execFileSync } from "node:child_process";
import { Pool } from "pg";
import { E2E_ENV } from "../playwright.config";
import { resetDatabase } from "../tests/test-db";

export const STUDENT = { email: "student@example.com", password: "correct horse battery" };
export const EMPTY_STUDENT = { email: "empty@example.com", password: "another long password" };
export const WIZARD = { email: "wizard@example.com", password: "wizard long password" }; // left at setup step 1 (#63)

export default async function globalSetup() {
  const pool = new Pool({ connectionString: E2E_ENV.DATABASE_URL });
  await resetDatabase(pool);
  await pool.end();
  const env = { ...process.env, ...E2E_ENV };
  execFileSync("npx", ["tsx", "tools/migrate.ts"], { env, stdio: "inherit" });
  execFileSync("npx", ["tsx", "tools/create-student.ts", "--email", STUDENT.email, "--password", STUDENT.password], { env, stdio: "inherit" });
  execFileSync("npx", ["tsx", "e2e/support/seed-empty-student.ts", EMPTY_STUDENT.email, EMPTY_STUDENT.password], { env, stdio: "inherit" });
  execFileSync("npx", ["tsx", "e2e/support/seed-empty-student.ts", WIZARD.email, WIZARD.password, "wizard"], { env, stdio: "inherit" });
  // create-student starts at setup step 1 like any new account; the seeded STUDENT has finished setup.
  const after = new Pool({ connectionString: E2E_ENV.DATABASE_URL });
  await after.query(`update "user" set setup_step = null where email = $1`, [STUDENT.email]);
  await after.end();
}
