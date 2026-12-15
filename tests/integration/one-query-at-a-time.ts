// Fails a test that sends a query on a connection still busy with another: pg 8 only warns, once; pg 9 refuses it.
import pg from "pg";
import { afterEach, expect } from "vitest";

type Busy = { _queryQueue: unknown[]; pipeline?: boolean };
const overlapping: string[] = [];
const query = pg.Client.prototype.query;
pg.Client.prototype.query = function (this: pg.Client & Busy, ...args: unknown[]) {
  // The same test as pg's own warning (lib/client.js), but on every call.
  if (this._queryQueue.length > 0 && !this.pipeline) {
    const q = args[0] as string | { text?: string };
    overlapping.push((typeof q === "string" ? q : String(q.text)).slice(0, 80));
  }
  return (query as (...a: unknown[]) => unknown).apply(this, args);
} as typeof query;

afterEach(() => {
  expect(overlapping.splice(0), "queries sent at once on one connection").toEqual([]);
});
