// The Assistant's chat (M5, #144): one message at a time, kept encrypted until it is cleared, its Semester is archived
// or the account is deleted. Archiving erases it in semesters.ts. The AI is asked in src/server/assistant; here is what is stored, and the limits.
import { and, desc, eq } from "drizzle-orm";
import { answer, NoAnswer } from "@/server/assistant/answer";
import { type AskAi, nimChat } from "@/server/assistant/nim-chat";
import { startAsk } from "@/server/assistant/tools";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { assistantMessage, semester } from "@/server/db/schema";
import { AppError } from "@/server/http/errors";
import { log } from "@/server/log";
import type { AssistantEvent, AssistantLink, AssistantMessage } from "@/shared/schemas/assistant";
import { getNimConfig } from "./nim";

const SHOWN = 100; // messages the panel opens with
const REMEMBERED = 10; // earlier messages the AI gets, for "and next week?"
const PER_MINUTE = 10;

// shortcut: both counted in this web process's memory (one container, v1); move to the rate_limit table if it scales out.
const sent = new Map<string, number[]>();
const busy = new Set<string>();

type Row = typeof assistantMessage.$inferSelect;
function toDto(r: Row, key: Buffer): AssistantMessage {
  return { id: r.id, role: r.role, text: decrypt(r.textEnc, key), links: r.linksEnc ? (JSON.parse(decrypt(r.linksEnc, key)) as AssistantLink[]) : [], createdAt: r.createdAt.toISOString() };
}

/** The latest messages, oldest first. */
export async function listChat(studentId: string, limit = SHOWN): Promise<AssistantMessage[]> {
  const rows = await db.select().from(assistantMessage).where(eq(assistantMessage.studentId, studentId)).orderBy(desc(assistantMessage.createdAt)).limit(limit);
  const key = loadKey();
  return rows.reverse().map((r) => toDto(r, key));
}

export async function clearChat(studentId: string) {
  if (busy.has(studentId)) throw new AppError("RATE_LIMITED", "Wait for the answer first.");
  await db.delete(assistantMessage).where(eq(assistantMessage.studentId, studentId));
  return null;
}

/** Stores the question and its answer together; not if the Semester was archived meanwhile, which erased the chat. */
async function save(studentId: string, semesterId: string | null, question: { text: string; at: Date }, reply: { text: string; links: AssistantLink[] }) {
  const key = loadKey();
  return db.transaction(async (tx) => {
    const base = { studentId, semesterId };
    const rows = [
      { ...base, role: "student" as const, textEnc: encrypt(question.text, key), createdAt: question.at },
      { ...base, role: "assistant" as const, textEnc: encrypt(reply.text, key), linksEnc: encrypt(JSON.stringify(reply.links), key), createdAt: new Date(Math.max(Date.now(), +question.at + 1)) },
    ];
    const [s] = semesterId ? await tx.select({ archivedAt: semester.archivedAt }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, semesterId))).for("share") : [{ archivedAt: null }];
    if (!s || s.archivedAt) return rows.map((r) => toDto({ linksEnc: null, ...r, id: crypto.randomUUID() }, key));
    return (await tx.insert(assistantMessage).values(rows).returning()).map((r) => toDto(r, key));
  });
}

/**
 * Takes one message and streams what happens (AssistantEvent, as server-sent events). The limits throw before anything
 * is sent. It carries on if the Student closes the page, so the answer is there when they come back. A question without
 * an answer isn't stored: the panel keeps it, to send again.
 */
export async function sendMessage(studentId: string, text: string, { ai, now = new Date() }: { ai?: AskAi; now?: Date } = {}): Promise<ReadableStream<Uint8Array>> {
  if (busy.has(studentId)) throw new AppError("RATE_LIMITED", "Wait for the answer to your last message first.");
  const recent = (sent.get(studentId) ?? []).filter((t) => Date.now() - t < 60_000);
  if (recent.length >= PER_MINUTE) throw new AppError("RATE_LIMITED", "Too many messages. Wait a minute and try again.");
  sent.set(studentId, [...recent, Date.now()]);
  busy.add(studentId);

  const encoder = new TextEncoder();
  let open = true;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: AssistantEvent) => open && controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      const work = async () => {
        const ask = await startAsk(studentId, now);
        const history = await listChat(studentId, REMEMBERED);
        const reply = await answer(ask, history, text, { ai: ai ?? nimChat(await getNimConfig(studentId)), doing: (t) => send({ type: "doing", text: t }) });
        send({ type: "done", messages: await save(studentId, ask.semester?.id ?? null, { text, at: now }, reply) });
      };
      void work()
        .catch((e) => {
          if (!(e instanceof NoAnswer)) log.error("assistant failed", { error: e });
          send({ type: "failed", message: e instanceof NoAnswer ? e.message : "Something went wrong. Try again." });
        })
        .finally(() => {
          busy.delete(studentId);
          if (open) controller.close();
        });
    },
    cancel() {
      open = false;
    },
  });
}
