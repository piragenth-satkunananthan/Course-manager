// Calls the real route handlers the way the Android app does (#191, ADR-0009): a program that isn't a browser. It keeps
// whatever cookies the server sends without knowing their names, ignores when they expire, and says our Origin itself.
import * as authRoute from "@/app/api/auth/[...all]/route";
import { ORIGIN } from "./api";

type Handler = (req: Request, ctx: { params?: Promise<Record<string, string>> }) => Promise<Response>;
/** `origin`: null leaves the header out. `text`: a body to send exactly as it is, in place of `body`. */
type Options = { body?: unknown; text?: string; contentType?: string; id?: string; origin?: string | null };

let phones = 0;

export class AppClient {
  readonly cookies = new Map<string, string>();
  // Caddy sets this header; its own per client, so one test's sign-ins don't use up another's.
  private readonly ip = `10.5.${phones >> 8}.${phones++ & 255}`;

  async call(handler: Handler, method: string, path: string, { body, text = body === undefined ? undefined : JSON.stringify(body), contentType = "application/json", id, origin = ORIGIN }: Options = {}) {
    const headers = new Headers({ "user-agent": "okhttp", "x-real-ip": this.ip });
    if (origin !== null) headers.set("origin", origin);
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    if (text !== undefined) headers.set("content-type", contentType);
    const res = await handler(new Request(`${ORIGIN}${path}`, { method, headers, body: text }), id ? { params: Promise.resolve({ id }) } : {});
    for (const line of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.cookies.set(name!, value);
      else this.cookies.delete(name!); // how a server takes a cookie back
    }
    const reply = await res.text();
    // The chat answers in pieces (#210): here, a list of them.
    const json = res.headers.get("content-type") === "text/event-stream" ? reply.trim().split("\n\n").map((piece) => JSON.parse(piece.slice("data: ".length))) : reply ? JSON.parse(reply) : null;
    return { status: res.status, headers: res.headers, json };
  }

  post = (path: string, body: unknown, opts: Options = {}) => this.call(authRoute.POST, "POST", `/api/auth${path}`, { body, ...opts });
  signIn = (email: string, password: string) => this.post("/sign-in/email", { email, password });
}
