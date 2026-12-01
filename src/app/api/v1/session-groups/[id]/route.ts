import { deleteSessionGroup, renameSessionGroup } from "@/server/data/session-groups";
import { withStudent } from "@/server/http/with-student";
import { SessionGroupCreate } from "@/shared/schemas/course";

export const PATCH = withStudent({ body: SessionGroupCreate }, ({ studentId, id, body }) => renameSessionGroup(studentId, id, body));
export const DELETE = withStudent({}, ({ studentId, id }) => deleteSessionGroup(studentId, id));
