// Direct alerts (design §10, file 65): an email naming the cause, and an activity_event of kind alert.
// The same cause is sent at most once every 12 hours per Student (the recorder VM's: once each time it goes wrong, #129).
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { getNotify } from "@/server/data/settings";
import { db } from "@/server/db/client";
import { activityEvent, user } from "@/server/db/schema";
import { alertEmailed, recipient } from "@/server/domain/email-settings";
import { sendEmail } from "@/server/email/resend";
import { alertEmail } from "@/server/email/templates/alert";
import { inQuietHours } from "@/server/domain/reminders";
import { instantToLocal } from "@/server/domain/time";
import { formatDate, whyNotRecorded } from "@/lib/format";
import { short } from "@/server/domain/phone-message";
import type { PhoneAlert } from "@/shared/schemas/phone";

// `page`: where the phone's alert opens the website (#193). null: never sent to the phone.
type Cause = { title: string; page: string | null; whatToDo: string | ((detail: Record<string, unknown>) => string) };
const CAUSES = {
  whatsapp_logged_out: {
    title: "WhatsApp logged the app out",
    page: "/settings#whatsapp",
    whatToDo: "New announcements aren't being read. Open Settings → WhatsApp and link it again with a pairing code. If it keeps happening, check WhatsApp → Linked devices on your phone.",
  },
  whatsapp_replaced: {
    title: "another copy of the app connected to WhatsApp",
    page: "/settings#whatsapp",
    whatToDo: "This copy stopped reading WhatsApp so the two don't fight. If you didn't start another one, unlink and link again from Settings.",
  },
  whatsapp_not_started: {
    title: "WhatsApp reading couldn't start",
    page: "/settings#whatsapp",
    whatToDo: "The worker couldn't start reading WhatsApp (for example, the encryption key is missing). It retries every 5 minutes; check the server's .env.",
  },
  whatsapp_mismatch: {
    title: "WhatsApp refused the connection",
    page: "/settings#whatsapp",
    whatToDo: "WhatsApp reported a multi-device mismatch. Unlink from Settings, then link again with a pairing code.",
  },
  ai_overflow: {
    title: "one batch of messages asked for too many changes",
    page: "/activity",
    whatToDo: "The AI applied the first 10 changes and flagged the rest. Check the Activity Log for what was applied and what wasn't.",
  },
  ai_auth: {
    title: "the AI service refused the key or the model",
    page: "/settings#ai",
    whatToDo: "Auto Changes have stopped; messages are queued. Check NIM_API_KEY and NIM_MODEL in the server's .env (the key may be refused, or the model no longer offered). The AI checks again every 5 minutes.",
  },
  ai_outage: {
    title: "the AI service has been failing for over an hour",
    page: "/settings#ai",
    whatToDo: "NVIDIA NIM keeps timing out or refusing (busy or down). Auto Changes are delayed; messages are queued and retried every hour, and nothing is lost. If it lasts, check NIM's status page.",
  },
  drive_disconnected: {
    title: "Google Drive disconnected",
    page: "/settings#online-classes",
    whatToDo: "Google no longer accepts Course-manager's access to your Drive (it was removed, or it expired), so online classes can't be saved there. Open Settings → Online classes and connect Google Drive again.",
  },
  drive_almost_full: {
    title: "Google Drive is almost full",
    page: "/settings#online-classes",
    whatToDo: "Your Google account has less than 1 GB free, so the next online class's recording may not fit. Delete files you don't need and empty the bin in Google Drive (Gmail and Google Photos count too). You're told once until there is space again.",
  },
  recording_failed: {
    title: "an online class wasn't recorded",
    page: "/activity",
    whatToDo: (p) =>
      `${String(p.courseCode)} ${p.kind ? String(p.kind) : "class"} on ${formatDate(String(p.date))} at ${String(p.startTime)}: ${whyNotRecorded(String(p.reason))}.${p.driveLink ? ` The part that was recorded: ${String(p.driveLink)}` : " Ask someone who was there for what you missed."}`,
  },
  recorder_not_starting: {
    title: "the recorder isn't starting",
    page: "/settings#online-classes",
    whatToDo: "The recorder VM hasn't started for 10 minutes, so an online class starting now isn't being recorded. Course-manager tries every minute until 15 minutes after the class's start; if you can, record it yourself. Check the recorder VM in the Azure portal.",
  },
  recorder_not_shutting_down: {
    title: "the recorder can't be shut down",
    page: "/settings#online-classes",
    whatToDo: "For 30 minutes the recorder VM couldn't be shut down, or Azure didn't say that it is, and it costs money while it runs. Course-manager keeps trying every minute. In the Azure portal, open the recorder VM and choose Stop until it says Stopped (deallocated).",
  },
  final_reminder_undeliverable: {
    title: "a Final Reminder couldn't be sent",
    page: "/",
    whatToDo: "A reminder email failed until its Deadline passed. Check the dashboard for what's due, and check the Resend key and account.",
  },
  // Two causes, because each stop is counted from its own moment (phone-stopped.ts): a repaired address mustn't hide a refused key.
  phone_stopped: {
    title: "your phone no longer gets reminders",
    page: null,
    whatToDo: "Your phone no longer gets reminders. Open the app and sign in. Until then they come only by email.",
  },
  phone_not_reached: {
    title: "your phone no longer gets reminders",
    page: null,
    whatToDo: "Your phone no longer gets reminders. Open the app and sign in. If you're signed in already, Google is refusing or failing to deliver them: check FIREBASE_SERVICE_ACCOUNT in the server's .env. Until then they come only by email.",
  },
} as const satisfies Record<string, Cause>;
export type AlertCause = keyof typeof CAUSES;
const RETRIED_BY_TICK = new Set<AlertCause>(["final_reminder_undeliverable", "recorder_not_starting", "recorder_not_shutting_down", "phone_stopped", "phone_not_reached"]);
// Settings design, Rules: only alerts that need action now are emailed in quiet hours. These can wait for the morning:
// nothing is lost meanwhile (messages stay queued). They're emailed by sendWaitingAlerts once quiet hours end.
const CAN_WAIT = new Set<AlertCause>(["ai_overflow", "ai_outage", "drive_almost_full", "recording_failed"]);
export const waitsInQuietHours = (cause: string) => CAN_WAIT.has(cause as AlertCause);
const WAITING = sql`${activityEvent.payload} || '{"emailWaiting": true}'::jsonb`;

