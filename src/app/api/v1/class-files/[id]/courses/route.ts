// The Courses a Class File names that the Student doesn't have, and adding the ones they tick (#256).
import { addCoursesFromFile, coursesInFile } from "@/server/data/class-files";
import { withStudent } from "@/server/http/with-student";
import { FoundCoursesAdd, FoundCoursesQuery } from "@/shared/schemas/course";

export const GET = withStudent({ query: FoundCoursesQuery }, ({ studentId, id, query }) => coursesInFile(studentId, id, query.semesterId));
export const POST = withStudent({ body: FoundCoursesAdd, status: 201 }, ({ studentId, id, body }) => addCoursesFromFile(studentId, id, body));
