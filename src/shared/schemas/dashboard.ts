import * as z from "zod";
import { AttendanceSummary } from "./attendance";
import { OffDayLabel } from "./semester";
import { DASHBOARD_SECTION_IDS } from "./settings";
import { Assignment } from "./assignment";
import { Exam } from "./exam";
import { AutoChangeItem } from "./activity";
import { Occurrence } from "./timetable";

export const Banner = z.object({ kind: z.enum(["whatsapp_disconnected", "worker_unhealthy", "auto_changes_paused", "ai_unavailable"]), since: z.string().nullable() });
export type Banner = z.infer<typeof Banner>;

export const Deadline = z.discriminatedUnion("type", [
  z.object({ type: z.literal("assignment"), item: Assignment }),
  z.object({ type: z.literal("exam"), item: Exam }),
]);
export type Deadline = z.infer<typeof Deadline>;

export const Dashboard = z.object({
  overdue: z.array(Deadline),
  todaySessions: z.array(Occurrence),
  todayOffDay: OffDayLabel.nullable(), // #45: today's Holiday or Break Week, named in the Today block
  tomorrowSessions: z.array(Occurrence), // #247
  tomorrowOffDay: OffDayLabel.nullable(),
  attendance: z.object({ unmarked: z.number().int(), red: z.array(AttendanceSummary) }), // #53
  upcoming: z.array(Deadline),
  tbaExams: z.array(Exam),
  highlightedChanges: z.array(AutoChangeItem),
  recentAutoChanges: z.array(AutoChangeItem),
  banners: z.array(Banner),
  dueSoonDays: z.number(), // #84: how many days Due soon covers
  sections: z.array(z.enum(DASHBOARD_SECTION_IDS)), // #84: shown, in order
});
export type Dashboard = z.infer<typeof Dashboard>;
