// What a phone reminder says (#192), against the encrypted messages the Android app is tested with too.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { decrypt, encrypt } from "@/server/crypto";
import { alertForPhone, type AlertCause } from "@/server/data/alerts";
import { phoneMessageText } from "@/server/domain/phone-message";
import type { Deadline } from "@/shared/schemas/dashboard";
import { PhoneAlert, PhoneMessage } from "@/shared/schemas/phone";

vi.mock("@/server/db/client", () => ({ db: {} })); // the alerts' texts need no database

const shared = JSON.parse(readFileSync(new URL("../phone-messages.json", import.meta.url), "utf8")) as { key: string; messages: { name: string; message: string; text: PhoneMessage | PhoneAlert | null }[] };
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

// Every cause and the page it opens (null: only emailed). A new cause doesn't compile until it is listed here.
const PAGES: Record<AlertCause, string | null> = {
  whatsapp_logged_out: "/settings#whatsapp",
  whatsapp_replaced: "/settings#whatsapp",
  whatsapp_not_started: "/settings#whatsapp",
  whatsapp_mismatch: "/settings#whatsapp",
  ai_auth: "/settings#ai",
  ai_outage: "/settings#ai",
  ai_overflow: "/activity",
  drive_disconnected: "/settings#online-classes",
  drive_almost_full: "/settings#online-classes",
  recorder_not_starting: "/settings#online-classes",
  recorder_not_shutting_down: "/settings#online-classes",
  final_reminder_undeliverable: "/",
  recording_failed: "/activity",
  phone_stopped: null,
  phone_not_reached: null,
};

it("the alert text is exactly the shared one", () => {
  const { text } = shared.messages.find((m) => m.name === "an alert")!;
  expect(alertForPhone("drive_disconnected", {}, SENT_AT)).toEqual(text);
  expect(PhoneAlert.parse(text)).toEqual(text);
});

// The recorder writes the reason, so it can be long.
const CLASS = { courseCode: "CS2010", kind: "lecture", date: "2026-11-12", startTime: "10:00", reason: "ලේඛනය ".repeat(200), driveLink: null };

it("every alert for the phone fits in Google's 4096 bytes and opens a page the website has", () => {
  const sections = readdirSync("src/components/app", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => readFileSync(`src/components/app/${f}`, "utf8")).join();
  for (const [cause, page] of Object.entries(PAGES).filter(([, p]) => p)) {
    const alert = alertForPhone(cause, CLASS, SENT_AT)!;
    expect(PhoneAlert.parse(alert), cause).toEqual({ ...alert, cause, page });
    expect(alert.title[0], cause).toBe(alert.title[0]!.toUpperCase());
    expect(encrypt(JSON.stringify(alert), key).toString("base64").length, cause).toBeLessThan(4000);
    const [path, id] = page!.split("#");
    expect(existsSync(`src/app/(app)${path === "/" ? "" : path}/page.tsx`), cause).toBe(true);
    if (id) expect(sections, cause).toContain(`id="${id}"`);
  }
});

it("alerts about the phone itself are never made for it", () => {
  for (const cause of [...Object.keys(PAGES).filter((c) => !PAGES[c as AlertCause]), "a_cause_of_a_newer_version"]) expect(alertForPhone(cause, {}, SENT_AT), cause).toBeNull();
});
