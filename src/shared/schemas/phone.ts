// Phone reminders (#192): what the Android app sends, and what the encrypted message to the phone holds.
import * as z from "zod";

export const PhonePut = z.strictObject({
  address: z.string("Send the phone's address").min(1, "Send the phone's address").max(500, "Use at most 500 characters").regex(/^\S+$/, "The address has no spaces"),
  key: z.string("Send 32 bytes as base64").regex(/^[A-Za-z0-9+/]{43}=$/, "Send 32 bytes as base64"),
});
export type PhonePut = z.output<typeof PhonePut>;

/** The reply when Firebase had dropped this address: the app registers again, or it could keep the dead one for days. */
export const PhoneRegisterAgain = z.object({ registerAgain: z.literal(true) });
export type PhoneRegisterAgain = z.infer<typeof PhoneRegisterAgain>;

export const PhoneMessage = z.object({
  kind: z.enum(["final", "second"]),
  type: z.enum(["assignment", "exam"]),
  id: z.uuid(),
  title: z.string(),
  courseCode: z.string(),
  dueAt: z.string(),
  date: z.string(),
  time: z.string().nullable(), // null: an Assignment whose time isn't announced
  place: z.string().nullable(),
  timeFormat: z.enum(["24h", "12h"]),
  sentAt: z.string(), // when it was first sent, kept on a retry: an older message that arrives late never replaces a newer one
});
export type PhoneMessage = z.infer<typeof PhoneMessage>;

/** An alert (#193). `cause` and `raisedAt` say which one it is; the app opens `page` without knowing the causes. */
export const PhoneAlert = z.object({
  kind: z.literal("alert"),
  cause: z.string().regex(/^[a-z_]{1,60}$/),
  title: z.string().max(200),
  text: z.string().max(600),
  page: z.string().startsWith("/"),
  raisedAt: z.string(),
});
export type PhoneAlert = z.infer<typeof PhoneAlert>;
