// The Assistant's chat (M5, #144). POST answers as a stream of AssistantEvents; the limits answer 429 before it starts.
import { clearChat, listChat, sendMessage } from "@/server/data/assistant";
import { withStudent } from "@/server/http/with-student";
import { AssistantSend } from "@/shared/schemas/assistant";

export const GET = withStudent({}, ({ studentId }) => listChat(studentId));
export const POST = withStudent({ body: AssistantSend }, async ({ studentId, body }) =>
  // no-transform: nothing on the way may hold the stream back to compress it.
  new Response(await sendMessage(studentId, body.text), { headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform" } }),
);
export const DELETE = withStudent({}, ({ studentId }) => clearChat(studentId));
