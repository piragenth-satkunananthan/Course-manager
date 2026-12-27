// The example replies the Android app is tested with (#191) against the API's own schemas: they hold no field the schemas
// don't know, and between them they show every value of every enum, and every nullable or optional field both ways. So a
// new kind can't be added to the API without the app's tests meeting it. That the routes send them: api-examples.test.ts
// in tests/integration.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import * as z from "zod";
import { ActivityPage, AutoChangeItem, BatchUndoResult, ResolveResult, UnknownCourseResolve } from "@/shared/schemas/activity";
import { Assignment, AssignmentCreate, AssignmentUpdate } from "@/shared/schemas/assignment";
import { AssistantAction, AssistantChat, AssistantDecided, AssistantEvent, AssistantSend } from "@/shared/schemas/assistant";
import { Attendance, AttendanceBulk, AttendancePut, AttendanceSummary } from "@/shared/schemas/attendance";
import { CalendarMonth } from "@/shared/schemas/calendar";
import { Course } from "@/shared/schemas/course";
import { Exam, ExamCreate, ExamUpdate } from "@/shared/schemas/exam";
import { Attachment, AttachmentRequest, Note, NOTE_MARKS, NOTE_NODES, NoteCreate, NoteSummary, NoteUpdate, UploadTicket } from "@/shared/schemas/note";
import { Semester } from "@/shared/schemas/semester";
import { ErrorBody } from "@/shared/schemas/common";
import { Dashboard } from "@/shared/schemas/dashboard";
import { PhonePut, PhoneRegisterAgain } from "@/shared/schemas/phone";
import { OnlineLinkSet } from "@/shared/schemas/online-class";
import { SearchResults } from "@/shared/schemas/search";
import { Settings, SettingsUpdate } from "@/shared/schemas/settings";
import { CourseClassSession, Occurrence, SessionChange, SessionChangeCreate, SessionChangeUpdate } from "@/shared/schemas/timetable";

