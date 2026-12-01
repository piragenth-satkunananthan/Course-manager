// Seam: the setup wizard's saved step (#63): the hand-split migration keeps existing accounts null, new accounts start
// at 1, Next only moves forward, and Finish/Skip (null) and "Set up a new Semester" (1) always save.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import * as settings from "@/app/api/v1/settings/route";
import { pool } from "@/server/db/client";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
const step = async () => (await a(settings.GET, "GET", "/settings")).json.setupStep;
const save = (setupStep: number | null) => a(settings.PATCH, "PATCH", "/settings", { body: { setupStep } });

beforeAll(async () => {
  await resetData();
  a = client((await seedStudent("a@example.com")).cookie);
});

describe("setup step", () => {
  it("leaves rows from before the migration null and starts new ones at 1", async () => {
    // The migration file run on a stand-in table that already has a row.
    const sqlText = readFileSync(new URL("../../drizzle/0025_setup_step.sql", import.meta.url), "utf8").replaceAll('"user"', '"setup_probe"');
    await pool.query('drop table if exists "setup_probe"; create table "setup_probe" (id int); insert into "setup_probe" values (1)');
    for (const stmt of sqlText.split("--> statement-breakpoint")) await pool.query(stmt);
    await pool.query('insert into "setup_probe" (id) values (2)');
    expect((await pool.query('select id, setup_step from "setup_probe" order by id')).rows).toEqual([{ id: 1, setup_step: null }, { id: 2, setup_step: 1 }]);
    await pool.query('drop table "setup_probe"');
    expect(await step()).toBe(1); // a Student made now
  });

  it("moves Next forward only, and never turns finished setup back on", async () => {
    await save(3);
    await save(2); // Back, then Next from step 1
    expect(await step()).toBe(3);
    await save(null); // Finish or Skip setup
    expect(await step()).toBeNull();
    await save(4);
    expect(await step()).toBeNull();
    await save(1); // Set up a new Semester
    expect(await step()).toBe(1);
    expect((await save(6)).status).toBe(400);
  });
});
