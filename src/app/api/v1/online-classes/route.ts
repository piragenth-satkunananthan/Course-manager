import { setOnlineLink } from "@/server/data/online-classes";
import { withStudent } from "@/server/http/with-student";
import { OnlineLinkSet } from "@/shared/schemas/online-class";

export const PUT = withStudent({ body: OnlineLinkSet }, ({ studentId, body }) => setOnlineLink(studentId, body));
