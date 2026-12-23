// Final Reminders, second reminders (#192) and alerts (#193) on the Student's phone: the emails' rules, sent on their own through Firebase.
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { alertForPhone, waitsInQuietHours } from "@/server/data/alerts";
import { getNotify } from "@/server/data/settings";
import { db } from "@/server/db/client";
import { activityEvent, phone, phoneMessage, session, user } from "@/server/db/schema";
import { alertEmailed } from "@/server/domain/email-settings";
import { phoneMessageText } from "@/server/domain/phone-message";
import { inQuietHours } from "@/server/domain/reminders";
import { instantToLocal } from "@/server/domain/time";
import { log } from "@/server/log";
import { firebase, type Firebase } from "./firebase";
import { dueReminders } from "./jobs";

const LONGEST_TTL = 2_419_200; // Google's: 4 weeks
const DAY_MS = 24 * 3_600_000; // an older alert isn't news any more, as for the held emails
const BUDGET_MS = 30_000; // a Firebase that hangs mustn't hold up the jobs after this one; the next tick goes on

/**
 * Sends what is due to every phone that is signed in. A failed one is tried again each minute until its Deadline, also
 * where Google asks not to (a refused key): once the key is corrected, the reminders then go by themselves.
 * shortcut: a Retry-After longer than a minute isn't kept (there is one phone).
 * `startedAt`: when the tick began, by the real clock. The emails before this job can take minutes, and a reminder must
 * not outlive its Deadline.
 */
export async function runPhoneReminders(now: Date, startedAt = Date.now()) {
  const google = firebase();
  if (!google) return;
  const stopAt = Date.now() + BUDGET_MS;
  const phones = await db
    .select({ id: phone.id, studentId: phone.studentId, address: phone.address, keyEnc: phone.keyEnc, timeFormat: user.timeFormat, alertsOff: user.alertsOff, createdAt: phone.createdAt, signedInAt: session.createdAt })
    .from(phone)
    .innerJoin(session, eq(session.id, phone.sessionId))
    .innerJoin(user, eq(user.id, phone.studentId))
    .where(and(gt(session.expiresAt, now), isNull(phone.addressGoneAt)));
  for (const { keyEnc, ...row } of phones) {
    try {
      const p = { ...row, key: Buffer.from(decrypt(keyEnc, loadKey()), "base64") };
      if (await remind(p, google, now, startedAt, stopAt)) await sendAlerts(p, google, now, startedAt, stopAt);
    } catch (e) {
      log.warn("phone reminders failed", { phoneId: row.id, error: e }); // for example a phone taken off meanwhile
    }
  }
}

type Phone = { id: string; studentId: string; address: string; key: Buffer; timeFormat: "24h" | "12h"; alertsOff: string[]; createdAt: Date; signedInAt: Date };

/** False once Google has dropped the phone's address. */
async function remind(p: Phone, google: Firebase, now: Date, startedAt: number, stopAt: number) {
  for (const { item: d, kind } of await dueReminders(p.studentId, now)) {
    if (Date.now() > stopAt) return true;
    const ttl = Math.min(LONGEST_TTL, Math.floor((+d.dueAt! - +now - (Date.now() - startedAt)) / 1000));
    if (ttl < 1) continue;
    const claimed = await claim({ studentId: p.studentId, phoneId: p.id, kind: kind === "final" ? "final_reminder" : "second_reminder", entityType: d.deadline.type, entityId: d.id, dueAt: d.dueAt! });
    if (!claimed) continue;
    if (!(await deliver(p, google, claimed.id, phoneMessageText(d.deadline, kind, claimed.createdAt, p.timeFormat), ttl))) return false;
  }
  return true;
}

/**
 * The alerts of the last day, whoever raised them, and the classes that weren't recorded, read from the Activity Log. None from before this sign-in, or from
 * before phone reminders were switched on again (that makes a new phone row).
 */
