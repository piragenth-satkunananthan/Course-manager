// The recorder asks where to upload its recording (#127): 200 {uploadUrl}, a Drive resumable upload session it PUTs the
// file to; 409 when it doesn't have this class, or Drive isn't connected. The URL is never logged.
import * as z from "zod";
import { recordingUploadSession } from "@/server/data/online-classes";
import { withRecorder } from "@/server/http/with-recorder";
import { RecorderUpload } from "@/shared/schemas/online-class";

export const POST = withRecorder(async (req, { id = "" }) => {
  if (!z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
  const body = RecorderUpload.safeParse(await req.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  const r = await recordingUploadSession(id, body.data);
  if (!r) return new Response(null, { status: 409 });
  return Response.json(r, { status: "error" in r ? 409 : 200, headers: { "cache-control": "no-store" } });
});
