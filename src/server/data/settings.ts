// The Student's settings (design file 48): the switches that pause Auto Changes (#15) and read Class Files (#134), and the notification settings
// (U44, #79), whose cross-field rules are checked on the merged result before anything is saved.
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { dashboardProblems, fullOrder } from "@/server/domain/dashboard-layout";
import { DEFAULT_DUE_TIME } from "@/server/domain/defaults";
import { inQuietHours, notifyProblems } from "@/server/domain/reminders";
import { AppError } from "@/server/http/errors";
import type { DashboardSettings, NotifySettings, Settings, SettingsUpdate } from "@/shared/schemas/settings";
import { getEmailSetting } from "./email-settings";
import { forgetLectureText } from "./lecture-files";

const NOTIFY = {
  digestOn: user.digestOn,
  digestTime: user.digestTime,
  digestDays: user.digestDays,
  reminderHours: user.reminderHours,
  secondReminderHours: user.secondReminderHours,
  quietStart: user.quietStart,
  quietEnd: user.quietEnd,
};

export async function getNotify(studentId: string): Promise<NotifySettings> {
  const [row] = await db.select(NOTIFY).from(user).where(eq(user.id, studentId));
  return row!;
}

export async function getSettings(studentId: string): Promise<Settings> {
  const [[row], email] = await Promise.all([
    db.select({ autoChangesPaused: user.autoChangesPaused, readClassFiles: user.readClassFiles, askLectureFiles: user.askLectureFiles, weeklyOn: user.weeklyOn, weeklyDay: user.weeklyDay, weeklyTime: user.weeklyTime, alertsOff: user.alertsOff, dueSoonDays: user.dueSoonDays, layout: user.dashboardLayout, dueTime: user.defaultDueTime, weekStart: user.weekStart, timeFormat: user.timeFormat, fps: user.recordFps, quality: user.recordQuality, recorderName: sql<string>`coalesce(${user.recorderName}, ${user.name})`, setupStep: user.setupStep, ...NOTIFY }).from(user).where(eq(user.id, studentId)),
    getEmailSetting(studentId),
  ]);
  const { autoChangesPaused, readClassFiles, askLectureFiles, weeklyOn, weeklyDay, weeklyTime, alertsOff, dueSoonDays, layout, dueTime, weekStart, timeFormat, fps, quality, recorderName, setupStep, ...notify } = row!;
  const order = fullOrder(layout?.order);
  const dashboard: DashboardSettings = { dueSoonDays, order, hidden: order.filter((s) => layout?.hidden.includes(s)) };
  return { autoChangesPaused, readClassFiles, askLectureFiles, notify, weeklyReview: { on: weeklyOn, day: weeklyDay, time: weeklyTime }, alertsOff: alertsOff as Settings["alertsOff"], email, dashboard, defaults: { dueTime, weekStart, timeFormat }, recording: { fps, quality, name: recorderName }, setupStep };
}

export async function updateSettings(studentId: string, input: SettingsUpdate): Promise<Settings> {
  const notify = input.notify ? { ...(await getNotify(studentId)), ...input.notify } : undefined;
  if (notify) {
    const fieldErrors = notifyProblems(notify);
    const first = Object.values(fieldErrors)[0];
    if (first) throw new AppError("VALIDATION", first, { fieldErrors });
  }
  let weekly: Partial<typeof user.$inferInsert> = {};
  if (input.weeklyReview || input.notify) {
    const now = await getSettings(studentId);
    const next = { ...now.weeklyReview, ...input.weeklyReview };
    if (next.on && inQuietHours(next.time, notify ?? now.notify)) {
      const first = "The weekly review can't be sent during quiet hours";
      throw new AppError("VALIDATION", first, { fieldErrors: { [input.weeklyReview ? "time" : "quietStart"]: first } });
    }
    if (input.weeklyReview) weekly = { weeklyOn: next.on, weeklyDay: next.day, weeklyTime: next.time };
  }
  let dashboard: Partial<typeof user.$inferInsert> = {};
  if (input.dashboard) {
    const current = (await getSettings(studentId)).dashboard;
    const next = { ...current, ...input.dashboard };
    const fieldErrors = dashboardProblems(next);
    const first = Object.values(fieldErrors)[0];
    if (first) throw new AppError("VALIDATION", first, { fieldErrors });
    dashboard = { dueSoonDays: next.dueSoonDays, dashboardLayout: { order: next.order, hidden: next.hidden } };
  }
  const set = { ...weekly, ...(input.autoChangesPaused !== undefined && { autoChangesPaused: input.autoChangesPaused }), ...(input.readClassFiles !== undefined && { readClassFiles: input.readClassFiles }), ...(input.askLectureFiles !== undefined && { askLectureFiles: input.askLectureFiles }), ...notify, ...(input.alertsOff && { alertsOff: [...new Set(input.alertsOff)] }), ...dashboard, ...(input.defaults && { ...(input.defaults.dueTime && { defaultDueTime: input.defaults.dueTime }), ...(input.defaults.weekStart && { weekStart: input.defaults.weekStart }), ...(input.defaults.timeFormat && { timeFormat: input.defaults.timeFormat }) }), ...(input.recording?.fps && { recordFps: input.recording.fps }), ...(input.recording?.quality && { recordQuality: input.recording.quality }), ...(input.recording?.name && { recorderName: input.recording.name }) };
  if (Object.keys(set).length)
    await db.transaction(async (tx) => {
      await tx.update(user).set(set).where(eq(user.id, studentId)); // also holds back the worker, which checks the switch before it writes
      if (input.askLectureFiles === false) await forgetLectureText(tx, studentId);
    });
  const step = input.setupStep;
  // Next (2-5) only moves forward, and never turns finished setup back on; null and 1 always save.
  if (step === null || step === 1) await db.update(user).set({ setupStep: step }).where(eq(user.id, studentId));
  else if (step !== undefined) await db.update(user).set({ setupStep: sql`greatest(${user.setupStep}, ${step})` }).where(and(eq(user.id, studentId), isNotNull(user.setupStep)));
  return getSettings(studentId);
}

/** The setup wizard's saved step (#63): 1-5, or null once finished or skipped. */
export async function getSetupStep(studentId: string) {
  const [row] = await db.select({ setupStep: user.setupStep }).from(user).where(eq(user.id, studentId));
  return row?.setupStep ?? null;
}

/** The display and default preferences (#83). Cached per request, so a page and its layout read them once. */
export const getPrefs = cache(async (studentId: string) => {
  const [row] = await db.select({ dueTime: user.defaultDueTime, weekStart: user.weekStart, timeFormat: user.timeFormat }).from(user).where(eq(user.id, studentId));
  return row ?? { dueTime: DEFAULT_DUE_TIME, weekStart: "monday" as const, timeFormat: "24h" as const };
});
