// The Assistant (M5, #144; docs/designs/assistant.md): one chat per Student.
import * as z from "zod";
import { Id } from "./common";

export const ASSISTANT_MAX_CHARS = 1000;
export const AssistantSend = z.strictObject({ text: z.string().trim().min(1, "Type a question").max(ASSISTANT_MAX_CHARS, `Use at most ${ASSISTANT_MAX_CHARS} characters`) });

export const AssistantLink = z.object({ label: z.string(), href: z.string() });
export type AssistantLink = z.infer<typeof AssistantLink>;
export const AssistantMessage = z.object({ id: Id, role: z.enum(["student", "assistant"]), text: z.string(), links: z.array(AssistantLink), createdAt: z.string() });
export type AssistantMessage = z.infer<typeof AssistantMessage>;

/** What the server sends while it answers: what it is doing, then the saved question and answer, or why there is none. */
export const AssistantEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("doing"), text: z.string() }),
  z.object({ type: z.literal("done"), messages: z.array(AssistantMessage) }),
  z.object({ type: z.literal("failed"), message: z.string() }),
]);
export type AssistantEvent = z.infer<typeof AssistantEvent>;
