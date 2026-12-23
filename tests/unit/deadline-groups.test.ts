// Seam: the Deadlines list's groups and badges (#21). The cases are in a file of their own because the Android app has the
// same rules in Kotlin and reads it too (#195). This week runs from today until Sunday (product owner, 2026-11-22), or until
// the Student's own last day of the week (#83).
import { expect, it } from "vitest";
import { deadlineBadge, isOverdueDeadline } from "@/lib/deadline-date";
import { groupDeadlines } from "@/lib/deadline-groups";
import { addDays, todayIn } from "@/server/domain/time";
import type { Deadline } from "@/shared/schemas/dashboard";
import type { WeekStart } from "@/shared/schemas/settings";
import cases from "../deadline-cases.json";

it.each(cases)("$name", ({ now: at, weekStart, deadlines, groups, badges }) => {
  const now = new Date(at);
  const today = todayIn(now);
  const items = deadlines.map(({ type, id, date, dueAt, ...rest }) => ({ type, item: { id, dueAt, ...(type === "exam" ? { date } : { dueDate: date }), ...rest } }) as unknown as Deadline);

  const grouped = Object.entries(groupDeadlines(items, now, today, weekStart as WeekStart));
  expect(Object.fromEntries(grouped.map(([name, ds]) => [name, ds.map((d) => d.item.id)]))).toEqual(groups);

  const shown = items.map((d) => [d.item.id, deadlineBadge(d, isOverdueDeadline(d, now), today, addDays(today, 1))]);
  expect(Object.fromEntries(shown.filter(([, badge]) => badge))).toEqual(badges);
});
