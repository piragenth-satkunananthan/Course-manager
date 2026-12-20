// The recorder's routes (#127, D4): no session, its own token is the key. Bodies and links are never logged.
import { isRecorderToken } from "@/server/data/online-classes";
import { log } from "@/server/log";

type Ctx = { params?: Promise<Record<string, string>> };

export function withRecorder(handler: (req: Request, params: Record<string, string>) => Promise<Response>) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      const token = /^Bearer (\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
      if (!token || !(await isRecorderToken(token))) return new Response(null, { status: 401 });
      return await handler(req, (await ctx?.params) ?? {});
    } catch (e) {
      log.error("recorder request failed", { method: req.method, error: e });
      return new Response(null, { status: 500 });
    }
  };
}
