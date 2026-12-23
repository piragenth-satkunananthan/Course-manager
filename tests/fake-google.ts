// A fake Google (OAuth token/revoke and the Drive calls the app makes) for the unit, integration and end-to-end tests (#126).
// Point GOOGLE_OAUTH_BASE_URL and GOOGLE_API_BASE_URL at `url`.
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";

type DriveFile = { id: string; name: string; mimeType: string; parents: string[]; trashed: boolean; data?: Buffer };

const body = async (req: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const p of req) parts.push(p as Buffer);
  return Buffer.concat(parts);
};
const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`;

export async function startFakeGoogle(port = 0) {
  let n = 0;
  const codes = new Map<string, { challenge: string; email: string; scope: string }>();
  const revoked = new Set<string>();
  const files = new Map<string, DriveFile>();
  const sessions = new Map<string, { meta: DriveFile; size: number; got: Buffer }>();
  const calls: string[] = [];
  const state = { failNextChunk: false, tokenEndpointDown: false, uploadRefused: null as null | { status: number; reason: string }, aboutDown: false, quota: {} as { limit?: string; usage?: string } };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const raw = await body(req);
    const json = (status: number, v: unknown, headers: Record<string, string> = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(v));
    calls.push(`${req.method} ${url.pathname}`);

    if (url.pathname === "/token") {
      if (state.tokenEndpointDown) return json(503, { error: "backendError" });
      const f = new URLSearchParams(raw.toString());
      if (f.get("grant_type") === "authorization_code") {
        const c = codes.get(f.get("code") ?? "");
        if (!c || createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") !== c.challenge) return json(400, { error: "invalid_grant" });
        codes.delete(f.get("code")!);
        return json(200, { access_token: `at-${++n}`, refresh_token: `rt-${n}`, id_token: idToken(c.email), scope: c.scope, expires_in: 3599 });
      }
      if (revoked.has(f.get("refresh_token") ?? "")) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      return json(200, { access_token: `at-${++n}`, expires_in: 3599 });
    }
    if (url.pathname === "/revoke") {
      revoked.add(new URLSearchParams(raw.toString()).get("token") ?? "");
      return res.writeHead(200).end();
    }
    if (!/^Bearer at-/.test(req.headers.authorization ?? "") && !url.pathname.startsWith("/session/")) return json(401, { error: { code: 401 } });

    if (url.pathname === "/drive/v3/about") {
      if (state.aboutDown) return json(503, { error: { code: 503 } });
      return url.searchParams.get("fields") ? json(200, { storageQuota: state.quota }) : json(400, { error: { code: 400 } }); // Drive requires fields here
    }
    const file = url.pathname.match(/^\/drive\/v3\/files\/(.+)$/);
    if (file && req.method === "GET") {
      const f = files.get(decodeURIComponent(file[1]!));
      return f ? json(200, { id: f.id, trashed: f.trashed, parents: f.parents, webViewLink: `https://drive.google.com/file/d/${f.id}/view?usp=drivesdk` }) : json(404, { error: { code: 404 } });
    }
    if (url.pathname === "/drive/v3/files" && req.method === "POST") {
      const meta = JSON.parse(raw.toString());
      const f = { id: `f${++n}`, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], trashed: false };
      files.set(f.id, f);
      return json(200, { id: f.id });
    }
    if (url.pathname === "/upload/drive/v3/files" && url.searchParams.get("uploadType") === "resumable") {
      const r = state.uploadRefused;
      if (r) return json(r.status, { error: { errors: [{ domain: "global", reason: r.reason }], code: r.status } });
      const meta = JSON.parse(raw.toString());
      const sid = `s${++n}`;
      sessions.set(sid, { meta: { id: `f${++n}`, name: meta.name, mimeType: meta.mimeType, parents: meta.parents, trashed: false }, size: Number(req.headers["x-upload-content-length"]), got: Buffer.alloc(0) });
      return res.writeHead(200, { location: `${base}/session/${sid}` }).end();
    }
    const sess = sessions.get(url.pathname.match(/^\/session\/(.+)$/)?.[1] ?? "");
    if (sess && req.method === "PUT") {
      const range = String(req.headers["content-range"] ?? "");
      const incomplete = () => res.writeHead(308, sess.got.length ? { range: `bytes=0-${sess.got.length - 1}` } : {}).end();
      if (range.startsWith("bytes */")) return sess.got.length === sess.size ? json(200, finished(sess)) : incomplete();
      const start = Number(range.match(/bytes (\d+)-/)![1]);
      if (start !== sess.got.length) return json(400, { error: "wrong offset" });
      if (state.failNextChunk) {
        state.failNextChunk = false; // keeps half of this chunk, as when a connection drops part-way
        sess.got = Buffer.concat([sess.got, raw.subarray(0, Math.floor(raw.length / 2))]);
        return json(503, { error: "backendError" });
      }
      sess.got = Buffer.concat([sess.got, raw]);
      return sess.got.length === sess.size ? json(200, finished(sess)) : incomplete();
    }
    json(404, { error: "not faked" });
  });
  const finished = (sess: { meta: DriveFile; got: Buffer }) => {
    files.set(sess.meta.id, { ...sess.meta, data: sess.got });
    return { id: sess.meta.id, webViewLink: `https://drive.google.com/file/d/${sess.meta.id}/view`, size: String(sess.got.length) };
  };

  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    url: base,
    files,
    revoked,
    calls,
    state,
    /** What Google's consent screen would hand back for this PKCE challenge. */
    issueCode(challenge: string, { email = "student@gmail.com", scope = "openid email https://www.googleapis.com/auth/drive.file" } = {}) {
      const code = `code-${++n}`;
      codes.set(code, { challenge, email, scope });
      return code;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
