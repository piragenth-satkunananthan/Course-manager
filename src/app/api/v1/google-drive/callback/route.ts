// Google's redirect back after the consent screen; the state cookie is read from the request itself.
import * as z from "zod";
import { finishConnect } from "@/server/data/google-drive";
import { withStudent } from "@/server/http/with-student";

const Query = z.object({ code: z.string().optional(), state: z.string().optional(), error: z.string().optional() });

export const GET = (req: Request, ctx: { params?: Promise<Record<string, string>> }) =>
  withStudent({ query: Query }, ({ studentId, query }) => finishConnect(studentId, query, req.headers.get("cookie")))(req, ctx);
