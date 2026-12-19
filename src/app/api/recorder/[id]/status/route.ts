// The recorder reports on the class it was given (#127, D4).
import * as z from "zod";
import { setRecorderStatus } from "@/server/data/online-classes";
import { withRecorder } from "@/server/http/with-recorder";
import { RecorderStatus } from "@/shared/schemas/online-class";

export const POST = withRecorder(async (req, { id = "" }) => {
  if (!z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
  const body = RecorderStatus.safeParse(await req.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  return new Response(null, { status: (await setRecorderStatus(id, body.data)) ? 204 : 409 });
});
