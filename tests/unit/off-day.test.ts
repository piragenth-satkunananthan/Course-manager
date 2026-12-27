import { expect, it } from "vitest";
import { offDayText } from "@/lib/off-day";

it("a day off is named; with an extra or moved class on it, it doesn't claim there are none (#245)", () => {
  expect(offDayText({ kind: "holiday", name: "Medin Poya" })).toBe("Medin Poya (Holiday). No classes.");
  expect(offDayText({ kind: "holiday", name: "Medin Poya" }, true)).toBe("Medin Poya (Holiday). No other classes.");
  expect(offDayText({ kind: "break_week", name: null })).toBe("Break Week. No classes.");
});
