import { setReadPhotos } from "@/server/data/whatsapp";
import { withStudent } from "@/server/http/with-student";
import { ReadPhotos } from "@/shared/schemas/whatsapp";

export const PUT = withStudent({ body: ReadPhotos }, ({ studentId, id, body }) => setReadPhotos(studentId, id, body.on));
