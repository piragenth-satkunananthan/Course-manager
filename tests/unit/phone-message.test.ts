// What a phone reminder says (#192), against the encrypted messages the Android app is tested with too.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { decrypt, encrypt } from "@/server/crypto";
import { phoneMessageText } from "@/server/domain/phone-message";
import type { Deadline } from "@/shared/schemas/dashboard";
import { PhoneMessage } from "@/shared/schemas/phone";

const shared = JSON.parse(readFileSync(new URL("../phone-messages.json", import.meta.url), "utf8")) as { key: string; messages: { name: string; message: string; text: PhoneMessage | null }[] };
const key = Buffer.from(shared.key, "base64");
const SENT_AT = new Date("2026-11-19T12:30:00Z");

const common = { courseId: "00000000-0000-4000-8000-000000000201", courseCode: "CS2010", courseColour: "blue", source: "manual", version: 1 } as const;
const assignment = (item: { title: string; dueTime: string | null; dueAt: string }): Deadline => ({
  type: "assignment",
  item: { ...common, id: "00000000-0000-4000-8000-000000000301", dueDate: "2026-11-20", timeAnnounced: item.dueTime !== null, description: "Not sent", status: "todo", submittedAt: null, submitWhere: "Not sent", isGroupWork: false, ...item },
});
const exam = (item: { startTime: string; location: string | null; dueAt: string; title?: string }): Deadline => ({
  type: "exam",
  item: { ...common, id: "00000000-0000-4000-8000-000000000401", title: "CA test", kindLabel: "Not sent", date: "2026-11-20", topics: "Not sent", ...item },
});

it.each(shared.messages)("$name", ({ message, text }) => {
  const read = () => JSON.parse(decrypt(Buffer.from(message, "base64"), key));
  if (text) expect(read()).toEqual(text);
  else expect(read).toThrow();
});

it("the Assignment and Exam texts are exactly the shared ones", () => {
  const made = [
    phoneMessageText(assignment({ title: "Lab 4 report", dueTime: "16:30", dueAt: "2026-11-20T11:00:00.000Z" }), "final", SENT_AT, "24h"),
    phoneMessageText(assignment({ title: 'පරිගණක "Lab" 5', dueTime: null, dueAt: "2026-11-20T18:29:00.000Z" }), "second", SENT_AT, "12h"),
    phoneMessageText(exam({ startTime: "09:00", location: "Hall 2", dueAt: "2026-11-20T03:30:00.000Z" }), "final", SENT_AT, "24h"),
    phoneMessageText(exam({ startTime: "14:00", location: null, dueAt: "2026-11-20T08:30:00.000Z" }), "second", SENT_AT, "12h"),
  ];
  expect(made).toEqual(shared.messages.slice(0, 4).map((m) => m.text));
  for (const m of made) expect(PhoneMessage.parse(m)).toEqual(m);
});

it("a title and place of any length still fit in Google's 4096 bytes", () => {
  const long = "පරිගණක ".repeat(715).slice(0, 5000);
  const text = phoneMessageText(exam({ title: long, startTime: "09:00", location: long, dueAt: "2026-11-20T03:30:00.000Z" }), "second", SENT_AT, "24h");
  expect(text.title).toBe(`${long.slice(0, 199)}…`);
  expect(text.place).toBe(text.title);
  expect(encrypt(JSON.stringify(text), key).toString("base64").length).toBeLessThan(4000);
});

it("cuts only what is over 200 characters, and never through one character", () => {
  const title = (t: string) => phoneMessageText(assignment({ title: t, dueTime: null, dueAt: "2026-11-20T18:29:00.000Z" }), "final", SENT_AT, "24h").title;
  expect(title("a".repeat(200))).toBe("a".repeat(200));
  expect(title("a".repeat(201))).toBe(`${"a".repeat(199)}…`);
  expect(title(`${"a".repeat(198)}🎓🎓`)).toBe(`${"a".repeat(198)}…`); // the first one takes places 199 and 200
});
