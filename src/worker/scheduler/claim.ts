// Claiming an email before sending it: the unique indexes on email_log make the insert the lock, so two ticks
// (or two workers during a deploy) can never both send. A failed or stuck row is reclaimed for a retry.
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { emailLog } from "@/server/db/schema";
import { deliver, type Message, reclaim } from "@/server/email/resend";

type Key = { studentId: string; kind: "digest" | "final_reminder" | "second_reminder" | "weekly_review"; digestDate?: string; entityType?: "assignment" | "exam"; entityId?: string; dueAt?: Date };

export async function claimAndSend(key: Key, msg: Message) {
  const [claimed] = await db
    .insert(emailLog)
    .values({ ...key, subject: msg.subject, status: "sending", attempts: 1, attemptedAt: new Date() })
    .onConflictDoNothing()
    .returning({ id: emailLog.id });
  if (claimed) return deliver(claimed.id, msg);

  const where =
    key.kind === "digest" || key.kind === "weekly_review"
      ? and(eq(emailLog.studentId, key.studentId), eq(emailLog.kind, key.kind), eq(emailLog.digestDate, key.digestDate!))
      : and(eq(emailLog.studentId, key.studentId), eq(emailLog.kind, key.kind), eq(emailLog.entityType, key.entityType!), eq(emailLog.entityId, key.entityId!), eq(emailLog.dueAt, key.dueAt!));
  const [existing] = await db.select({ id: emailLog.id }).from(emailLog).where(where);
  if (existing && (await reclaim(existing.id))) return deliver(existing.id, msg);
  return null; // already sent, being sent, or skipped
}

/** A digest or weekly review with nothing to report is recorded, so it isn't reconsidered every minute. */
export const recordSkipped = (studentId: string, kind: "digest" | "weekly_review", digestDate: string) =>
  db.insert(emailLog).values({ studentId, kind, digestDate, subject: "(nothing to report)", status: "skipped" }).onConflictDoNothing();

/** When the previous day's digest went out (or was skipped). Today's own attempts don't count, so a retry keeps its content. */
export async function lastDigestAt(studentId: string, today: string) {
  // Raw max() comes back as text, not a Date.
  const [row] = await db
    .select({ at: sql<string | null>`max(${emailLog.createdAt})` })
    .from(emailLog)
    .where(and(eq(emailLog.studentId, studentId), eq(emailLog.kind, "digest"), sql`${emailLog.status} in ('sent', 'skipped')`, sql`${emailLog.digestDate} < ${today}`));
  return row?.at ? new Date(row.at) : null;
}
