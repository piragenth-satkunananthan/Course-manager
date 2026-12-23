// The Android app's phone (#192): its Firebase address and message key, kept with the session that gave them.
import { and, eq, inArray, or } from "drizzle-orm";
import { encrypt, loadKey } from "@/server/crypto";
import { db } from "@/server/db/client";
import { phone, user } from "@/server/db/schema";
import type { PhonePut, PhoneRegisterAgain } from "@/shared/schemas/phone";

/** Sent at every opening of the app. The same phone keeps its row, so a reminder it already had isn't sent again. */
export async function savePhone(studentId: string, sessionId: string, { address, key }: PhonePut): Promise<PhoneRegisterAgain | null> {
  const values = { sessionId, address, keyEnc: encrypt(key, loadKey()), addressGoneAt: null };
  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, studentId)).for("update"); // two at once take turns
    const found = await tx.select().from(phone).where(or(eq(phone.address, address), eq(phone.sessionId, sessionId)));
    const same = found.find((p) => p.address === address);
    const keep = same?.studentId === studentId ? same : found.find((p) => p.sessionId === sessionId);
    const others = found.filter((p) => p !== keep).map((p) => p.id); // also another Student's phone with this address
    if (others.length) await tx.delete(phone).where(inArray(phone.id, others));
    if (keep) await tx.update(phone).set(values).where(eq(phone.id, keep.id));
    else await tx.insert(phone).values({ studentId, ...values });
    return same?.addressGoneAt ? { registerAgain: true } : null;
  });
}

export async function deletePhone(studentId: string, sessionId: string) {
  await db.delete(phone).where(and(eq(phone.studentId, studentId), eq(phone.sessionId, sessionId)));
  return null;
}
