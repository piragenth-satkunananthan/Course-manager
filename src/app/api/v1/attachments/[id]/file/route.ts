// Opening an Attachment (#57): a new 5-minute read link on every tap, so the short expiry never gets in the way.
import { attachmentFileUrl } from "@/server/data/attachments";
import { withStudent } from "@/server/http/with-student";

export const GET = withStudent({}, async ({ studentId, id }) => new Response(null, { status: 302, headers: { location: await attachmentFileUrl(studentId, id), "cache-control": "no-store" } }));
