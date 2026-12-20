// The recorder asks for its next class (#127, D4): 200 with one class's link, or 204.
import { takeNextClass } from "@/server/data/online-classes";
import { withRecorder } from "@/server/http/with-recorder";

export const dynamic = "force-dynamic";

export const GET = withRecorder(async () => {
  const next = await takeNextClass(new Date());
  return next ? Response.json(next, { headers: { "cache-control": "no-store" } }) : new Response(null, { status: 204 });
});
