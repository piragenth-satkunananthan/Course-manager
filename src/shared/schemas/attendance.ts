// Attendance marks (M2, #50; design M2 Attendance → API). A weekly class is named by its Class Session and original date,
// an extra session by its Session Change (attendanceKey).
import * as z from "zod";
import { Id, IsoDate } from "./common";

export const ATTENDANCE_STATUSES = ["present", "absent", "excused"] as const;
export const AttendanceStatus = z.enum(ATTENDANCE_STATUSES, { error: "Choose Present, Absent or Excused" });
export type AttendanceStatus = z.infer<typeof AttendanceStatus>;

const weekly = { classSessionId: Id, date: IsoDate }; // the original date of a rescheduled class
export const AttendanceKey = z.union([z.strictObject(weekly), z.strictObject({ sessionChangeId: Id })]);
export type AttendanceKey = z.infer<typeof AttendanceKey>;
export const AttendancePut = z.union([z.strictObject({ ...weekly, status: AttendanceStatus }), z.strictObject({ sessionChangeId: Id, status: AttendanceStatus })]);
export type AttendancePut = z.infer<typeof AttendancePut>;

export const Attendance = z.object({ status: AttendanceStatus, classSessionId: Id.nullable(), date: z.string().nullable(), sessionChangeId: Id.nullable() });
export type Attendance = z.infer<typeof Attendance>;
