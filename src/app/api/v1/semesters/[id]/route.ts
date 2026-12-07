import { updateSemester } from "@/server/data/semesters";
import { withStudent } from "@/server/http/with-student";
import { SemesterUpdate } from "@/shared/schemas/semester";

export const PATCH = withStudent({ body: SemesterUpdate }, ({ studentId, id, body }) => updateSemester(studentId, id, body));
