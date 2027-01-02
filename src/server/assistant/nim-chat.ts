// One call of the Assistant's chat to NVIDIA NIM with tools (M5, #144). Errors use the worker client's wording, so
// plainAiError reads both. Nothing sent or answered is logged.
import * as z from "zod";
import type { NimConfig } from "@/server/ai/nim-config";

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: unknown } };
export type AskAi = (messages: ChatMessage[], opts: { tools: ToolSpec[]; mayCall: boolean; signal: AbortSignal }) => Promise<{ content: string; calls: ToolCall[] }>;

/** The models think first, and that counts here: enough for both, and well inside the 3 minutes a message gets. */
const MAX_TOKENS = 6_000;

const Reply = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(z.object({ id: z.string(), function: z.object({ name: z.string(), arguments: z.string().nullish() }) })).nullish(),
        }),
      }),
    )
    .min(1),
});

export const nimChat =
  ({ apiKey, model, base }: NimConfig): AskAi =>
  async (messages, { tools, mayCall, signal }) => {
    if (!model || !apiKey) throw new Error("NIM_MODEL and NIM_API_KEY must be set");
    let res: Response;
    let body: unknown;
    try {
      res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model, messages, ...(tools.length && { tools, tool_choice: mayCall ? "auto" : "none" }), temperature: 0, max_tokens: MAX_TOKENS }),
        signal,
      });
      body = res.ok ? await res.json() : await res.text().catch(() => "");
    } catch {
      throw new Error(`NIM unreachable: ${signal.aborted ? "timeout" : "no connection"}`);
    }
    if (res.status === 401 || res.status === 403) throw new Error(`NIM refused the key (${res.status})`);
    // 410: retired, as Mistral Large 4 was on 15 Dec 2026.
    if (res.status === 404 || res.status === 410) throw new Error(`NIM doesn't offer the pinned model (${res.status})`);
    // NIM's 400 for a model that is down for a while ("DEGRADED function cannot be invoked"): busy, as the worker reads it.
    if (!res.ok) throw new Error(`NIM ${res.status}${/DEGRADED/.test(String(body)) ? " DEGRADED" : ""}`);
    const reply = Reply.safeParse(body);
    if (!reply.success) throw new Error("NIM sent an unexpected reply");
    const { message, finish_reason } = reply.data.choices[0]!;
    if (finish_reason === "length") throw new Error("NIM's answer was cut off");
    return {
      content: message.content?.trim() ?? "",
      calls: (message.tool_calls ?? []).map((c) => ({ id: c.id, type: "function", function: { name: c.function.name, arguments: c.function.arguments || "{}" } })),
    };
  };
