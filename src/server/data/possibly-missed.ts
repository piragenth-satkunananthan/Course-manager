// Its own file: activity.ts and assessments.ts both need it, and activity.ts reaches assessments.ts through the Assistant.
import { and, eq } from "drizzle-orm";
import type { db, Tx } from "@/server/db/client";
import { inboxMessage } from "@/server/db/schema";

/** The message leaves the Activity Log and the digest. False when it isn't Possibly Missed (any more). */
export async function resolvePossiblyMissed(x: typeof db | Tx, studentId: string, id: string) {
  const done = await x
    .update(inboxMessage)
    .set({ possiblyMissed: false })
    .where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.id, id), eq(inboxMessage.possiblyMissed, true)))
    .returning({ id: inboxMessage.id });
  return done.length > 0;
}
