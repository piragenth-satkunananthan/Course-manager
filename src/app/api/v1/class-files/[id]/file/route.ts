// Opening a Class File (#134): a new 5-minute read link on every tap, like an Attachment.
import { classFileUrl } from "@/server/data/class-files";
import { withStudent } from "@/server/http/with-student";

export const GET = withStudent({}, async ({ studentId, id }) => new Response(null, { status: 302, headers: { location: await classFileUrl(studentId, id), "cache-control": "no-store" } }));
