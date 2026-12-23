// What a phone reminder says (#192), before it is encrypted for the phone.
import type { Deadline } from "@/shared/schemas/dashboard";
import type { PhoneMessage } from "@/shared/schemas/phone";
import type { TimeFormat } from "@/shared/schemas/settings";

/** Titles and places the AI wrote have no limit, and Google refuses a message over 4,096 bytes. Never cut through a surrogate pair. */
export const short = (s: string, max = 200) => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`);

/** For a Deadline that has a due instant (an Exam with no date or time gets no reminder). */
export function phoneMessageText({ type, item }: Deadline, kind: "final" | "second", sentAt: Date, timeFormat: TimeFormat): PhoneMessage {
  const when = type === "assignment" ? { date: item.dueDate, time: item.dueTime, place: null } : { date: item.date!, time: item.startTime, place: item.location && short(item.location) };
  return { kind, type, id: item.id, title: short(item.title), courseCode: item.courseCode, dueAt: item.dueAt!, ...when, timeFormat, sentAt: sentAt.toISOString() };
}
