// Banners from the health signals and the WhatsApp Link (design §10), and the AI state the capture heartbeat reads.
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { healthSignal, inboxMessage, user, waSession } from "@/server/db/schema";
import { evaluateHealth, type Signals } from "@/server/domain/health";

/** The health_signal rows as the domain's Signals. Used by the banners and the worker's heartbeat. */
export async function readSignals(): Promise<Signals> {
  const rows = await db.select().from(healthSignal);
  return Object.fromEntries(rows.map((r) => [r.component, { lastOkAt: r.lastOkAt, lastErrorAt: r.lastErrorAt }]));
}

/** Records a component as up or down in health_signal (design §10). */
export async function recordHealth(component: (typeof healthSignal.$inferInsert)["component"], ok: boolean, detail: string | null = null, now = new Date()) {
  const set = ok ? { lastOkAt: now, detail } : { lastErrorAt: now, detail };
  await db.insert(healthSignal).values({ component, ...set }).onConflictDoUpdate({ target: healthSignal.component, set });
}

/** The Student's AI state: how long their oldest waiting (pending or processing) message has waited, and whether paused. */
export async function readAiState(studentId: string, now: Date) {
  const [w] = await db
    .select({ oldest: sql<string | null>`min(${inboxMessage.receivedAt})` })
    .from(inboxMessage)
    .where(and(eq(inboxMessage.studentId, studentId), inArray(inboxMessage.status, ["pending", "processing"])));
  const [p] = await db.select({ paused: user.autoChangesPaused }).from(user).where(eq(user.id, studentId));
  return { oldestWaitingMs: w?.oldest ? +now - +new Date(w.oldest) : null, paused: !!p?.paused };
}

/** At most two, most severe first (design-system §6.10): WhatsApp disconnected, the worker, the AI, paused. */
export async function getBanners(studentId: string, now = new Date()) {
  const [s] = await db.select({ status: waSession.status, disconnectedAt: waSession.disconnectedAt }).from(waSession).where(eq(waSession.studentId, studentId));
  const signals = await readSignals();
  // Reconnecting keeps status "connected"; failing for over 30 minutes means messages aren't being read (Dec 2026 405s).
  const ws = signals.wa_socket;
  const stuckSince = s?.status === "connected" && ws?.lastErrorAt && ws.lastOkAt && +ws.lastErrorAt > +ws.lastOkAt && +now - +ws.lastOkAt > 30 * 60_000 ? ws.lastOkAt : null;
  const whatsapp =
    s && (s.status === "logged_out" || (s.status === "error" && s.disconnectedAt)) ? [{ kind: "whatsapp_disconnected" as const, since: s.disconnectedAt?.toISOString() ?? null }]
    : stuckSince ? [{ kind: "whatsapp_disconnected" as const, since: stuckSince.toISOString() }]
    : [];
  return [...whatsapp, ...evaluateHealth(signals, now, await readAiState(studentId, now)).banners].slice(0, 2);
}
