// The Assistant's chat (M5, #144): one message at a time, kept encrypted until it is cleared, its Semester is archived
// or the account is deleted. Archiving erases it in semesters.ts. The AI is asked in src/server/assistant; here is what is stored, and the limits.
import { and, desc, eq } from "drizzle-orm";
import { answer, NoAnswer } from "@/server/assistant/answer";
import { type AskAi, nimChat } from "@/server/assistant/nim-chat";
import type { Planned } from "@/server/assistant/plan";
import { startAsk } from "@/server/assistant/tools";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { assistantAction, assistantMessage, assistantProposal, course, semester } from "@/server/db/schema";
import { AppError, notFound } from "@/server/http/errors";
import { log } from "@/server/log";
import type { AssistantChat, AssistantEvent, AssistantLink, AssistantMessage } from "@/shared/schemas/assistant";
import type { StepSuggestion } from "@/shared/schemas/assignment-step";
import { listAssignments } from "./assessments";
import { applyProposal, cancelProposal, cardsFor, runChanges, saveProposal } from "./assistant-changes";
import { getNimConfig } from "./nim";

const SHOWN = 100; // messages the panel opens with
const REMEMBERED = 10; // earlier messages the AI gets, for "and next week?"
const PER_MINUTE = 10;

// shortcut: both counted in this web process's memory (one container, v1); move to the rate_limit table if it scales out.
const sent = new Map<string, number[]>();
// On globalThis: Next.js may give each route its own copy of this module, and two routes read it.
const busy = ((globalThis as { assistantBusy?: Set<string> }).assistantBusy ??= new Set<string>());

type Row = typeof assistantMessage.$inferSelect;
async function toDtos(studentId: string, rows: Row[]): Promise<AssistantMessage[]> {
  const key = loadKey();
  const { actions, proposals } = await cardsFor(studentId, rows.filter((r) => r.role === "assistant").map((r) => r.id));
  const json = <T>(enc: Buffer | null) => (enc ? (JSON.parse(decrypt(enc, key)) as T[]) : []);
  return rows.map((r) => ({
    id: r.id, role: r.role, text: decrypt(r.textEnc, key), links: json<AssistantLink>(r.linksEnc), createdAt: r.createdAt.toISOString(),
    choices: json<string>(r.choicesEnc), actions: actions.get(r.id) ?? [], proposal: proposals.get(r.id) ?? null,
  }));
}

/** The latest messages, oldest first. */
export async function listChat(studentId: string, limit = SHOWN): Promise<AssistantMessage[]> {
  const rows = await db.select().from(assistantMessage).where(eq(assistantMessage.studentId, studentId)).orderBy(desc(assistantMessage.createdAt)).limit(limit);
  return toDtos(studentId, rows.reverse());
}

/** The chat, and whether an answer is still on its way: for the app, whose connection may have dropped meanwhile (#210). */
export async function readChat(studentId: string): Promise<AssistantChat> {
  const answering = busy.has(studentId); // before the list: once this is false, the answer is in it or never comes
  return { answering, messages: await listChat(studentId) };
}

/** Apply or Cancel on a proposal: the answer it belongs to, as it stands now, and what stopped it halfway. */
export async function decideProposal(studentId: string, id: string, decision: "apply" | "cancel") {
  const { messageId, problem } = decision === "apply" ? await applyProposal(studentId, id) : { messageId: await cancelProposal(studentId, id), problem: null };
  const rows = await db.select().from(assistantMessage).where(and(eq(assistantMessage.studentId, studentId), eq(assistantMessage.id, messageId)));
  return { message: (await toDtos(studentId, rows))[0] ?? null, problem };
}

export async function clearChat(studentId: string) {
  if (busy.has(studentId)) throw new AppError("RATE_LIMITED", "Wait for the answer first.");
  // The changes themselves stay; their Undo here goes with the chat.
  await db.transaction(async (tx) => {
    for (const t of [assistantMessage, assistantProposal, assistantAction]) await tx.delete(t).where(eq(t.studentId, studentId));
  });
  return null;
}

/** Stores the question and its answer together; not if the Semester was archived meanwhile, which erased the chat. */
async function save(studentId: string, semesterId: string | null, question: { text: string; at: Date }, reply: { id: string; text: string; links: AssistantLink[]; choices: string[]; heardGroup: boolean }) {
  const key = loadKey();
  const saved = await db.transaction(async (tx): Promise<Row[]> => {
    const base = { studentId, semesterId, linksEnc: null, choicesEnc: null, heardGroup: false };
    const rows = [
      { ...base, id: crypto.randomUUID(), role: "student" as const, textEnc: encrypt(question.text, key), createdAt: question.at },
      { ...base, id: reply.id, role: "assistant" as const, textEnc: encrypt(reply.text, key), linksEnc: encrypt(JSON.stringify(reply.links), key), choicesEnc: encrypt(JSON.stringify(reply.choices), key), heardGroup: reply.heardGroup, createdAt: new Date(Math.max(Date.now(), +question.at + 1)) },
    ];
    const [s] = semesterId ? await tx.select({ archivedAt: semester.archivedAt }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.id, semesterId))).for("share") : [{ archivedAt: null }];
    if (!s || s.archivedAt) return rows;
    return tx.insert(assistantMessage).values(rows).returning();
  });
  return toDtos(studentId, saved);
}

