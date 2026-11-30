import { createOffDay, listOffDays } from "@/server/data/off-days";
import { withStudent } from "@/server/http/with-student";
import { OffDayCreate } from "@/shared/schemas/semester";

export const GET = withStudent({}, ({ studentId, id }) => listOffDays(studentId, id));
export const POST = withStudent({ body: OffDayCreate, status: 201 }, ({ studentId, id, body }) => createOffDay(studentId, id, body));
