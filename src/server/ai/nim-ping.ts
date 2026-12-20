// "Test AI now" (#80): one tiny chat with the server's NIM key and model, from the web app. It writes nothing.
// Errors use the same wording as the worker's NIM client, so plainAiError reads both.
import type { NimConfig } from "./nim-config";

// 60 s: a model that works but is slow (Qwen 4 took 35 s to say "OK" on 2026-12-20) must not read as "Not working".
export async function pingNim({ apiKey, model, base }: NimConfig, timeoutMs = Number(process.env.NIM_TEST_TIMEOUT_MS ?? 60_000)) {
  if (!model || !apiKey) throw new Error("NIM_MODEL and NIM_API_KEY must be set");
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 16, temperature: 0 }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new Error(`NIM unreachable: ${(e as Error).name === "TimeoutError" ? "timeout" : "no connection"}`);
  }
  if (res.status === 401 || res.status === 403) throw new Error(`NIM refused the key (${res.status})`);
  // 410: retired, as Mistral Large 4 was on 15 Dec 2026.
  if (res.status === 404 || res.status === 410) throw new Error(`NIM doesn't offer the pinned model (${res.status})`);
  if (!res.ok) throw new Error(`NIM ${res.status}`);
  return { ms: Date.now() - started, model };
}
