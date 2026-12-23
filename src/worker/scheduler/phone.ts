// Final Reminders and second reminders on the Student's phone (#192): the emails' rules, sent on their own through Firebase.
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { decrypt, encrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { phone, phoneMessage, session, user } from "@/server/db/schema";
import { phoneMessageText } from "@/server/domain/phone-message";
import { log } from "@/server/log";
import { firebase, type Firebase } from "./firebase";
import { dueReminders } from "./jobs";

const LONGEST_TTL = 2_419_200; // Google's: 4 weeks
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
    .select({ id: phone.id, studentId: phone.studentId, address: phone.address, keyEnc: phone.keyEnc, timeFormat: user.timeFormat })
    .from(phone)
    .innerJoin(session, eq(session.id, phone.sessionId))
    .innerJoin(user, eq(user.id, phone.studentId))
    .where(and(gt(session.expiresAt, now), isNull(phone.addressGoneAt)));
  for (const p of phones) {
    try {
      await remind(p, google, now, startedAt, stopAt);
    } catch (e) {
      log.warn("phone reminders failed", { phoneId: p.id, error: e }); // for example a phone taken off meanwhile
    }
  }
}

type Phone = { id: string; studentId: string; address: string; keyEnc: Buffer; timeFormat: "24h" | "12h" };

async function remind(p: Phone, google: Firebase, now: Date, startedAt: number, stopAt: number) {
  const key = Buffer.from(decrypt(p.keyEnc, loadKey()), "base64");
  for (const { item: d, kind } of await dueReminders(p.studentId, now)) {
    if (Date.now() > stopAt) return;
    const ttl = Math.min(LONGEST_TTL, Math.floor((+d.dueAt! - +now - (Date.now() - startedAt)) / 1000));
    if (ttl < 1) continue;
    const claimed = await claim({ studentId: p.studentId, phoneId: p.id, kind: kind === "final" ? "final_reminder" : "second_reminder", entityType: d.deadline.type, entityId: d.id, dueAt: d.dueAt! });
    if (!claimed) continue;
    const text = phoneMessageText(d.deadline, kind, claimed.createdAt, p.timeFormat);
    const result = await google.send(p.address, encrypt(JSON.stringify(text), key).toString("base64"), ttl);
    const error = result.ok ? null : `${result.reason}: ${result.code}`;
    await db.update(phoneMessage).set(result.ok ? { status: "sent", sentAt: new Date(), error } : { status: "failed", error }).where(eq(phoneMessage.id, claimed.id));
    if (result.ok) continue;
    log.warn("phone reminder failed", { phoneId: p.id, phoneMessageId: claimed.id, error });
    if (result.reason !== "gone") continue;
    // Only this address: the app may have given a new one meanwhile.
    await db.update(phone).set({ addressGoneAt: new Date() }).where(and(eq(phone.id, p.id), eq(phone.address, p.address)));
    return;
  }
}

/**
 * As for the emails (claim.ts): the unique index makes the insert the lock, and a failed row, or one stuck in `sending`
 * for 2 minutes, is taken again. Null: already sent, or being sent. createdAt stays, so a retry says when it was first sent.
 */
async function claim(reminder: { studentId: string; phoneId: string; kind: "final_reminder" | "second_reminder"; entityType: "assignment" | "exam"; entityId: string; dueAt: Date }) {
  const row = { id: phoneMessage.id, createdAt: phoneMessage.createdAt };
  const [inserted] = await db.insert(phoneMessage).values({ ...reminder, status: "sending", attempts: 1, attemptedAt: new Date() }).onConflictDoNothing().returning(row);
  if (inserted) return inserted;
  const [again] = await db
    .update(phoneMessage)
    .set({ status: "sending", attempts: sql`${phoneMessage.attempts} + 1`, attemptedAt: new Date() })
    .where(
      and(
        eq(phoneMessage.phoneId, reminder.phoneId),
        eq(phoneMessage.kind, reminder.kind),
        eq(phoneMessage.entityType, reminder.entityType),
        eq(phoneMessage.entityId, reminder.entityId),
        eq(phoneMessage.dueAt, reminder.dueAt),
        sql`(${phoneMessage.status} = 'failed' or (${phoneMessage.status} = 'sending' and ${phoneMessage.attemptedAt} < now() - interval '2 minutes'))`,
      ),
    )
    .returning(row);
  return again ?? null;
}
