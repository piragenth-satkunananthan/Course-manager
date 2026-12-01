import { deleteOffDay } from "@/server/data/off-days";
import { withStudent } from "@/server/http/with-student";

export const DELETE = withStudent({}, ({ studentId, id }) => deleteOffDay(studentId, id));
