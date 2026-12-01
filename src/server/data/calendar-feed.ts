// The Calendar Feed (#60; design M2 Setup and extras). The token is 256 random bits shown once; only its hash is stored.
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { calendarFeedToken } from "@/server/db/schema";
import { loadOpenDeadlines } from "@/server/data/assessments";
import { getOccurrences } from "@/server/data/timetable";
import { buildCalendar, feedEvents } from "@/server/domain/ics";
import { addDays, todayIn } from "@/server/domain/time";
import type { CalendarFeed, CalendarFeedLink } from "@/shared/schemas/calendar-feed";
import type { Assignment } from "@/shared/schemas/assignment";
import type { Exam } from "@/shared/schemas/exam";

export const hashFeedToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function getCalendarFeed(studentId: string): Promise<CalendarFeed> {
  const [row] = await db.select().from(calendarFeedToken).where(eq(calendarFeedToken.studentId, studentId));
  return { active: !!row, createdAt: row?.createdAt.toISOString() ?? null, lastUsedAt: row?.lastUsedAt?.toISOString() ?? null };
}

/** Creates the link, or resets it: the old token stops at once because its hash is replaced. */
export async function createCalendarFeed(studentId: string, origin: string): Promise<CalendarFeedLink> {
  const token = randomBytes(32).toString("base64url");
  const values = { studentId, tokenHash: hashFeedToken(token), createdAt: new Date(), lastUsedAt: null };
  const [row] = await db.insert(calendarFeedToken).values(values).onConflictDoUpdate({ target: calendarFeedToken.studentId, set: values }).returning();
  return { url: `${origin}/api/feed/${token}.ics`, createdAt: row!.createdAt.toISOString() };
}

export async function deleteCalendarFeed(studentId: string) {
  await db.delete(calendarFeedToken).where(eq(calendarFeedToken.studentId, studentId));
  return null;
}

/**
 * The one data function that doesn't take studentId first (design §6 exception): a calendar app has no session, so the
 * token is the key. Everything loaded after this is scoped by the studentId it returns.
 */
export async function findStudentByFeedToken(tokenHash: string) {
  const [row] = await db.update(calendarFeedToken).set({ lastUsedAt: new Date() }).where(eq(calendarFeedToken.tokenHash, tokenHash)).returning({ studentId: calendarFeedToken.studentId });
  return row?.studentId ?? null;
}

/** 8 weeks back to 26 weeks ahead of classes, plus open Deadlines (Exams from 8 weeks back, no TBA). */
export async function buildFeed(studentId: string, origin: string, now = new Date()) {
  const today = todayIn(now);
  const occurrences = await getOccurrences(studentId, addDays(today, -56), addDays(today, 182));
  const deadlines = await loadOpenDeadlines(studentId, { examsFrom: addDays(today, -56), includeTba: false });
  const assignments = deadlines.flatMap((d) => (d.deadline.type === "assignment" ? [d.deadline.item as Assignment] : []));
  const exams = deadlines.flatMap((d) => (d.deadline.type === "exam" ? [d.deadline.item as Exam] : []));
  return buildCalendar(feedEvents(origin, occurrences, assignments, exams), now);
}
