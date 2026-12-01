// The Calendar Feed (M2, #60): the status Settings reads, and the one reply that carries the link.
import * as z from "zod";

export const CalendarFeed = z.object({ active: z.boolean(), createdAt: z.string().nullable(), lastUsedAt: z.string().nullable() });
export type CalendarFeed = z.infer<typeof CalendarFeed>;
export const CalendarFeedLink = z.object({ url: z.string(), createdAt: z.string() });
export type CalendarFeedLink = z.infer<typeof CalendarFeedLink>;
