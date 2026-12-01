// A Note's autosave (#55): one save at a time, typing during a save never causes a false conflict, retries back off,
// a 409 stops autosave, and keepalive only carries small bodies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave, type SaveResult } from "@/lib/autosave";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(results: (SaveResult | "hang")[] = []) {
  const calls: { d: Record<string, unknown>; keepalive: boolean }[] = [];
  const pending: ((r: SaveResult) => void)[] = [];
  const statuses: string[] = [];
  const conflicts: unknown[] = [];
  let n = 1;
  const a = createAutosave({
    version: 1,
    save: (d, keepalive) => {
      calls.push({ d, keepalive });
      const r = results.shift();
      if (r === "hang") return new Promise((res) => pending.push(res));
      return Promise.resolve(r ?? { ok: true, version: ++n });
    },
    onStatus: (s) => statuses.push(s.kind),
    onConflict: (c) => conflicts.push(c),
  });
  return { a, calls, pending, statuses, conflicts };
}

describe("autosave", () => {
  it("saves 1.5 s after the last change, and sends typing during a save afterwards with the new version", async () => {
    const { a, calls, pending } = setup(["hang"]);
    a.change({ body: "a" });
    await vi.advanceTimersByTimeAsync(1_000);
    a.change({ body: "ab" });
    await vi.advanceTimersByTimeAsync(1_499);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls[0]!.d).toEqual({ body: "ab", expectedVersion: 1 });
    a.change({ body: "abc" }); // during the save
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toHaveLength(1); // only one save at a time
    pending[0]!({ ok: true, version: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1]!.d).toEqual({ body: "abc", expectedVersion: 2 });
  });

  it("retries after 2, 4 and 8 s, then every 30 s, keeping the text", async () => {
    const { a, calls, statuses } = setup([{ ok: false }, { ok: false }, { ok: false }, { ok: false }]);
    a.change({ title: "T" });
    await vi.advanceTimersByTimeAsync(1_500);
    for (const wait of [2_000, 4_000, 8_000, 30_000]) {
      const before = calls.length;
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(calls.length).toBe(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls.length).toBe(before + 1);
    }
    expect(calls.at(-1)!.d).toEqual({ title: "T", expectedVersion: 1 });
    expect(statuses).toContain("retrying");
    expect(statuses.at(-1)).toBe("saved");
  });

  it("stops on a 409; Keep mine saves the local text with the other version", async () => {
    const { a, calls, conflicts } = setup([{ ok: false, conflict: { version: 5 } }]);
    a.change({ body: "mine" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(conflicts).toEqual([{ version: 5 }]);
    a.change({ body: "mine2" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
    a.resume(5, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1]!.d).toEqual({ body: "mine2", expectedVersion: 5 });
  });

  it("a keepalive save waits its turn and the next save uses its version", async () => {
    const { a, calls, pending } = setup(["hang"]);
    a.change({ body: "a" });
    a.hidden();
    expect(calls[0]).toEqual({ d: { body: "a", expectedVersion: 1 }, keepalive: true });
    a.change({ body: "ab" }); // back in the app, typing while the keepalive save is out
    a.hidden(); // can't send now: one save at a time
    expect(a.leaveWarning()).toBe(true);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(calls).toHaveLength(1);
    pending[0]!({ ok: true, version: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1]!.d).toEqual({ body: "ab", expectedVersion: 2 });
  });

  it("stops retrying text the server refuses, and tries again on the next change", async () => {
    const { a, calls, statuses } = setup([{ ok: false, refused: "This Note is nested too deeply" }]);
    a.change({ body: "deep" });
    await vi.advanceTimersByTimeAsync(1_500);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(1);
    expect(statuses.at(-1)).toBe("refused");
    a.change({ title: "T" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(calls[1]!.d).toEqual({ body: "deep", title: "T", expectedVersion: 1 });
  });

  it("sends a small body with keepalive when the page is hidden, never a large one", async () => {
    const { a, calls } = setup();
    a.change({ body: "x".repeat(100) });
    a.hidden();
    expect(calls[0]!.keepalive).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    a.change({ body: "x".repeat(61 * 1024) });
    a.hidden();
    expect(calls).toHaveLength(1);
    expect(a.leaveWarning()).toBe(true);
  });
});
