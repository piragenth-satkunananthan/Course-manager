import { deleteAttachment } from "@/server/data/attachments";
import { withStudent } from "@/server/http/with-student";

export const DELETE = withStudent({}, ({ studentId, id }) => deleteAttachment(studentId, id));
