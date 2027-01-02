// The weekly review's job (#269, #270): once a week, at the Student's day and time, or up to 12 hours later when the worker
// was down. The email_log row makes it one email; the stored review makes a retry say the same.
import { and, eq, inArray } from "drizzle-orm";
import { formatDate } from "@/lib/format";
import { weeklySentences } from "@/server/ai/weekly-sentences";
import { type AskAi, nimChat } from "@/server/assistant/nim-chat";
import { getNimConfig } from "@/server/data/nim";
import { getSettings } from "@/server/data/settings";
import { loadWeek, storedReview, storeReview } from "@/server/data/weekly-review";
import { db } from "@/server/db/client";
import { emailLog, user } from "@/server/db/schema";
import { recipient } from "@/server/domain/email-settings";
import { reviewDue, reviewSections } from "@/server/domain/weekly-review";
import { weeklyReviewEmail } from "@/server/email/templates/weekly-review";
import { claimAndSend, recordSkipped } from "./claim";

const AI_MINUTES = 10; // how long a busy AI is asked again, a minute apart, before it goes out without the sentences
const busy = new Set<string>(); // ticks overlap while the AI is thinking

export async function runWeeklyReview(now: Date, ai?: AskAi) {
  for (const s of await db.select({ id: user.id, email: user.email, notifyEmail: user.notifyEmail }).from(user)) {
    const settings = await getSettings(s.id);
    const due = reviewDue(now, settings.weeklyReview, settings.notify);
    if (!due || busy.has(s.id)) continue;
    const { day } = due;
    const [done] = await db.select({ id: emailLog.id }).from(emailLog).where(and(eq(emailLog.studentId, s.id), eq(emailLog.kind, "weekly_review"), eq(emailLog.digestDate, day), inArray(emailLog.status, ["sent", "skipped"]))).limit(1);
    if (done) continue;
    busy.add(s.id);
    try {
      let review = await storedReview(s.id, day);
      if (!review) {
        const found = await loadWeek(s.id, now);
        const sections = found && reviewSections(found.week, settings.defaults.timeFormat);
        if (!sections) {
          await recordSkipped(s.id, "weekly_review", day);
          continue;
        }
        const sentences = await weeklySentences(found.week, ai ?? nimChat(await getNimConfig(s.id)));
        if (sentences === "busy" && due.since < AI_MINUTES * 60_000) continue; // the next tick asks again
        review = await storeReview(s.id, found.semesterId, day, { sentences: sentences === "busy" ? null : sentences, sections });
        if (!review) {
          await recordSkipped(s.id, "weekly_review", day);
          continue;
        }
      }
      await claimAndSend({ studentId: s.id, kind: "weekly_review", digestDate: day }, { to: recipient(s), ...weeklyReviewEmail(review, formatDate(day), process.env.APP_ORIGIN ?? "") });
    } finally {
      busy.delete(s.id);
    }
  }
}
