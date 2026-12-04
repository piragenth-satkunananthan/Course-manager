import { disconnectDrive, getDrive } from "@/server/data/google-drive";
import { withStudent } from "@/server/http/with-student";

export const GET = withStudent({}, ({ studentId }) => getDrive(studentId));
export const DELETE = withStudent({}, ({ studentId }) => disconnectDrive(studentId));
