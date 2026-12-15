import { undoAction } from "@/server/data/assistant-changes";
import { withStudent } from "@/server/http/with-student";

export const POST = withStudent({}, ({ studentId, id }) => undoAction(studentId, id));