/** An earlier message as the AI gets it: with what became of its changes, which its own words can't know. */
const withCards = (m: AssistantMessage) => ({
  role: m.role,
  text: [
    m.text,
    ...m.actions.map((a) => `[${a.undoneAt ? "The Student undid" : "Done"}: ${a.summary}]`),
    ...(m.proposal && m.proposal.status !== "applied" ? [`[Not done, ${{ open: "still waiting for Apply", cancelled: "the Student cancelled it", expired: "it expired" }[m.proposal.status]}: ${m.proposal.changes.join("; ")}]`] : []),
  ].join("\n"),
});

/** One question at a time, and not too many: throws, or returns what to call when it is answered. */
function takeTurn(studentId: string) {
  if (busy.has(studentId)) throw new AppError("RATE_LIMITED", "Wait for the answer to your last message first.");
  const recent = (sent.get(studentId) ?? []).filter((t) => Date.now() - t < 60_000);
  if (recent.length >= PER_MINUTE) throw new AppError("RATE_LIMITED", "Too many messages. Wait a minute and try again.");
  sent.set(studentId, [...recent, Date.now()]);
  busy.add(studentId);
  return () => void busy.delete(studentId);
}

const SUGGEST_MS = 80_000; // the browser waits for one reply, and what is in front of the server gives up at 100 s
/**
 * Steps the AI suggests for an Assignment (#266): the chat's own way of doing it, with nothing saved and nothing in the
 * chat. The Student changes the list and adds it.
 */
export async function suggestSteps(studentId: string, assignmentId: string, { ai, now = new Date() }: { ai?: AskAi; now?: Date } = {}): Promise<StepSuggestion[]> {
  const a = (await listAssignments(studentId, {})).find((x) => x.id === assignmentId);
  if (!a) throw notFound("Assignment");
  const [of] = await db.select({ semesterId: course.semesterId }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, a.courseId)));
  const ask = await startAsk(studentId, now, of!.semesterId);
  if (!ask.courses.some((c) => c.id === a.courseId)) throw new AppError("CONFLICT", "This Course or its Semester is archived.");
  if (a.status === "submitted") throw new AppError("CONFLICT", "This is already submitted.");
  const done = takeTurn(studentId);
  try {
    const planned: Planned[] = [];
    const keep = async (c: Planned[]) => void planned.push(...c);
    const text = `Break the ${a.courseCode} Assignment "${a.title}", due ${a.dueDate}, into steps.`;
    await answer(ask, [], text, { ai: ai ?? nimChat(await getNimConfig(studentId)), doing: () => {}, changes: { run: async (c) => (await keep(c), { done: c.map((x) => x.says), problem: null }), propose: keep }, timeLimitMs: SUGGEST_MS });
    const steps = planned.map((p) => p.step).find((s) => s.do === "add_steps" && s.assignmentId === a.id) as Extract<Planned["step"], { do: "add_steps" }> | undefined;
    if (!steps) throw new NoAnswer("The AI had no steps to suggest. Try again, or add your own.");
    return steps.steps;
  } catch (e) {
    if (e instanceof NoAnswer) throw new AppError("RATE_LIMITED", e.message);
    throw e;
  } finally {
    done();
  }
}

/**
 * Takes one message and streams what happens (AssistantEvent, as server-sent events). The limits throw before anything
 * is sent. It carries on if the Student closes the page, so the answer is there when they come back. A question without
 * an answer isn't stored: the panel keeps it, to send again.
 */
export async function sendMessage(studentId: string, text: string, { ai, now = new Date() }: { ai?: AskAi; now?: Date } = {}): Promise<ReadableStream<Uint8Array>> {
  const done = takeTurn(studentId);

  const encoder = new TextEncoder();
  let open = true;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: AssistantEvent) => open && controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      const work = async () => {
        const ask = await startAsk(studentId, now);
        const heard = new Set((await db.select({ id: assistantMessage.id }).from(assistantMessage).where(and(eq(assistantMessage.studentId, studentId), assistantMessage.heardGroup))).map((r) => r.id));
        const history = (await listChat(studentId, REMEMBERED)).map((m) => ({ ...withCards(m), heardGroup: heard.has(m.id) }));
        const where = { studentId, semesterId: ask.semester?.id ?? null, messageId: crypto.randomUUID() };
        const changes = { run: (c: Planned[]) => runChanges(where, c), propose: (c: Planned[]) => saveProposal(where, c) };
        const reply = await answer(ask, history, text, { ai: ai ?? nimChat(await getNimConfig(studentId)), doing: (t) => send({ type: "doing", text: t }), changes });
        send({ type: "done", messages: await save(studentId, where.semesterId, { text, at: now }, { id: where.messageId, ...reply }) });
      };
      void work()
        .catch((e) => {
          if (!(e instanceof NoAnswer)) log.error("assistant failed", { error: e });
          send({ type: "failed", message: e instanceof NoAnswer ? e.message : "Something went wrong. Try again." });
        })
        .finally(() => {
          done();
          if (open) controller.close();
        });
    },
    cancel() {
      open = false;
    },
  });
}
