import * as z from "zod";

// The choices the Notifications section offers (U44, #79).
export const REMINDER_HOURS = [1, 2, 4, 8, 24] as const;
export const SECOND_REMINDER_HOURS = [24, 48, 168] as const;
const hhmm = z.string({ error: "Choose a time" }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time");
const oneOf = <T extends readonly number[]>(xs: T, error: string) => z.number().refine((n) => xs.includes(n), error);

export const NotifySettings = z.object({
  digestOn: z.boolean({ error: "Choose on or off" }),
  digestTime: hhmm.refine((t) => t >= "05:00" && t <= "11:00" && (t.endsWith(":00") || t.endsWith(":30")), "Choose a time from 05:00 to 11:00"),
  digestDays: z.int({ error: "Choose 1 to 7 days" }).min(1, "Choose 1 to 7 days").max(7, "Choose 1 to 7 days"),
  reminderHours: oneOf(REMINDER_HOURS, "Choose one of the listed times"),
  secondReminderHours: oneOf(SECOND_REMINDER_HOURS, "Choose one of the listed times").nullable(),
  quietStart: hhmm.nullable(),
  quietEnd: hhmm.nullable(),
});
export type NotifySettings = z.infer<typeof NotifySettings>;

// Email and alerts (U46, #82)
export const ALERT_GROUP_IDS = ["whatsapp", "ai", "overflow", "recording"] as const;
export const EmailSetting = z.object({ address: z.string(), pending: z.string().nullable(), loginEmail: z.string() });
export type EmailSetting = z.infer<typeof EmailSetting>;
export const EmailUpdate = z.strictObject({ email: z.string({ error: "Enter an email address" }).trim().toLowerCase().pipe(z.email("Enter an email address like name@example.com")) });

// Defaults (U47, #83)
export const DefaultsSettings = z.object({
  dueTime: hhmm,
  weekStart: z.enum(["monday", "sunday"], { error: "Choose Monday or Sunday" }),
  timeFormat: z.enum(["24h", "12h"], { error: "Choose 24-hour or 12-hour" }),
});
export type DefaultsSettings = z.infer<typeof DefaultsSettings>;
export type WeekStart = DefaultsSettings["weekStart"];
export type TimeFormat = DefaultsSettings["timeFormat"];

// Dashboard (U47, #84)
export const DASHBOARD_SECTION_IDS = ["overdue", "today", "dueSoon", "tbaExams", "checkThese", "recent"] as const;
const SectionId = z.enum(DASHBOARD_SECTION_IDS, { error: "Choose from the listed sections" });
export const DashboardSettings = z.object({
  dueSoonDays: z.int({ error: "Choose 3 to 30 days" }).min(3, "Choose 3 to 30 days").max(30, "Choose 3 to 30 days"),
  order: z.array(SectionId).max(DASHBOARD_SECTION_IDS.length),
  hidden: z.array(SectionId).max(DASHBOARD_SECTION_IDS.length),
});
export type DashboardSettings = z.infer<typeof DashboardSettings>;

// The name the recorder joins Zoom with (spec #124, D7). "(recorder)" is added to it, so the class can always see what it is.
export const recorderJoinsAs = (name: string) => `${name} (recorder)`;
/** What the recorder looks for on Zoom's screens (recorder/lib.sh, classify; agent.sh, press_audio). Its own name is on them too. */
export const ZOOM_SAYS = [
  "(meeting has been ended|meeting has ended|ended by (the )?host)",
  "(removed you|been removed|removed from (the|this) meeting)",
  "(waiting room|let you in|let them know you)",
  "(waiting for the host|host to start|not started|hasn.t started)",
  "join with computer",
  "(turn off my video|video preview)",
  "(join a meeting|sign in)",
  "join with",
];
const zoomSays = new RegExp(ZOOM_SAYS.join("|"), "i");
export const RecorderName = z
  .string({ error: "Enter a name" })
  .transform((s) => s.replace(/\s+/g, " ").replace(/( ?\( ?recorder ?\))+ ?$/i, "").trim())
  .pipe(
    z
      .string()
      .regex(/[\p{L}\p{N}]/u, "Enter a name")
      .max(40, "Use 40 characters or fewer")
      .refine((s) => !/(?![\u200c\u200d])\p{C}/u.test(s), "Remove the invisible characters") // the two joiners belong to Sinhala, Tamil and Arabic
      .refine((s) => !zoomSays.test(s), "Choose another name. Zoom shows these words on its own screens, and the recorder would mix them up"),
  );

// How online classes are recorded. The recorder knows the same values (recorder/lib.sh, picture_args).
export const RECORDING_FPS = [15, 25] as const;
export const RECORDING_QUALITIES = ["small", "standard", "high"] as const;
export const RecordingSettings = z.object({
  fps: oneOf(RECORDING_FPS, "Choose one of the listed choices"),
  quality: z.enum(RECORDING_QUALITIES, { error: "Choose one of the listed choices" }),
  name: z.string(), // without "(recorder)"; the account's name until one is chosen
});
export type RecordingSettings = z.infer<typeof RecordingSettings>;

export const Settings = z.object({ autoChangesPaused: z.boolean(), readClassFiles: z.boolean(), notify: NotifySettings, alertsOff: z.array(z.enum(ALERT_GROUP_IDS)), email: EmailSetting, dashboard: DashboardSettings, defaults: DefaultsSettings, recording: RecordingSettings, setupStep: z.number().int().min(1).max(5).nullable() });
export type Settings = z.infer<typeof Settings>;
export const SettingsUpdate = z
  .strictObject({
    autoChangesPaused: z.boolean({ error: "Choose on or off" }),
    readClassFiles: z.boolean({ error: "Choose on or off" }), // M4 (#134)
    notify: NotifySettings.strict().partial(),
    alertsOff: z.array(z.enum(ALERT_GROUP_IDS, { error: "Choose from the listed alerts" })),
    dashboard: DashboardSettings.strict().partial(),
    defaults: DefaultsSettings.strict().partial(),
    recording: RecordingSettings.extend({ name: RecorderName }).strict().partial(),
    // The setup wizard (#63): 2-5 is Next, null is Finish or Skip setup, 1 is "Set up a new Semester".
    setupStep: z.number().int().min(1).max(5).nullable(),
  })
  .partial();
export type SettingsUpdate = z.infer<typeof SettingsUpdate>;
