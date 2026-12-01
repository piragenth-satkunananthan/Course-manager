// Off-day words (M2, #44, #45), shared by Settings, the day list, the dashboard, the week grid and the month view.
import type { OffDayLabel } from "@/shared/schemas/semester";

export const OFF_DAY_KIND = { holiday: "Holiday", break_week: "Break Week" } as const; // in the order the Kind select lists them

/** "Medin Poya (Holiday). No classes.", or "Holiday. No classes." / "Break Week. No classes." with no name. */
export const offDayText = (o: OffDayLabel) => `${o.name ? `${o.name} (${OFF_DAY_KIND[o.kind]})` : OFF_DAY_KIND[o.kind]}. No classes.`;