const FOLDER = new URL("../api-examples/", import.meta.url);
const Errors = z.record(z.string(), ErrorBody);
const SCHEMAS: Record<string, z.ZodType> = {
  "assignment-edit.json": Assignment,
  "assignment-new.json": Assignment,
  "assignment-status.json": Assignment,
  "assignments.json": z.array(Assignment),
  "courses.json": z.array(Course),
  "dashboard-break-week.json": Dashboard,
  "dashboard-empty.json": Dashboard,
  "dashboard.json": Dashboard,
  "error.json": Errors,
  "assignment-empty.json": ErrorBody,
  "attachment-gone.json": ErrorBody,
  "attachment-refused.json": ErrorBody,
  "attachment-ticket.json": UploadTicket,
  "attachment.json": Attachment,
  "attendance-extra.json": Attendance,
  "attendance-not-started.json": ErrorBody,
  "attendance-weekly.json": Attendance,
  "calendar-2026-11.json": CalendarMonth,
  "calendar-2026-12.json": CalendarMonth,
  "exams.json": z.array(Exam),
  "phone-register-again.json": PhoneRegisterAgain,
  "semesters.json": z.array(Semester),
  "settings-recorder-name.json": Settings,
  "settings-recorder-name-refused.json": ErrorBody,
  "settings-recording.json": Settings,
  "settings-reminders-refused.json": ErrorBody,
  "settings-reminders.json": Settings,
  "settings-resumed.json": Settings,
  "settings.json": Settings,
  // Last: a thing's name in NOT_SHOWN is the first place it is found.
  "activity.json": ActivityPage,
  "activity-attention.json": ActivityPage,
  "activity-changes.json": ActivityPage,
  "activity-older.json": ActivityPage,
  "assignment-from-message.json": Assignment,
  "attendance-all.json": z.object({ courses: z.array(AttendanceSummary), occurrences: z.array(Occurrence) }),
  "attendance-bulk.json": z.object({ marked: z.number().int() }),
  "auto-change-undone.json": AutoChangeItem,
  "batch-undone.json": BatchUndoResult,
  "chat-already-applied.json": ErrorBody,
  "chat-applied.json": AssistantDecided,
  "chat-cancelled.json": AssistantDecided,
  "chat-undone.json": AssistantAction,
  "chat.json": AssistantChat,
  "class-already-changed.json": ErrorBody,
  "class-cancel.json": SessionChange,
  "class-extra-empty.json": ErrorBody,
  "class-extra.json": SessionChange,
  "class-link-refused.json": ErrorBody,
  "class-link-taken.json": ErrorBody,
  "class-move-edit.json": SessionChange,
  "class-move.json": SessionChange,
  "course-classes.json": z.array(CourseClassSession),
  "course-notes.json": z.array(NoteSummary),
  "exam-changed.json": ErrorBody,
  "exam-edit.json": Exam,
  "exam-new.json": Exam,
  "exam-no-date.json": ErrorBody,
  "message-already-added.json": ErrorBody,
  "note.json": Note,
  "search-none.json": SearchResults,
  "search.json": SearchResults,
  "note-changed.json": ErrorBody,
  "note-edit.json": Note,
  "note-gone.json": ErrorBody,
  "note-new.json": Note,
  "undo-blocked.json": ErrorBody,
  "unknown-ignore.json": ResolveResult,
  "unknown-nickname.json": ResolveResult,
  "unknown-resolved.json": ErrorBody,
};
const EVENTS = "chat-events.txt"; // an answer in pieces
const BETTER_AUTHS = ["sign-in-errors.json", "sign-in.json"]; // not the API's shape, so no schema of ours
/** What the app sends (#196, #198, #199, #208, #210, #211), and whether the API takes it. */
const REQUESTS: Record<string, [z.ZodType, boolean]> = {
  "assignment-edit-request.json": [AssignmentUpdate, true],
  "attachment-request.json": [AttachmentRequest, true],
  "note-edit-request.json": [NoteUpdate, true],
  "note-new-request.json": [NoteCreate, true],
  "assignment-empty-request.json": [AssignmentCreate, false],
  "assignment-from-message-request.json": [AssignmentCreate, true],
  "assignment-new-request.json": [AssignmentCreate, true],
  "attendance-bulk-request.json": [AttendanceBulk, true],
  "attendance-extra-request.json": [AttendancePut, true],
  "attendance-weekly-request.json": [AttendancePut, true],
  "chat-request.json": [AssistantSend, true],
  "class-cancel-request.json": [SessionChangeCreate, true],
  "class-extra-empty-request.json": [SessionChangeCreate, false],
  "class-extra-request.json": [SessionChangeCreate, true],
  "class-link-every-request.json": [OnlineLinkSet, true],
  "class-link-refused-request.json": [OnlineLinkSet, false],
  "class-link-request.json": [OnlineLinkSet, true],
  "class-move-edit-request.json": [SessionChangeUpdate, true],
  "class-move-request.json": [SessionChangeCreate, true],
  "exam-edit-request.json": [ExamUpdate, true],
  "exam-new-request.json": [ExamCreate, true],
  "exam-no-date-request.json": [ExamUpdate, false],
  "phone-request.json": [PhonePut, true],
  "settings-recorder-name-refused-request.json": [SettingsUpdate, false],
  "settings-recorder-name-request.json": [SettingsUpdate, true],
  "settings-recording-request.json": [SettingsUpdate, true],
  "settings-reminders-request.json": [SettingsUpdate, true],
  "unknown-ignore-request.json": [UnknownCourseResolve, true],
  "unknown-nickname-request.json": [UnknownCourseResolve, true],
};
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, FOLDER), "utf8"));

/** What the schemas allow and no example shows, each with the reason. */
const NOT_SHOWN = [
  "[].error.code: INTERNAL", // a fault in the server (500)
  // The app's own tests change an example to show these: ui/ask/AskTest.kt.
  ".message.proposal.status: expired",
  ".message: null",
  ".problem: a value",
  // The server always writes it; optional for the contract.
  ".items[].event.text: left out",
  // The photo a listed item was read from (#140): the app's own test changes an example to show it (PossiblyMissedTest).
  ".items[].possibly_missed.fileId: there",
  ".items[].possibly_missed.fileName: there",
  // The app's own tests choose these: ui/settings/RecordingSettingsTest.kt, api/RecordedRequestsTest.kt.
  ".recording.quality: high",
  ".recording.quality: small",
  // Settings the app doesn't read: it takes only the time format, whether Auto Changes are paused, and the reminder and recording settings.
  ...["ai", "overflow", "recording", "whatsapp"].map((group) => `.alertsOff[]: ${group}`),
  ".defaults.weekStart: sunday",
  ".email.pending: a value",
  ".setupStep: a value",
];

