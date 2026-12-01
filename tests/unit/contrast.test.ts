// Dark mode (#43, U36): every colour token is one light-dark() pair in globals.css, and both halves meet WCAG,
// so a later token change can't quietly break contrast in either scheme (design M2, Setup and extras: Tests).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COURSE_COLOURS } from "@/shared/schemas/course";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const css = read("src/app/globals.css");
const root = css.match(/:root\s*{([^}]*)}/)?.[1] ?? "";
const tokens = new Map([...root.matchAll(/--([\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/gi)].map((m) => [m[1]!, [m[2]!, m[3]!]] as const));

/** The WCAG 2.x contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const channel = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
      return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    }, 0);
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEXT = ["foreground", "card-foreground", "muted-foreground", "primary", "destructive", "warning", "success"];
const TEXT_ON_FILL: [string, string][] = [
  ["primary-foreground", "primary"], // buttons and their hover
  ["primary-foreground", "primary-hover"],
  ["destructive-foreground", "destructive"],
  ["muted-foreground", "muted"], // text on the subtle fills badges and banners use
  ["primary", "primary-subtle"],
  ["destructive", "destructive-subtle"],
  ["warning", "warning-subtle"],
  ["success", "success-subtle"],
];
// Every Course colour the schema allows needs a pair, so a new one can't ship without a dark value.
const NON_TEXT = ["input", "ring", ...COURSE_COLOURS.map((colour) => `course-${colour}`)];

it("measures contrast like WCAG", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
});

it("writes every colour token once, as a light-dark() pair, and follows the device", () => {
  expect(root).toMatch(/color-scheme:\s*light dark;/);
  expect(root.match(/--[\w-]+:\s*#[0-9a-f]{3,8}\s*;/gi) ?? []).toEqual([]); // no colour outside a pair
  // A theme block only pins color-scheme (#106); colours come from the pairs alone, so no block redefines a token.
  expect(css).not.toMatch(/\[data-theme="(dark|light)"\]\s*{[^}]*--[\w-]+\s*:/);
  for (const t of ["background", "card", "muted", "border", "primary-subtle", ...TEXT, ...TEXT_ON_FILL.flat(), ...NON_TEXT]) expect(tokens.has(t), t).toBe(true);
});

it("gives the phone's browser bar the page background in each scheme", () => {
  const [light, dark] = tokens.get("background")!;
  const layout = read("src/app/layout.tsx").toLowerCase();
  expect(layout).toContain(`{ media: "(prefers-color-scheme: light)", color: "${light}" }`);
  expect(layout).toContain(`{ media: "(prefers-color-scheme: dark)", color: "${dark}" }`);
});

describe.each([
  ["light", 0],
  ["dark", 1],
] as const)("%s", (_, scheme) => {
  const value = (token: string) => tokens.get(token)![scheme];
  it("text is at least 4.5:1 on the page and on cards", () => {
    for (const t of TEXT) for (const bg of ["background", "card"]) expect(contrast(value(t), value(bg)), `${t} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it("text is at least 4.5:1 on its button or subtle fill", () => {
    for (const [fg, bg] of TEXT_ON_FILL) expect(contrast(value(fg), value(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it("field borders, the focus ring and Course colours are at least 3:1 on cards", () => {
    for (const t of NON_TEXT) expect(contrast(value(t), value("card")), t).toBeGreaterThanOrEqual(3);
  });
});
