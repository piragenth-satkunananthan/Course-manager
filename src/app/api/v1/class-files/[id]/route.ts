// The Student erases a Class File early (#138); the changes it made stay.
import { deleteClassFile } from "@/server/data/class-files";
import { withStudent } from "@/server/http/with-student";

export const DELETE = withStudent({}, ({ studentId, id }) => deleteClassFile(studentId, id));
