import { readChat } from "@/server/data/assistant";
import { withStudent } from "@/server/http/with-student";

export const GET = withStudent({}, ({ studentId }) => readChat(studentId));
