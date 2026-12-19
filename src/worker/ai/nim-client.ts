// The AI client (design file 64): NVIDIA NIM's OpenAI-compatible chat API over fetch, temperature 0, 600 s timeout.
// 401/403 and a missing model (404) are fatal (the AI loop stops and alerts); 429, 5xx and timeouts are retryable.
// The model thinks before it answers; both count here. Thinking off scored 72% on the eval (2026-11-28), so it stays on
// and gets room: a real batch used 5,877 tokens and was cut off at 4,096.
import { Agent, fetch } from "undici";

export const MAX_TOKENS = 12_000;
/** Long enough for a full MAX_TOKENS answer at 20 tokens/s (NIM wrote 23–33 in December 2026): a long answer must not time out every retry (U40, U48, U56). */
export const NIM_TIMEOUT_MS = 600_000;
/** A batch still processing after this is taken as crashed and goes back to pending: longer than its two calls (a try and its repair). */
export const STALE_MS = 25 * 60_000;
// Node's fetch gives up when headers take over 300 s, and NIM sends them only once the whole answer is written. undici's own
// fetch, so its Agent always matches (Node 22 bundles an older undici).
const longCalls = new Agent({ headersTimeout: NIM_TIMEOUT_MS, bodyTimeout: NIM_TIMEOUT_MS });

export class AiFatalError extends Error {}
export class AiRetryableError extends Error {}

export type Chat = { role: "system" | "user" | "assistant"; content: string }[];
export type AiReply = { content: string; inputTokens: number; outputTokens: number };
export type AiClient = { model: string; complete(messages: Chat): Promise<AiReply> };

export function nimClient(model = process.env.NIM_MODEL ?? "", apiKey = process.env.NIM_API_KEY ?? "", base = process.env.NIM_BASE_URL ?? "https://integrate.api.nvidia.com/v1"): AiClient {
  const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json" };
  return {
    model,
    async complete(messages) {
      let res: Awaited<ReturnType<typeof fetch>>;
      try {
        res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify({ model, messages, temperature: 0, max_tokens: MAX_TOKENS, response_format: { type: "json_object" } }),
          signal: AbortSignal.timeout(NIM_TIMEOUT_MS),
          dispatcher: longCalls,
        });
      } catch (e) {
        throw new AiRetryableError(`NIM unreachable: ${(e as Error).message}`);
      }
      if (res.status === 401 || res.status === 403) throw new AiFatalError(`NIM refused the key (${res.status})`);
      // The pinned model was retired (410) or renamed (404): stop the AI loop and alert, rather than fail every batch (design §8).
      if (res.status === 404 || res.status === 410) throw new AiFatalError(`NIM doesn't offer the pinned model (${res.status})`);
      if (res.status === 429 || res.status >= 500) throw new AiRetryableError(`NIM ${res.status}`);
      // Any other 4xx is a request NIM will never accept (a wrong model name, too long a context): retrying won't help.
      // Except NIM's 400 for a model that is down for a while ("DEGRADED function cannot be invoked", 2026-12-19).
      if (!res.ok) {
        const detail = `NIM ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`;
        throw /DEGRADED/.test(detail) ? new AiRetryableError(detail) : new Error(detail);
      }
      let j: { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      try {
        j = (await res.json()) as typeof j;
      } catch (e) {
        // The body broke off mid-read (reset, timeout) or a 200 wasn't JSON (a gateway page): try again later, don't lose the messages.
        throw new AiRetryableError(`${e instanceof SyntaxError ? "NIM answer unreadable" : "NIM unreachable"}: ${(e as Error).message}`);
      }
      return { content: j.choices?.[0]?.message?.content ?? "", inputTokens: j.usage?.prompt_tokens ?? 0, outputTokens: j.usage?.completion_tokens ?? 0 };
    },
  };
}

/** The AI loop's startup check: the key works and the pinned model is listed (design §8). */
export async function checkModel(model = process.env.NIM_MODEL, apiKey = process.env.NIM_API_KEY, base = process.env.NIM_BASE_URL ?? "https://integrate.api.nvidia.com/v1") {
  if (!model || !apiKey) throw new AiFatalError("NIM_MODEL and NIM_API_KEY must be set");
  const res = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401 || res.status === 403) throw new AiFatalError(`NIM refused the key (${res.status})`);
  if (!res.ok) throw new Error(`NIM /models answered ${res.status}`); // NIM busy or down: not the Student's to fix
  const ids = ((await res.json()) as { data?: { id: string }[] }).data?.map((m) => m.id) ?? [];
  if (!ids.includes(model)) throw new AiFatalError(`NIM_MODEL ${model} isn't listed by NIM`);
}

