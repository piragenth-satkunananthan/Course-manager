// The name the recorder joins Zoom with (#236): what the Student may type, and what comes of it.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { RecorderName, ZOOM_SAYS } from "@/shared/schemas/settings";

const said = (name: unknown) => {
  const r = RecorderName.safeParse(name);
  return r.success ? r.data : `refused: ${r.error.issues[0]!.message}`;
};

it.each([
  ["Kavin", "Kavin"],
  ["  Kavin   Perera\n", "Kavin Perera"],
  ["Kavin (recorder)", "Kavin (recorder)"], // only if the Student wants it
  ["José O'Brien-Smith", "José O'Brien-Smith"],
  ["கவின்", "கவின்"],
  ["ශ්\u200dරී", "ශ්\u200dරී"], // a joiner is part of how this is written
  ["Kavin \u2764\ufe0f", "Kavin \u2764\ufe0f"],
  ["Kavin \u2764\ufe0e", "Kavin \u2764\ufe0e"], // the plain heart
  ["\u845b\u{e0100}\u57ce", "\u845b\u{e0100}\u57ce"], // a kanji in the form its owner writes
  ["\u179f\u17bb\u1781\u200b\u179f\u17bb\u1797\u17b6", "\u179f\u17bb\u1781 \u179f\u17bb\u1797\u17b6"], // the Khmer space bar
  ["Kavin \u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}", "Kavin \u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}"], // Scotland's flag
  ["Host Kavin", "Host Kavin"],
  ["x".repeat(40), "x".repeat(40)],
])("%j is taken as %j", (typed, name) => expect(said(typed)).toBe(name));

it.each([
  ["", "Enter a name"],
  ["   ", "Enter a name"],
  ["\u200d", "Enter a name"],
  ["...", "Enter a name"],
  [null, "Enter a name"],
  ["x".repeat(41), "Use 40 characters or fewer"],
  ["Kavin\u202e", "Remove the invisible characters"], // turns the text after it around
  ["\u3164", "Remove the invisible characters"], // a blank that counts as a letter
  ["Kavin\u{e0067}\u{e0062}", "Remove the invisible characters"], // a flag's letters without the flag
  ["Kavin\u0007", "Remove the invisible characters"],
])("%j is refused", (typed, why) => expect(said(typed)).toBe(`refused: ${why}`));

it("refuses every phrase the recorder tells Zoom's screens apart by", () => {
  const lib = readFileSync("recorder/lib.sh", "utf8");
  const classify = lib.slice(lib.indexOf("classify() {"), lib.indexOf("\n}", lib.indexOf("classify() {")));
  const phrases = [...classify.matchAll(/\$t =~ (.+?) \]\]/g)].map((m) => m[1]!.replaceAll("\\ ", " "));
  expect(phrases).toHaveLength(7);
  expect(ZOOM_SAYS).toEqual([...phrases, /find_text "\$SHOT" "(.+?)"/.exec(readFileSync("recorder/agent.sh", "utf8"))![1]]);
  for (const name of ["Waiting Room", "The  waiting room", "Sign in", "Cosign Inc", "Hasn't started", "Join with me", "Waiting\u200d room", "wai\u200dting room", "Waiting\ufe0f room", "wai\u{e0100}ting room", "Waiting\u200broom Sign\u200bin", "Ended by host"]) expect(said(name)).toMatch(/^refused: Choose another name/);
});
