import { markRestPresent } from "@/server/data/attendance";
import { withStudent } from "@/server/http/with-student";
import { AttendanceBulk } from "@/shared/schemas/attendance";

export const POST = withStudent({ body: AttendanceBulk }, ({ studentId, body }) => markRestPresent(studentId, body.courseId));
