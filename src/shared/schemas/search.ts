// Search (M2, #56; design M2 Search): every Semester, four types, at most 20 of each.
import * as z from "zod";
import { Id } from "./common";
import { CourseColour } from "./course";

export const SearchQuery = z.object({ q: z.string().trim().min(2, "Type at least 2 characters").max(100, "Use at most 100 characters") });
export type SearchQuery = z.output<typeof SearchQuery>;

const sem = { semesterName: z.string().nullable() }; // null for the current Semester
export const SearchResults = z.object({
  courses: z.array(z.object({ id: Id, code: z.string(), name: z.string(), colour: CourseColour, archived: z.boolean(), ...sem })),
  assignments: z.array(z.object({ id: Id, courseId: Id, courseCode: z.string(), colour: CourseColour, title: z.string(), dueDate: z.string(), status: z.string(), href: z.string(), ...sem })),
  exams: z.array(z.object({ id: Id, courseId: Id, courseCode: z.string(), colour: CourseColour, title: z.string(), date: z.string().nullable(), href: z.string(), ...sem })),
  notes: z.array(z.object({ id: Id, courseId: Id, courseCode: z.string(), colour: CourseColour, title: z.string(), snippet: z.string(), updatedAt: z.string(), ...sem })),
});
export type SearchResults = z.infer<typeof SearchResults>;
