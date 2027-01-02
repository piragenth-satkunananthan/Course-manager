import * as z from "zod";
import { Id } from "./common";

/** Stored by name; mapped to hex in one place (src/lib/course-colours.ts). */
export const COURSE_COLOURS = ["blue", "violet", "pink", "orange", "cyan", "olive", "slate"] as const;
export const CourseColour = z.enum(COURSE_COLOURS, { error: "Choose a colour" });

const code = z.string().trim().min(1, "Enter the Course code").max(20, "Use at most 20 characters");
const name = z.string().trim().min(1, "Enter the Course name").max(120, "Use at most 120 characters");
const lecturerName = z
  .string()
  .trim()
  .max(120, "Use at most 120 characters")
  .nullish()
  .transform((v) => v || null);

/** The theory Course this is the Practical Course of (U13); empty or null means none. */
const practicalOfCourseId = z
  .union([Id, z.literal("")])
  .nullish()
  .transform((v) => v || null);

// #51: the share of classes the Student must attend to sit the exams.
const attendanceMinPercent = z.coerce.number({ error: "Enter a percentage" }).int("Use a whole number").min(1, "Use at least 1%").max(100, "Use at most 100%");
export const CourseCreate = z.strictObject({ semesterId: z.uuid({ error: "Choose a Semester" }), code, name, lecturerName, colour: CourseColour, practicalOfCourseId, attendanceMinPercent: attendanceMinPercent.optional() }); // absent: the database default, 80
export type CourseCreate = z.output<typeof CourseCreate>;
// #47: the Student's own Session Group in this Course; null clears the pick.
const mySessionGroupId = z.union([Id, z.literal("")]).nullish().transform((v) => v || null);
/** The Courses a Class File names (#256): found by plain rules, so a name may be missing. */
export const FoundCourse = z.object({ code: z.string(), name: z.string() });
export type FoundCourse = z.infer<typeof FoundCourse>;
export const FoundCoursesQuery = z.strictObject({ semesterId: Id });
export const FoundCoursesAdd = z.strictObject({ semesterId: Id, courses: z.array(z.strictObject({ code, name })).min(1, "Tick at least one Course").max(40, "Add at most 40 at once") });
export type FoundCoursesAdd = z.output<typeof FoundCoursesAdd>;
/** `reading`: the file is being read again, for the new Courses' classes. */
export const FoundCoursesAdded = z.object({ added: z.number(), reading: z.boolean() });

export const CourseUpdate = z.strictObject({ code, name, lecturerName, colour: CourseColour, practicalOfCourseId, mySessionGroupId, attendanceMinPercent, recordOnline: z.boolean() }).partial(); // recordOnline: #126, the client asks for consent first (D6)
export type CourseUpdate = z.output<typeof CourseUpdate>;
export const CourseListQuery = z.strictObject({ semesterId: Id.optional() });
export const CourseDeleteQuery = z.strictObject({ confirmCode: z.string().default("") });

export const NicknameCreate = z.strictObject({
  nickname: z
    .string()
    .trim()
    .min(1, "Enter a nickname")
    .max(50, "Use at most 50 characters")
    .transform((n) => n.toLowerCase().replace(/\s+/g, " ")),
});
export type NicknameCreate = z.output<typeof NicknameCreate>;

export const Nickname = z.object({ id: Id, nickname: z.string() });
export type Nickname = z.infer<typeof Nickname>;

/** Session Groups (M2, #47): a Course's lab or tutorial groups, such as "Group B". */
export const SessionGroupCreate = z.strictObject({ name: z.string().trim().min(1, "Enter a name").max(30, "Use at most 30 characters") });
export type SessionGroupCreate = z.output<typeof SessionGroupCreate>;
export const SessionGroup = z.object({ id: Id, courseId: Id, name: z.string() });
export type SessionGroup = z.infer<typeof SessionGroup>;

export const Course = z.object({
  id: Id,
  semesterId: Id,
  code: z.string(),
  name: z.string(),
  lecturerName: z.string().nullable(),
  colour: CourseColour,
  practicalOfCourseId: Id.nullable(),
  archivedAt: z.string().nullable(),
  nicknames: z.array(Nickname),
  sessionGroups: z.array(SessionGroup), // #47, by name
  mySessionGroupId: Id.nullable(),
  attendanceMinPercent: z.number().int(), // #51
  recordOnline: z.boolean(), // #126: online classes are recorded to Drive
});
export type Course = z.infer<typeof Course>;