const whatToDo = (c: Cause, detail: Record<string, unknown>) => (typeof c.whatToDo === "string" ? c.whatToDo : c.whatToDo(detail));

/** What the phone shows for an alert (#193); null for one that is only emailed. */
export function alertForPhone(cause: string, detail: Record<string, unknown>, raisedAt: Date): PhoneAlert | null {
  const c = (CAUSES as Record<string, Cause>)[cause];
  if (!c?.page) return null;
  return { kind: "alert", cause, title: c.title[0]!.toUpperCase() + c.title.slice(1), text: short(whatToDo(c, detail), 600), page: c.page, raisedAt: raisedAt.toISOString() };
}

/** Returns true when the alert was raised (or its failed email is tried again), false when the same cause was already raised, or its email last tried, since `since` (12 hours ago). */
export async function raiseAlert(studentId: string, cause: AlertCause, detail: Record<string, unknown>, now: Date, since = new Date(+now - 12 * 3_600_000)) {
  const raised = await db.transaction(async (tx) => {
    // One alert decision at a time per Student and cause.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`alert:${studentId}:${cause}`}))`);
    // Counted from the last try to email it: createdAt stays when the alert was first raised, which can be long before Resend is back.
    const lastTry = sql`coalesce((${activityEvent.payload}->>'triedAt')::timestamptz, ${activityEvent.createdAt})`;
    const same = and(eq(activityEvent.studentId, studentId), eq(activityEvent.kind, "alert"), sql`${activityEvent.payload}->>'cause' = ${cause}`, gt(lastTry, since));
    const [failed] = await tx.update(activityEvent).set({ payload: sql`${activityEvent.payload} - 'emailFailed' || jsonb_build_object('triedAt', ${now.toISOString()}::text)` }).where(and(same, sql`${activityEvent.payload} ? 'emailFailed'`)).returning({ id: activityEvent.id });
    if (failed) return failed.id;
    const [recent] = await tx.select({ id: activityEvent.id }).from(activityEvent).where(same);
    if (recent) return null;
    const [row] = await tx.insert(activityEvent).values({ studentId, kind: "alert", payload: { cause, ...detail }, createdAt: now }).returning({ id: activityEvent.id });
    return row!.id;
  });
  if (!raised) return false;
  if (waitsInQuietHours(cause) && inQuietHours(instantToLocal(now).time, await getNotify(studentId))) {
    await db.update(activityEvent).set({ payload: WAITING }).where(eq(activityEvent.id, raised));
    return true;
  }
  const res = await emailAlert(studentId, cause, detail);
  // If the email didn't go out and a later tick will raise this cause again, mark it so that tick emails it. The event
  // itself stays: the phone gets each event once (#193).
  if (res && !res.ok && RETRIED_BY_TICK.has(cause)) await db.update(activityEvent).set({ payload: sql`${activityEvent.payload} || '{"emailFailed": true}'::jsonb` }).where(eq(activityEvent.id, raised));
  return true;
}

