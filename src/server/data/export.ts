// Export my data (#61; design M2 Setup and extras): what the Student made or can see, as one JSON snapshot.
// shortcut: the whole export is built in memory; move to paged streaming if exports pass about 20 MB.
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { EXPORTED } from "@/server/domain/export-tables";
import { APP_TIME_ZONE, todayIn } from "@/server/domain/time";

export async function exportData(studentId: string, now = new Date()) {
  // One consistent snapshot even if the worker writes meanwhile; rows keep the database's column names.
  return db.transaction(
    async (tx) => {
      const [me] = await tx.select({ email: user.email, name: user.name, createdAt: user.createdAt }).from(user).where(eq(user.id, studentId));
      const tables: Record<string, unknown[]> = {};
      for (const t of EXPORTED) tables[t] = (await tx.execute(sql`select * from ${sql.identifier(t)} where student_id = ${studentId} order by 1`)).rows;
      return { formatVersion: 1, exportedAt: now.toISOString(), timeZone: APP_TIME_ZONE, student: me, tables };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export const exportFileName = (now = new Date()) => `course-manager-export-${todayIn(now)}.json`;