/**
 * Walks a schema, with a value to note what it shows or without one to note what could be shown. Notes belong to the
 * schema object, so an Assignment counts once wherever it appears; the first path to it is its name.
 */
function walk(schema: z.ZodType, path: string, notes: Map<z.ZodType, { path: string; facts: Set<string> }>, value?: { is: unknown }) {
  const note = (...facts: string[]) => {
    const n = notes.get(schema) ?? { path, facts: new Set() };
    facts.forEach((f) => n.facts.add(f));
    notes.set(schema, n);
  };
  const into = (s: unknown, at: string, is?: unknown) => walk(s as z.ZodType, at, notes, value && { is });
  if (schema instanceof z.ZodNullable) {
    if (value) note(value.is === null ? "null" : "a value");
    else note("null", "a value");
    if (!value || value.is !== null) into(schema.unwrap(), path, value?.is);
  } else if (schema instanceof z.ZodOptional) {
    if (value) note(value.is === undefined ? "left out" : "there");
    else note("left out", "there");
    if (!value || value.is !== undefined) into(schema.unwrap(), path, value?.is);
  } else if (schema instanceof z.ZodEnum) {
    note(...(value ? [String(value.is)] : schema.options.map(String)));
  } else if (schema instanceof z.ZodDiscriminatedUnion) {
    const key = schema.def.discriminator;
    for (const option of schema.options as z.ZodObject[]) {
      const kind = String((option.shape[key] as z.ZodLiteral).value);
      if (value && (value.is as Record<string, unknown>)[key] !== kind) continue;
      note(kind);
      into(option, `${path}.${kind}`, value?.is);
    }
  } else if (schema instanceof z.ZodObject) {
    for (const [name, field] of Object.entries(schema.shape)) into(field, `${path}.${name}`, (value?.is as Record<string, unknown> | undefined)?.[name]);
  } else if (schema instanceof z.ZodArray || schema instanceof z.ZodRecord) {
    const item = schema instanceof z.ZodArray ? schema.element : schema.valueType;
    if (!value) into(item, `${path}[]`);
    else for (const v of Object.values(value.is as object)) into(item, `${path}[]`, v);
  }
  return notes;
}

it("every example has its schema", () => {
  expect(readdirSync(FOLDER).sort()).toEqual([...Object.keys(SCHEMAS), ...Object.keys(REQUESTS), ...BETTER_AUTHS, EVENTS].sort());
});

it.each(Object.entries(SCHEMAS))("%s is what its schema says, with nothing more", (file, schema) => {
  expect(schema.parse(read(file))).toEqual(read(file)); // parsing drops a field the schema doesn't know
});

it("the pieces of an answer are what their schema says", () => {
  const pieces = readFileSync(new URL(EVENTS, FOLDER), "utf8").trim().split("\n\n").map((p) => JSON.parse(p.replace("data: ", "")));
  expect(z.array(AssistantEvent).parse(pieces)).toEqual(pieces);
});

it.each(Object.entries(REQUESTS))("%s is a body the API knows", (file, [schema, taken]) => {
  expect(schema.safeParse(read(file)).success).toBe(taken);
});

it("the examples show every known value, and every field that can be null or missing both ways", () => {
  const could = new Map(), shown = new Map();
  for (const [file, schema] of Object.entries(SCHEMAS)) {
    walk(schema, "", could);
    walk(schema, "", shown, { is: read(file) });
  }
  const missing = [...could].flatMap(([schema, { path, facts }]) => [...facts].filter((f) => !shown.get(schema)?.facts.has(f)).map((f) => `${path}: ${f}`));
  expect(missing.sort()).toEqual([...NOT_SHOWN].sort());
});

it("the example Note holds every block and style a Note can", () => {
  const blocks = new Set<string>(), styles = new Set<string>();
  const look = (n: { type: string; content?: []; marks?: { type: string }[] }) => {
    blocks.add(n.type);
    n.marks?.forEach((m) => styles.add(m.type));
    n.content?.forEach(look);
  };
  look((read("note.json") as { body: Parameters<typeof look>[0] }).body);
  expect([...blocks].sort()).toEqual([...NOTE_NODES].sort()); // a new one needs its look in the app: ui/notes/NoteRows.kt
  expect([...styles].sort()).toEqual([...NOTE_MARKS].sort());
});
