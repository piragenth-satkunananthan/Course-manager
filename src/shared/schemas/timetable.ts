import * as z from "zod";
import { Id, IsoDate, LocalTime, optionalText, Version } from "./common";
import { AttendanceStatus } from "./attendance";
import { CourseColour } from "./course";

export const SESSION_KINDS = ["lecture", "tutorial", "lab"] as const;
export const SessionKind = z.enum(SESSION_KINDS, { error: "Choose Lecture, Tutorial or Lab" });
const Weekday = z.coerce.number({ error: "Choose a day" }).int().min(1, "Choose a day").max(7, "Choose a day");
const endAfterStart = <T extends { start?: string | null; end?: string | null }>(v: T) => !v.start || !v.end || v.end > v.start;
const timeRule = { path: ["end"], message: "The end time must be after the start time" };

// ---- Class Sessions (weekly) ----
const sessionFields = {
  kind: SessionKind, weekday: Weekday, startTime: LocalTime, endTime: LocalTime, location: optionalText(100),
  // #46: every week or every 2 weeks, from Teaching Week N (1-30).
  repeatEveryWeeks: z.coerce.number().int().refine((n) => n === 1 || n === 2, "Choose every week or every 2 weeks").default(1),
  startsWeek: z.coerce.number({ error: "Enter a week number" }).int("Enter a whole week number").min(1, "Week 1 is the first").max(30, "Use week 30 at most").default(1),
  // #47: the Session Group the class is for; null, empty or "everyone" (the class form's choice) is everyone.
  sessionGroupId: z.union([Id, z.literal(""), z.literal("everyone")]).nullish().transform((v) => (v && v !== "everyone" ? v : null)),
};
const sessionTimes = (v: { startTime?: string; endTime?: string }) => !v.startTime || !v.endTime || v.endTime > v.startTime;
const sessionTimeRule = { path: ["endTime"], message: "The end time must be after the start time" };
export const ClassSessionCreate = z.strictObject(sessionFields).refine(sessionTimes, sessionTimeRule);
export type ClassSessionCreate = z.output<typeof ClassSessionCreate>;
// A partial edit is checked against the stored times in the data layer.
export const ClassSessionUpdate = z
  .strictObject({ ...sessionFields, repeatEveryWeeks: sessionFields.repeatEveryWeeks.removeDefault(), startsWeek: sessionFields.startsWeek.removeDefault() })
  .partial()
  .extend({ expectedVersion: Version })
  .refine(sessionTimes, sessionTimeRule);
export type ClassSessionUpdate = z.output<typeof ClassSessionUpdate>;

export const ClassSession = z.object({
  id: Id, courseId: Id, kind: SessionKind, weekday: z.number().int(), startTime: z.string(), endTime: z.string(), location: z.string().nullable(),
  repeatEveryWeeks: z.number().int(), startsWeek: z.number().int(), sessionGroupId: Id.nullable(),
  effectiveFrom: z.string().nullable(), effectiveUntil: z.string().nullable(), version: z.number().int(), // #136
});
export type ClassSession = z.infer<typeof ClassSession>;
/** #208: a Course's weekly class with what its page also shows: its Session Group's name, and whether that isn't the Student's own group. */
export const CourseClassSession = ClassSession.extend({ sessionGroupName: z.string().nullable(), otherSessionGroup: z.boolean() });
export type CourseClassSession = z.infer<typeof CourseClassSession>;

// ---- Session Changes (one occurrence) ----
export const SessionChangeCreate = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cancel"), classSessionId: Id, date: IsoDate }),
  z
    .strictObject({ kind: z.literal("reschedule"), classSessionId: Id, date: IsoDate, newDate: IsoDate, newStart: LocalTime, newEnd: LocalTime, newLocation: optionalText(100) })
    .refine((v) => v.newEnd > v.newStart, { path: ["newEnd"], message: "The end time must be after the start time" }),
  z
    .strictObject({ kind: z.literal("extra"), courseId: z.uuid({ error: "Choose a Course" }), sessionKind: SessionKind, date: IsoDate, start: LocalTime, end: LocalTime, location: optionalText(100) })
    .refine(endAfterStart, timeRule),
]);
export type SessionChangeCreate = z.output<typeof SessionChangeCreate>;

export const SessionChangeUpdate = z.strictObject({
  expectedVersion: Version,
  kind: z.enum(["cancel", "reschedule", "extra"]).optional(),
  newDate: IsoDate.optional(),
  newStart: LocalTime.optional(),
  newEnd: LocalTime.optional(),
  newLocation: optionalText(100).optional(),
});
export type SessionChangeUpdate = z.output<typeof SessionChangeUpdate>;

export const SessionChange = z.object({
  id: Id, courseId: Id, classSessionId: Id.nullable(), kind: z.enum(["cancel", "reschedule", "extra"]), sessionKind: SessionKind.nullable(),
  originalDate: z.string().nullable(), newDate: z.string().nullable(), newStartTime: z.string().nullable(), newEndTime: z.string().nullable(),
  newLocation: z.string().nullable(), version: z.number().int(),
});
export type SessionChange = z.infer<typeof SessionChange>;

// ---- Reading ----
export const Occurrence = z.object({
  classSessionId: Id.nullable(), courseId: Id, courseCode: z.string(), colour: CourseColour, date: z.string(), startTime: z.string(), endTime: z.string(),
  location: z.string().nullable(), kind: SessionKind, status: z.enum(["normal", "cancelled", "rescheduled", "extra"]),
  originalDate: z.string().nullable(), originalStartTime: z.string().nullable(), sessionChangeId: Id.nullable(), sessionChangeVersion: z.number().int().nullable(),
  sessionGroupName: z.string().nullable(), // #48: the class's Session Group; null for classes for everyone and extras
  attendance: AttendanceStatus.nullable(), // #50: the Student's mark, by attendanceKey
  onlineLink: z.string().nullable(), onlineLinkEvery: z.boolean(), // #127: its Zoom link, and whether it is the weekly class's
  // #128: the group message the link came from; null when it was added by hand
  onlineLinkFrom: z.object({ senderName: z.string().nullable(), sentAt: z.string(), text: z.string().nullable(), groupSubject: z.string() }).nullable(),
  recordingLink: z.string().nullable(), // #127: its recording in Drive, once the recorder is done; #129: or the part it saved
  recordingError: z.string().nullable(), // #129: why it wasn't recorded, or not all of it
});
export type Occurrence = z.infer<typeof Occurrence>;
export const TimetableQuery = z.strictObject({
  week: IsoDate.refine((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1, "The week starts on a Monday"),
});

// ---- Form shapes (the browser builds the POST/PATCH bodies from these) ----
export const RescheduleForm = z
  .strictObject({ newDate: IsoDate, newStart: LocalTime, newEnd: LocalTime, newLocation: optionalText(100) })
  .refine((v) => v.newEnd > v.newStart, { path: ["newEnd"], message: "The end time must be after the start time" });
export type RescheduleForm = z.output<typeof RescheduleForm>;
export const ExtraForm = z
  .strictObject({ courseId: z.uuid({ error: "Choose a Course" }), sessionKind: SessionKind, date: IsoDate, start: LocalTime, end: LocalTime, location: optionalText(100) })
  .refine(endAfterStart, timeRule);
export type ExtraForm = z.output<typeof ExtraForm>;
