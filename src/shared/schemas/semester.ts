import * as z from "zod";
import { Id, IsoDate, optionalText, Version } from "./common";

const semesterFields = {
  name: z.string().trim().min(1, "Enter a name").max(100, "Use at most 100 characters"),
  startDate: IsoDate,
  endDate: IsoDate,
};
export const END_BEFORE_START = "The end date must be on or after the start date";
export const SemesterCreate = z.strictObject(semesterFields).refine((s) => s.endDate >= s.startDate, { path: ["endDate"], message: END_BEFORE_START });
export type SemesterCreate = z.infer<typeof SemesterCreate>;
// Design §7: PATCH /semesters/:id. The dates are checked together on the server, against the stored ones.
export const SemesterUpdate = z.strictObject({ expectedVersion: Version, ...z.object(semesterFields).partial().shape });
export type SemesterUpdate = z.infer<typeof SemesterUpdate>;

export const Semester = z.object({
  id: Id,
  name: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  isCurrent: z.boolean(),
  archivedAt: z.string().nullable(),
  version: z.number().int(),
});
export type Semester = z.infer<typeof Semester>;

/** Break Weeks and Holidays (M2, #44): no weekly class meets on them. */
export const OFF_DAY_KINDS = ["break_week", "holiday"] as const;
export const OffDayCreate = z.strictObject({
  kind: z.enum(OFF_DAY_KINDS, { error: "Choose Holiday or Break Week" }),
  date: IsoDate, // for a Break Week, any day in that week: the server stores its Monday
  name: optionalText(60),
});
export type OffDayCreate = z.output<typeof OffDayCreate>;

export const OffDay = z.object({
  id: Id,
  semesterId: Id,
  kind: z.enum(OFF_DAY_KINDS),
  date: z.string(), // the Holiday, or the Break Week's Monday
  endDate: z.string(), // the Break Week's Sunday, or the Holiday itself
  name: z.string().nullable(),
});
export type OffDay = z.infer<typeof OffDay>;

/** What a date's off-day shows on the timetable screens (#45). */
export const OffDayLabel = z.object({ kind: z.enum(OFF_DAY_KINDS), name: z.string().nullable() });
export type OffDayLabel = z.infer<typeof OffDayLabel>;
