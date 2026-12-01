import { createSessionGroup } from "@/server/data/session-groups";
import { withStudent } from "@/server/http/with-student";
import { SessionGroupCreate } from "@/shared/schemas/course";

export const POST = withStudent({ body: SessionGroupCreate, status: 201 }, ({ studentId, id, body }) => createSessionGroup(studentId, id, body));
