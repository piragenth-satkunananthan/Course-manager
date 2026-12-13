import { deleteClassSession, updateClassSession } from "@/server/data/timetable";
import { withStudent } from "@/server/http/with-student";
import { VersionQuery } from "@/shared/schemas/common";
import { ClassSessionUpdate } from "@/shared/schemas/timetable";

export const PATCH = withStudent({ body: ClassSessionUpdate }, ({ studentId, id, body }) => updateClassSession(studentId, id, body));
export const DELETE = withStudent({ query: VersionQuery }, ({ studentId, id, query }) => deleteClassSession(studentId, id, query.expectedVersion));
