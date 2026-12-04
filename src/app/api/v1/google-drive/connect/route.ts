// Opened by the browser (a link, not fetch): answers with a redirect to Google's consent screen.
import { startConnect } from "@/server/data/google-drive";
import { withStudent } from "@/server/http/with-student";

export const GET = withStudent({}, ({ studentId }) => startConnect(studentId));