async function sendAlerts(p: Phone, google: Firebase, now: Date, startedAt: number, stopAt: number) {
  const since = new Date(Math.max(+p.signedInAt, +p.createdAt, +now - DAY_MS));
  const events = await db
    .select({ id: activityEvent.id, cause: sql<string>`coalesce(${activityEvent.payload}->>'cause', ${activityEvent.kind}::text)`, payload: activityEvent.payload, createdAt: activityEvent.createdAt })
    .from(activityEvent)
    .where(and(eq(activityEvent.studentId, p.studentId), inArray(activityEvent.kind, ["alert", "recording_failed"]), gt(activityEvent.createdAt, since)))
    .orderBy(activityEvent.createdAt);
  if (!events.length) return;
  const quiet = inQuietHours(instantToLocal(now).time, await getNotify(p.studentId));
  for (const { id, cause, payload, createdAt } of events) {
    if (Date.now() > stopAt) return;
    const text = alertForPhone(cause, payload, createdAt);
    if (!text) continue;
    const alert = { studentId: p.studentId, phoneId: p.id, kind: "alert" as const, activityEventId: id };
    if (!alertEmailed(cause, p.alertsOff)) {
      // Noted, so turning this alert on later doesn't send the old one.
      await db.insert(phoneMessage).values({ ...alert, status: "skipped" }).onConflictDoNothing();
      continue;
    }
    // Not read from the event's emailWaiting: that is set a moment late, and again whenever Resend fails.
    if (quiet && waitsInQuietHours(cause)) continue;
    const ttl = Math.floor((+createdAt + DAY_MS - +now - (Date.now() - startedAt)) / 1000);
    if (ttl < 1) continue;
    const claimed = await claim(alert);
    if (claimed && !(await deliver(p, google, claimed.id, text, ttl))) return;
  }
}

/** Sends one claimed message and records the outcome. False once Google has dropped the phone's address. */
async function deliver(p: Phone, google: Firebase, messageId: string, text: object, ttl: number) {
  const result = await google.send(p.address, encrypt(JSON.stringify(text), p.key).toString("base64"), ttl);
  const error = result.ok ? null : `${result.reason}: ${result.code}`;
  await db.update(phoneMessage).set(result.ok ? { status: "sent", sentAt: new Date(), error } : { status: "failed", error }).where(eq(phoneMessage.id, messageId));
  if (result.ok) return true;
  log.warn("phone reminder failed", { phoneId: p.id, phoneMessageId: messageId, error });
  if (result.reason !== "gone") return true;
  // Only this address: the app may have given a new one meanwhile. updatedAt stays when the app last gave it (phone-stopped.ts).
  await db.update(phone).set({ addressGoneAt: new Date(), updatedAt: sql`${phone.updatedAt}` }).where(and(eq(phone.id, p.id), eq(phone.address, p.address)));
  return false;
}

/**
 * As for the emails (claim.ts): the unique index makes the insert the lock, and a failed row, or one stuck in `sending`
 * for 2 minutes, is taken again. Null: already sent, or being sent. createdAt stays, so a retry says when it was first sent.
 */
async function claim(
  message: { studentId: string; phoneId: string } & ({ kind: "final_reminder" | "second_reminder"; entityType: "assignment" | "exam"; entityId: string; dueAt: Date } | { kind: "alert"; activityEventId: string }),
) {
  const row = { id: phoneMessage.id, createdAt: phoneMessage.createdAt };
  const [inserted] = await db.insert(phoneMessage).values({ ...message, status: "sending", attempts: 1, attemptedAt: new Date() }).onConflictDoNothing().returning(row);
  if (inserted) return inserted;
  const [again] = await db
    .update(phoneMessage)
    .set({ status: "sending", attempts: sql`${phoneMessage.attempts} + 1`, attemptedAt: new Date() })
    .where(
      and(
        eq(phoneMessage.phoneId, message.phoneId),
        message.kind === "alert"
          ? eq(phoneMessage.activityEventId, message.activityEventId)
          : and(eq(phoneMessage.kind, message.kind), eq(phoneMessage.entityType, message.entityType), eq(phoneMessage.entityId, message.entityId), eq(phoneMessage.dueAt, message.dueAt)),
        sql`(${phoneMessage.status} = 'failed' or (${phoneMessage.status} = 'sending' and ${phoneMessage.attemptedAt} < now() - interval '2 minutes'))`,
      ),
    )
    .returning(row);
  return again ?? null;
}
