import { DrizzleQueryError } from "drizzle-orm/errors";
import { expect, it, vi } from "vitest";
import { log } from "@/server/log";

it("logs a failed query's database code, never its values", () => {
  const out = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const cause = Object.assign(new Error("duplicate key"), { code: "23505", constraint: "attachment_pkey" });
  log.warn("not saved", { error: new DrizzleQueryError("insert into attachment values ($1)", ["Nimal medical report.pdf"], cause) });
  const line = out.mock.calls[0]![0] as string;
  out.mockRestore();
  expect(line).not.toContain("Nimal");
  expect(JSON.parse(line).error).toEqual({ name: "DrizzleQueryError", code: "23505", constraint: "attachment_pkey" });
});
