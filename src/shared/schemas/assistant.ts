// The Assistant (M5, #144; docs/designs/assistant.md): one chat per Student.
import * as z from "zod";
import { Id } from "./common";

export const ASSISTANT_MAX_CHARS = 1000;
export const AssistantSend = z.strictObject({ text: z.string().trim().min(1, "Type a question").max(ASSISTANT_MAX_CHARS, `Use at most ${ASSISTANT_MAX_CHARS} characters`) });

export const AssistantLink = z.object({ label: z.string(), href: z.string() });
export type AssistantLink = z.infer<typeof AssistantLink>;

/** One change the Assistant made (#145), as the server did it, with Undo while nothing has changed the item since. */
export const AssistantAction = z.object({ id: Id, summary: z.string(), undoneAt: z.string().nullable(), canUndo: z.boolean(), undoBlockedReason: z.string().nullable(), createdAt: z.string(),
  // Reading again (#147) takes a while and has no Undo of its own: what came of it, and whether it is still to come.
  result: z.string().nullable(), waiting: z.boolean(),
});
export type AssistantAction = z.infer<typeof AssistantAction>;
/** Changes waiting for Apply. `changes` says exactly what will happen. */
export const AssistantProposal = z.object({ id: Id, status: z.enum(["open", "applied", "cancelled", "expired"]), changes: z.array(z.string()) });
export type AssistantProposal = z.infer<typeof AssistantProposal>;

export const AssistantMessage = z.object({
  id: Id, role: z.enum(["student", "assistant"]), text: z.string(), links: z.array(AssistantLink), createdAt: z.string(),
  choices: z.array(z.string()), actions: z.array(AssistantAction), proposal: AssistantProposal.nullable(),
});
export type AssistantMessage = z.infer<typeof AssistantMessage>;

export const AssistantChat = z.object({ answering: z.boolean(), messages: z.array(AssistantMessage) });
export type AssistantChat = z.infer<typeof AssistantChat>;

/** What Apply and Cancel answer: the message it belongs to, and what stopped it halfway. */
export const AssistantDecided = z.object({ message: AssistantMessage.nullable(), problem: z.string().nullable() });

/** What the server sends while it answers: what it is doing, then the saved question and answer, or why there is none. */
export const AssistantEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("doing"), text: z.string() }),
  z.object({ type: z.literal("done"), messages: z.array(AssistantMessage) }),
  z.object({ type: z.literal("failed"), message: z.string() }),
]);
export type AssistantEvent = z.infer<typeof AssistantEvent>;
