// Off-day words (M2, #44, #45), in one place so every screen names Break Weeks and Holidays the same way.
import type { OffDayLabel } from "@/shared/schemas/semester";

export const OFF_DAY_KIND = { holiday: "Holiday", break_week: "Break Week" } as const; // in the order the Kind select lists them
/** The one word a month cell has room for. */
export const OFF_DAY_SHORT = { holiday: "Holiday", break_week: "Break" } as const;

/** With classes on it, extra or moved ones, "No other classes." (#245). "Medin Poya (Holiday). No classes.", or "Holiday. No classes." / "Break Week. No classes." with no name. */
export const offDayText = (o: OffDayLabel, hasClasses = false) => `${o.name ? `${o.name} (${OFF_DAY_KIND[o.kind]})` : OFF_DAY_KIND[o.kind]}. ${hasClasses ? "No other classes." : "No classes."}`;
