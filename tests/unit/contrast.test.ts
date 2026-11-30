// Dark mode (#43, U36): every colour token is one light-dark() pair in globals.css, and both halves meet WCAG,
// so a later token change can't quietly break contrast in either scheme (design M2, Setup and extras: Tests).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");
const root = css.match(/:root\s*{([^}]*)}/)?.[1] ?? "";
const tokens = new Map([...root.matchAll(/--([\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/gi)].map((m) => [m[1]!, [m[2]!, m[3]!]] as const));

/** The WCAG 2.x contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
      return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEXT = ["foreground", "card-foreground", "muted-foreground", "primary", "destructive", "warning", "success"];
const ON: [string, string][] = [
  ["primary-foreground", "primary"], // buttons and their hover
  ["primary-foreground", "primary-hover"],
  ["destructive-foreground", "destructive"],
  ["muted-foreground", "muted"], // text on the subtle fills badges and banners use
  ["primary", "primary-subtle"],
  ["destructive", "destructive-subtle"],
  ["warning", "warning-subtle"],
  ["success", "success-subtle"],
];
const NON_TEXT = ["input", "ring", ...["blue", "violet", "pink", "orange", "cyan", "olive", "slate"].map((c) => `course-${c}`)];

it("measures contrast like WCAG", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
});

it("writes every colour token once, as a light-dark() pair, and follows the device", () => {
  expect(root).toMatch(/color-scheme:\s*light dark;/);
  expect(root.match(/--[\w-]+:\s*#[0-9a-f]{3,8}\s*;/gi) ?? []).toEqual([]); // no colour outside a pair
  expect(css).not.toContain('[data-theme="dark"]');
  for (const t of ["background", "card", "muted", "border", "primary-subtle", ...TEXT, ...ON.flat(), ...NON_TEXT]) expect(tokens.has(t), t).toBe(true);
});

describe.each([
  ["light", 0],
  ["dark", 1],
] as const)("%s", (_, i) => {
  const c = (t: string) => tokens.get(t)![i];
  it("text is at least 4.5:1 on the page and on cards", () => {
    for (const t of TEXT) for (const bg of ["background", "card"]) expect(contrast(c(t), c(bg)), `${t} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it("text is at least 4.5:1 on its button or subtle fill", () => {
    for (const [fg, bg] of ON) expect(contrast(c(fg), c(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it("field borders, the focus ring and Course colours are at least 3:1 on cards", () => {
    for (const t of NON_TEXT) expect(contrast(c(t), c("card")), t).toBeGreaterThanOrEqual(3);
  });
});
