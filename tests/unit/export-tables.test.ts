// Export (#61): every table in schema.ts is on exactly one list, so a new table can't be silently left out or leaked.
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";
import { EXPORTED, NOT_EXPORTED, NOT_PER_STUDENT } from "@/server/domain/export-tables";
import * as schema from "@/server/db/schema";

it("puts every table on exactly one export list", () => {
  const tables = Object.values(schema).filter((t) => is(t, PgTable)).map((t) => getTableName(t as PgTable)).sort();
  const listed = [...EXPORTED, ...NOT_EXPORTED, ...NOT_PER_STUDENT];
  expect(new Set(listed).size).toBe(listed.length);
  expect([...listed].sort()).toEqual(tables);
});
