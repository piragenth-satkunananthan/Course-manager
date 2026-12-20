// The recorder reports on the class it was given (#127, D4): 204; 409 when it doesn't have it, or with {error} when
// Drive can't confirm a done's file.
import * as z from "zod";
import { setRecorderStatus } from "@/server/data/online-classes";
import { withRecorder } from "@/server/http/with-recorder";
import { RecorderStatus } from "@/shared/schemas/online-class";

export const POST = withRecorder(async (req, { id = "" }) => {
  if (!z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
  const body = RecorderStatus.safeParse(await req.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  const r = await setRecorderStatus(id, body.data);
  if (r === true) return new Response(null, { status: 204 });
  return r ? Response.json(r, { status: 409 }) : new Response(null, { status: 409 });
});
