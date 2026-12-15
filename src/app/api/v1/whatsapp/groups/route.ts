import { requestGroupList } from "@/server/data/whatsapp";
import { withStudent } from "@/server/http/with-student";

export const POST = withStudent({}, ({ studentId }) => requestGroupList(studentId));
