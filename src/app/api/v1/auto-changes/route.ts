import { changesTo } from "@/server/data/activity";
import { withStudent } from "@/server/http/with-student";
import { AutoChangesQuery } from "@/shared/schemas/activity";

export const GET = withStudent({ query: AutoChangesQuery }, ({ studentId, query }) => changesTo(studentId, query.entityId));
