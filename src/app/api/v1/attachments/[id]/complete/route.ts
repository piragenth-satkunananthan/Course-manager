import { completeUpload } from "@/server/data/attachments";
import { withStudent } from "@/server/http/with-student";

export const POST = withStudent({}, ({ studentId, id }) => completeUpload(studentId, id));
