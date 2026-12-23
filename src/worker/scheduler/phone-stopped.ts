// "Your phone no longer gets reminders" (#193): one email each time phone reminders stop, unless the Student signed out or
// switched them off (both remove the phone row). It never goes to a phone.
import { and, eq, gt, lte, max, sql } from "drizzle-orm";
import { raiseAlert } from "@/server/data/alerts";
import { loadOpenDeadlines } from "@/server/data/assessments";
import { getNotify } from "@/server/data/settings";
import { db } from "@/server/db/client";
import { phone, phoneMessage, session } from "@/server/db/schema";
import { inQuietHours } from "@/server/domain/reminders";
import { instantToLocal, todayIn } from "@/server/domain/time";
import { log } from "@/server/log";
import { firebase } from "./firebase";

const DAY_MS = 24 * 3_600_000;
const FORGET_AFTER_MS = 40 * DAY_MS;

/** Worked out again each minute from the phone's state now, so one that is back before the email goes causes none. */
export async function runPhoneStopped(now: Date) {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return; // phone reminders are off on purpose
  const rows = await db
    .select({ id: phone.id, studentId: phone.studentId, addressGoneAt: phone.addressGoneAt, createdAt: phone.createdAt, updatedAt: phone.updatedAt, expiresAt: session.expiresAt })
    .from(phone)
    .leftJoin(session, eq(session.id, phone.sessionId));
  const phones = rows.map((p) => {
    const signedIn = !!p.expiresAt && +p.expiresAt > +now;
    return { ...p, signedIn, lost: !signedIn || !!p.addressGoneAt };
  });
  for (const p of phones) {
    try {
      // Reinstalled, or signed in again with a new address: the phone that works is the newer row.
      const replaced = p.lost && phones.some((o) => o.studentId === p.studentId && !o.lost && +o.createdAt > +p.updatedAt);
      if (replaced) await forget(p.id, now);
      else await tellIfStopped(p, now);
    } catch (e) {
      log.warn("phone stopped check failed", { phoneId: p.id, error: e });
    }
  }
}

type Phone = { id: string; studentId: string; createdAt: Date; updatedAt: Date; signedIn: boolean; lost: boolean };

async function tellIfStopped(p: Phone, now: Date) {
  // updatedAt is when the app last gave this phone: ending its session or dropping its address doesn't move it.
  const since = p.lost ? p.updatedAt : await undeliveredSince(p, now);
  if (!since || +since >= +now) return; // it works, or was given or reached during this tick: the next one looks again
  if (inQuietHours(instantToLocal(now).time, await getNotify(p.studentId))) return;
  const raised = await raiseAlert(p.studentId, p.lost ? "phone_stopped" : "phone_not_reached", {}, now, since);
  // Not straight after the email: signing in with the same address would then bring its reminders a second time.
  if (!raised && !p.signedIn && +now - +p.updatedAt > FORGET_AFTER_MS) await forget(p.id, now);
}

/** Only if the app hasn't given it again during this tick. */
const forget = (id: string, now: Date) => db.delete(phone).where(and(eq(phone.id, id), lte(phone.updatedAt, now)));

/** When a message last reached this phone (or it was added), if Google refuses our key or let a Final Reminder's Deadline pass. Null: it works. */
async function undeliveredSince(p: Phone, now: Date): Promise<Date | null> {
  const [last] = await db.select({ sentAt: max(phoneMessage.sentAt) }).from(phoneMessage).where(eq(phoneMessage.phoneId, p.id));
  const since = last?.sentAt ?? p.createdAt;
  if (!firebase()) return since; // the key is set but can't be read
  const failed = await db
    .select({ kind: phoneMessage.kind, entityId: phoneMessage.entityId, dueAt: phoneMessage.dueAt, error: phoneMessage.error })
    .from(phoneMessage)
    .where(
      and(
        eq(phoneMessage.phoneId, p.id),
        eq(phoneMessage.status, "failed"),
        gt(phoneMessage.attempts, 1), // one bad answer isn't a stop
        gt(phoneMessage.attemptedAt, new Date(Math.max(+since, +now - DAY_MS))),
        sql`${phoneMessage.error} ~ '^(key_refused|failed)'`,
      ),
    );
  if (failed.some((m) => m.error!.startsWith("key_refused"))) return since;
  const late = failed.filter((m) => m.kind === "final_reminder" && +m.dueAt! <= +now);
  if (!late.length) return null;
  // Submitted, moved or deleted meanwhile: that reminder wasn't missed.
  const open = await loadOpenDeadlines(p.studentId, { examsFrom: todayIn(new Date(+now - DAY_MS)), includeTba: false });
  return late.some((m) => open.some((d) => d.id === m.entityId && +d.dueAt! === +m.dueAt!)) ? since : null;
}