/** Emails one alert, unless the Student turned that kind off (it stays in the Activity Log, #82). */
async function emailAlert(studentId: string, cause: AlertCause, detail: Record<string, unknown>) {
  const [s] = await db.select({ email: user.email, notifyEmail: user.notifyEmail, alertsOff: user.alertsOff }).from(user).where(eq(user.id, studentId));
  if (!s || !alertEmailed(cause, s.alertsOff)) return null;
  const c: Cause = CAUSES[cause];
  return sendEmail(studentId, "alert", { to: recipient(s), ...alertEmail(c.title, whatToDo(c, detail), process.env.APP_ORIGIN ?? "") });
}

/**
 * Each tick: alerts held during quiet hours are emailed once they end (one email per held alert); and so is each class
 * that wasn't recorded (#129), whose Activity Log entry is its own and always waits for this. One that doesn't go out is
 * tried again each tick until the entry is a day old.
 */
export async function sendWaitingAlerts(now: Date) {
  const waiting = await db
    .select({ id: activityEvent.id, studentId: activityEvent.studentId, cause: sql<AlertCause>`coalesce(${activityEvent.payload}->>'cause', ${activityEvent.kind}::text)`, payload: activityEvent.payload, createdAt: activityEvent.createdAt })
    .from(activityEvent)
    .where(and(inArray(activityEvent.kind, ["alert", "recording_failed"]), sql`${activityEvent.payload}->>'emailWaiting' = 'true'`));
  for (const a of waiting) {
    if (inQuietHours(instantToLocal(now).time, await getNotify(a.studentId))) continue;
    // Taken first, by one tick only: a slow tick can still be running when the next one starts.
    const [taken] = await db.update(activityEvent).set({ payload: sql`${activityEvent.payload} - 'emailWaiting'` }).where(and(eq(activityEvent.id, a.id), sql`${activityEvent.payload} ? 'emailWaiting'`)).returning({ id: activityEvent.id });
    const res = taken && (await emailAlert(a.studentId, a.cause, a.payload));
    if (res && !res.ok && +now - +a.createdAt < 24 * 3_600_000) await db.update(activityEvent).set({ payload: WAITING }).where(eq(activityEvent.id, a.id));
  }
}
