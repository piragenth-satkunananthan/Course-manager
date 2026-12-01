import { attendanceOverview, clearAttendance, putAttendance } from "@/server/data/attendance";
import { withStudent } from "@/server/http/with-student";
import { AttendanceKey, AttendancePut, AttendanceQuery } from "@/shared/schemas/attendance";

export const GET = withStudent({ query: AttendanceQuery }, ({ studentId, query }) => attendanceOverview(studentId, query));

export const PUT = withStudent({ body: AttendancePut }, ({ studentId, body }) => putAttendance(studentId, body));
export const DELETE = withStudent({ query: AttendanceKey }, ({ studentId, query }) => clearAttendance(studentId, query));
