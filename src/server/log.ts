// JSON-lines logger (design file 34). Never logs message text, prompts, bodies or secrets.
import { DrizzleQueryError } from "drizzle-orm/errors";

const REDACT = /^(text|prompt|body|password|token|key|secret|cookie)$/i;

/** An error in words that are safe to keep: a failed query's own message holds its values (names, text). */
export const safeMessage = (e: unknown) => {
  if (!(e instanceof DrizzleQueryError)) return e instanceof Error ? e.message : "unknown error";
  const { code, constraint } = (e.cause ?? {}) as { code?: string; constraint?: string };
  return `database error ${[code, constraint].filter(Boolean).join(" ")}`;
};

const clean = (v: unknown, depth = 0): unknown => {
  // A failed query's message holds its values (names, text): only the database's own code is logged.
  if (v instanceof DrizzleQueryError) {
    const { code, constraint } = (v.cause ?? {}) as { code?: string; constraint?: string };
    return { name: "DrizzleQueryError", code, constraint };
  }
  if (v instanceof Error) return { name: v.name, message: v.message };
  if (!v || typeof v !== "object" || depth > 4) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, REDACT.test(k) ? "[redacted]" : clean(x, depth + 1)]));
};

const write = (level: "info" | "warn" | "error") => (msg: string, fields: Record<string, unknown> = {}) =>
  console[level === "info" ? "log" : level](JSON.stringify({ ts: new Date().toISOString(), level, msg, ...(clean(fields) as object) }));

export const log = { info: write("info"), warn: write("warn"), error: write("error") };
