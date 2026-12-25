// A stand-in for NVIDIA that looks up what is due, then answers: for the tests that go through the chat's real route (#210).
import { createServer } from "node:http";
import { vi } from "vitest";

/** Answers until the returned function is called. */
export async function startFakeNim() {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (part) => (body += part)).on("end", () => {
      const lookedUp = JSON.parse(body).messages.at(-1).role === "tool";
      const message = lookedUp
        ? { content: "The Group report is due today." }
        : { content: null, tool_calls: [{ id: "call1", type: "function", function: { name: "deadlines", arguments: "{}" } }] };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ finish_reason: "stop", message }] }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  vi.stubEnv("NIM_BASE_URL", `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  vi.stubEnv("NIM_API_KEY", "nvapi-test");
  vi.stubEnv("NIM_MODEL", "fake/model");
  return () => {
    server.close();
    vi.unstubAllEnvs();
  };
}
