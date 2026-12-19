import { describe, expect, it } from "vitest";
import { MAX_TOKENS, NIM_TIMEOUT_MS, STALE_MS } from "@/worker/ai/nim-client";

describe("the NIM call limit (U40, #67)", () => {
  it("lets a full max_tokens answer finish at 20 tokens a second", () => {
    // Measured: about 63 tokens/s in November 2026, 23–33 in December, when a real exam timetable timed out at 240 s.
    expect(NIM_TIMEOUT_MS).toBeGreaterThanOrEqual((MAX_TOKENS / 20) * 1000);
  });
  it("leaves two calls (a try and its repair) inside the stale reset", () => {
    expect(2 * NIM_TIMEOUT_MS).toBeLessThan(STALE_MS);
  });
});
