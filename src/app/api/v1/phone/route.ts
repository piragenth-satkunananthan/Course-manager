import { deletePhone, savePhone } from "@/server/data/phone";
import { withStudent } from "@/server/http/with-student";
import { PhonePut } from "@/shared/schemas/phone";

export const PUT = withStudent({ body: PhonePut }, ({ studentId, sessionId, body }) => savePhone(studentId, sessionId, body));
export const DELETE = withStudent({}, ({ studentId, sessionId }) => deletePhone(studentId, sessionId));
