import { requestUpload } from "@/server/data/attachments";
import { withStudent } from "@/server/http/with-student";
import { AttachmentRequest } from "@/shared/schemas/note";

export const POST = withStudent({ body: AttachmentRequest, status: 201 }, ({ studentId, id, body }) => requestUpload(studentId, id, body));
