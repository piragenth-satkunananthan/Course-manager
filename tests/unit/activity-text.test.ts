import { expect, it } from "vitest";
import { eventText } from "@/server/domain/activity-text";

const AT = "of Wed 18 Nov 09:10 in Example class group";
/** Each kind's sentence, as the website has always shown it. */
const SENTENCES: [kind: string, payload: Record<string, unknown>, text: string][] = [
  ["ai_output_rejected", {}, "The AI couldn't read a batch of messages. They're flagged for you to check."],
  ["ai_overflow", { notApplied: 4 }, "One batch asked for 4 more changes than allowed; those weren't applied and are flagged."],
  ["change_kept", { summary: "Lab 6: due Fri 4 Dec", reason: "It was changed since" }, 'A message was deleted, but "Lab 6: due Fri 4 Dec" was kept: it was changed since.'],
  ["alert", { cause: "wa_logged_out" }, "Alert emailed: wa logged out."],
  ["stuck_messages", { count: 3 }, "3 messages waited too long for the AI. They're retried, and flagged if they can't be read."],
  ["stuck_messages", {}, "Some messages waited too long for the AI. They're retried, and flagged if they can't be read."],
  ["file_saved", { fileName: "slides.pdf", courseCode: "EX2010" }, "Saved slides.pdf to EX2010"],
  ["file_failed", { fileName: "slides.pdf" }, 'Couldn\'t save "slides.pdf". Get it from the group.'],
  ["recording_done", { courseCode: "EX2010", kind: "lecture", durationSeconds: 6720 }, "Recorded EX2010 lecture (1 h 52 min) to Drive"],
  ["recording_done", { courseCode: "EX2010", kind: null, durationSeconds: null }, "Recorded EX2010 class to Drive"],
  ["recording_failed", { courseCode: "EX2010", kind: "lab", date: "2026-11-18", reason: "not recorded: overlapped" }, "Couldn't record EX2010 lab on Wed 18 Nov: overlapped"],
  ["recording_failed", { courseCode: "EX2010", kind: null, date: "2026-11-18", reason: "the computer stopped" }, "Couldn't record EX2010 class on Wed 18 Nov: the computer stopped"],
  ["message_reread", { what: `the message ${AT}`, failed: true, undone: 0, kept: 0, made: 0 }, `The message ${AT}. It couldn't be read. Check it yourself.`],
  ["message_reread", { what: `the file "dates.pdf" ${AT}`, failed: false, undone: 0, kept: 0, made: 0 }, `The file "dates.pdf" ${AT}. Read again: nothing to change.`],
  ["message_reread", { what: `the message ${AT}`, failed: false, undone: 1, kept: 2, made: 1 }, `The message ${AT}. Read again: 1 earlier change undone, 1 change made. 2 earlier changes were left alone.`],
  ["file_unread", { fileName: "photo.jpg" }, "Couldn't read photo.jpg. Check it yourself."],
  ["file_unread", { fileName: "exams.pdf", pages: [3] }, "Couldn't read the pictures on page 3 of exams.pdf. Check them yourself."],
  ["file_unread", { fileName: "exams.pdf", pages: [3, 5] }, "Couldn't read the pictures on pages 3 and 5 of exams.pdf. Check them yourself."],
  ["file_unread", { fileName: "exams.pdf", pages: [1, 2, 3, 4, 5, 6, 7] }, "Couldn't read the pictures on pages 1, 2, 3, 4, 5 and 2 more of exams.pdf. Check them yourself."],
  ["storage_full", {}, "Attachments are full (3 GB), so files from groups aren't being saved."],
  ["file_too_large", { fileName: "notes.pdf" }, '"notes.pdf" is over 20 MB, so it wasn\'t saved. Get it from the group.'],
  ["file_too_large", {}, "A file is over 20 MB, so it wasn't saved. Get it from the group."],
  ["some_new_kind", {}, "some new kind"],
];

it.each(SENTENCES)("%s %j", (kind, payload, text) => {
  expect(eventText(kind, payload)).toBe(text);
});
