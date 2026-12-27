// The name the recorder joins Zoom with (#236): what the Student may type, and what comes of it.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { RecorderName, recorderJoinsAs, ZOOM_SAYS } from "@/shared/schemas/settings";

const said = (name: unknown) => {
  const r = RecorderName.safeParse(name);
  return r.success ? r.data : `refused: ${r.error.issues[0]!.message}`;
};

it.each([
  ["Kavin", "Kavin"],
  ["  Kavin   Perera\n", "Kavin Perera"],
  ["Kavin (recorder)", "Kavin"],
  ["Kavin (Recorder) ( recorder ) ", "Kavin"],
  ["Kavin(recorder)", "Kavin"],
  ["(recorder) Kavin", "(recorder) Kavin"],
  ["José O'Brien-Smith", "José O'Brien-Smith"],
  ["கவின்", "கவின்"],
  ["ශ්\u200dරී", "ශ්\u200dරී"], // a joiner is part of how this is written
  ["Host Kavin", "Host Kavin"],
  ["x".repeat(40), "x".repeat(40)],
])("%j is taken as %j", (typed, name) => expect(said(typed)).toBe(name));

it.each([
  ["", "Enter a name"],
  ["   ", "Enter a name"],
  ["(recorder)", "Enter a name"],
  ["\u200d", "Enter a name"],
  ["...", "Enter a name"],
  [null, "Enter a name"],
  ["x".repeat(41), "Use 40 characters or fewer"],
  ["Kavin\u202e", "Remove the invisible characters"], // turns the text after it around: "(recorder)"
  ["Kavin\u0007", "Remove the invisible characters"],
])("%j is refused", (typed, why) => expect(said(typed)).toBe(`refused: ${why}`));

it("always says it is a recorder", () => expect(recorderJoinsAs("Kavin")).toBe("Kavin (recorder)"));

it("refuses every phrase the recorder tells Zoom's screens apart by", () => {
  const lib = readFileSync("recorder/lib.sh", "utf8");
  const classify = lib.slice(lib.indexOf("classify() {"), lib.indexOf("\n}", lib.indexOf("classify() {")));
  const phrases = [...classify.matchAll(/\$t =~ (.+?) \]\]/g)].map((m) => m[1]!.replaceAll("\\ ", " "));
  expect(phrases).toHaveLength(7);
  expect(ZOOM_SAYS).toEqual([...phrases, /find_text "\$SHOT" "(.+?)"/.exec(readFileSync("recorder/agent.sh", "utf8"))![1]]);
  for (const name of ["Waiting Room", "The  waiting room", "Sign in", "Cosign Inc", "Hasn't started", "Join with me", "Ended by host"]) expect(said(name)).toMatch(/^refused: Choose another name/);
});
