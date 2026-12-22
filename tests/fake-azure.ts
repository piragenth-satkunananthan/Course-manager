// A fake Azure (#127): the managed identity token endpoint and the three Compute calls the worker makes on the recorder
// VM. Point AZURE_IMDS_URL and AZURE_MANAGEMENT_URL at `url`.
import { createServer } from "node:http";

export async function startFakeAzure(vmId: string) {
  const calls: string[] = [];
  // fail: the calls Azure answers 500 to; stops: what deallocate leaves behind at first ("PowerState/deallocating").
  const state = { power: "PowerState/deallocated", tokens: 0, fail: [] as ("instanceView" | "start" | "deallocate")[], stops: "PowerState/deallocated" };

  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    const json = (status: number, v: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (url.pathname === "/metadata/identity/oauth2/token") {
      if (req.headers.metadata !== "true" || url.searchParams.get("resource") !== "https://management.azure.com/") return json(400, { error: "bad_request_102" });
      state.tokens++;
      return json(200, { access_token: `mi-${state.tokens}`, expires_on: String(Math.floor(Date.now() / 1000) + 3600), token_type: "Bearer" });
    }
    calls.push(`${req.method} ${url.pathname.replace(vmId, "{vm}")}?${url.search.slice(1)}`);
    if (!/^Bearer mi-\d+$/.test(req.headers.authorization ?? "")) return json(401, { error: { code: "AuthenticationFailed" } });
    if (url.searchParams.get("api-version") !== "2026-04-01") return json(400, { error: { code: "InvalidApiVersionParameter" } });
    if (state.fail.some((f) => url.pathname === `${vmId}/${f}`)) return json(500, { error: { code: "InternalServerError" } });
    if (req.method === "GET" && url.pathname === `${vmId}/instanceView`) return json(200, { statuses: [{ code: "ProvisioningState/succeeded" }, { code: state.power }] });
    if (req.method === "POST" && url.pathname === `${vmId}/start`) return (state.power = "PowerState/running"), res.writeHead(202).end();
    if (req.method === "POST" && url.pathname === `${vmId}/deallocate`) return (state.power = state.stops), res.writeHead(202).end();
    json(404, { error: { code: "ResourceNotFound" } });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    calls,
    state,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
