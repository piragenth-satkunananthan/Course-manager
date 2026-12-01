// Attendance marks (M2, #50; design M2 Attendance → API). A weekly class is named by its Class Session and original date,
// an extra session by its Session Change (attendanceKey).
import * as z from "zod";
import { Id, IsoDate } from "./common";
import { CourseColour } from "./course";

export const ATTENDANCE_STATUSES = ["present", "absent", "excused"] as const;
export const AttendanceStatus = z.enum(ATTENDANCE_STATUSES, { error: "Choose Present, Absent or Excused" });
export type AttendanceStatus = z.infer<typeof AttendanceStatus>;

const weekly = { classSessionId: Id, date: IsoDate }; // the original date of a rescheduled class
export const AttendanceKey = z.union([z.strictObject(weekly), z.strictObject({ sessionChangeId: Id })]);
export type AttendanceKey = z.infer<typeof AttendanceKey>;
export const AttendancePut = z.union([z.strictObject({ ...weekly, status: AttendanceStatus }), z.strictObject({ sessionChangeId: Id, status: AttendanceStatus })]);
export type AttendancePut = z.infer<typeof AttendancePut>;

export const Attendance = z.object({ status: AttendanceStatus, classSessionId: Id.nullable(), date: IsoDate.nullable(), sessionChangeId: Id.nullable() });
export type Attendance = z.infer<typeof Attendance>;

/** The Attendance page (#52): ?course=<id>&show=unmarked|all, "To mark" by default. */
export const ATTENDANCE_SHOW = ["unmarked", "all"] as const;
export const AttendanceQuery = z.strictObject({ courseId: Id.optional(), show: z.enum(ATTENDANCE_SHOW).default("unmarked") });

export const AttendanceSummary = z.object({
  courseId: Id, courseCode: z.string(), colour: CourseColour, minPercent: z.number().int(),
  present: z.number().int(), absent: z.number().int(), unmarked: z.number().int(), ratePercent: z.number().int().nullable(),
  canMiss: z.number().int().nullable(), state: z.enum(["none", "ok", "amber", "red"]),
  needsGroupPick: z.boolean(), // the Course has Session Groups but none is picked, so other groups' classes count too
});
export type AttendanceSummary = z.infer<typeof AttendanceSummary>;

/** "Mark all shown as Present" (#54): the To mark list's Course filter, or every Course. */
export const AttendanceBulk = z.strictObject({ courseId: Id.optional() });
