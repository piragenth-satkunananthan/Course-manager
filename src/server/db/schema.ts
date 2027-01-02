// Every table lives here (design file 17). #5 adds Better Auth's tables; later tickets add the domain tables.
import type { Step } from "@/server/assistant/plan";
import { sql } from "drizzle-orm";
import { COURSE_COLOURS } from "@/shared/schemas/course";
import { OFF_DAY_KINDS } from "@/shared/schemas/semester";
import { bigint, boolean, check, customType, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, time, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).defaultNow().$onUpdate(() => new Date()).notNull();

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// Better Auth core tables (shape from better-auth 1.7.27), plus the Student's settings.
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  autoChangesPaused: boolean("auto_changes_paused").default(false).notNull(),
  readClassFiles: boolean("read_class_files").default(false).notNull(), // M4 (#134): off until the class has been told
  askLectureFiles: boolean("ask_lecture_files").default(false).notNull(), // #259: the chat may answer from Attachments
  // Notification settings (U44, #79): defaults are the original fixed behaviour.
  digestOn: boolean("digest_on").default(true).notNull(),
  digestTime: text("digest_time").default("07:00").notNull(),
  digestDays: integer("digest_days").default(2).notNull(),
  reminderHours: integer("reminder_hours").default(4).notNull(),
  secondReminderHours: integer("second_reminder_hours"),
  quietStart: text("quiet_start"),
  quietEnd: text("quiet_end"),
  // The weekly review (#269): off at first; the day is ISO 1–7, Sunday 18:00 until changed.
  weeklyOn: boolean("weekly_on").default(false).notNull(),
  weeklyDay: smallint("weekly_day").default(7).notNull(),
  weeklyTime: text("weekly_time").default("18:00").notNull(),
  // The Student's own NVIDIA NIM key and model (U45, #81): the key encrypted with the data key, never returned.
  nimApiKeyEnc: bytea("nim_api_key_enc"),
  nimModel: text("nim_model"),
  nimModelPrevious: text("nim_model_previous"), // for "Switch back"
  // Email and alerts (U46, #82): a confirmed address for emails, a pending one with its link, and alert kinds off.
  notifyEmail: text("notify_email"),
  notifyEmailPending: text("notify_email_pending"),
  notifyEmailTokenHash: text("notify_email_token_hash"),
  notifyEmailExpiresAt: timestamp("notify_email_expires_at", { withTimezone: true }),
  alertsOff: text("alerts_off").array().default(sql`'{}'::text[]`).notNull(),
  // Dashboard (U47, #84): Due soon's range, and the sections' order and hidden ones ({ order, hidden }).
  dueSoonDays: integer("due_soon_days").default(14).notNull(),
  // Defaults (U47, #83): due time for a new Assignment with none ("23:59" = none stored), week start, time format.
  defaultDueTime: text("default_due_time").default("23:59").notNull(),
  weekStart: text("week_start").$type<"monday" | "sunday">().default("monday").notNull(),
  timeFormat: text("time_format").$type<"24h" | "12h">().default("24h").notNull(),
  dashboardLayout: jsonb("dashboard_layout").$type<{ order: string[]; hidden: string[] }>(),
  // How online classes are recorded: frames a second, and how much the picture is compressed.
  recordFps: integer("record_fps").default(15).notNull(),
  recordQuality: text("record_quality").$type<"small" | "standard" | "high">().default("standard").notNull(),
  recorderName: text("recorder_name"), // the name it joins Zoom with; null: the account's name
  // The setup wizard (M2, #63): the step to open, 1-5; null once finished or skipped. Rows from before the migration
  // stay null (it is split by hand: add the column, then set the default), so only new accounts start at 1.
  setupStep: smallint("setup_step").default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("user_setup_step_chk", sql`${t.setupStep} between 1 and 5`),
  check("user_weekly_day_chk", sql`${t.weeklyDay} between 1 and 7`),
  check("user_recording_chk", sql`${t.recordFps} in (15, 25) and ${t.recordQuality} in ('small', 'standard', 'high')`),
]);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// Better Auth's limiter with storage: "database", so limits survive restarts (§5).
export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// Semesters and Courses (§3, #6).
const id = () => uuid("id").primaryKey().defaultRandom();
const studentId = () => text("student_id").notNull().references(() => user.id, { onDelete: "cascade" });

export const semester = pgTable(
  "semester",
  {
    id: id(),
    studentId: studentId(),
    name: text("name").notNull(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    isCurrent: boolean("is_current").default(false).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // The AI may extend end_date (#16), so the row is versioned like every AI-writable item.
    version: integer("version").default(1).notNull(),
    fieldSetAt: jsonb("field_set_at").$type<Record<string, string>>().default({}).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("semester_one_current").on(t.studentId).where(sql`${t.isCurrent}`),
    check("semester_dates_chk", sql`${t.endDate} >= ${t.startDate}`),
  ],
);

// Break Weeks and Holidays (M2, #44): no weekly class meets on them. A Break Week is stored by its Monday. The unique
// index leads with semester_id, so it also serves the per-Semester lookups.
export const offDayKind = pgEnum("off_day_kind", OFF_DAY_KINDS);

export const semesterOffDay = pgTable(
  "semester_off_day",
  {
    id: id(),
    studentId: studentId(),
    semesterId: uuid("semester_id").notNull().references(() => semester.id, { onDelete: "cascade" }),
    kind: offDayKind("kind").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    name: text("name"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("semester_off_day_unique").on(t.semesterId, t.kind, t.date),
    check("semester_off_day_monday_chk", sql`${t.kind} <> 'break_week' or extract(isodow from ${t.date}) = 1`),
  ],
);

export const courseColour = pgEnum("course_colour", COURSE_COLOURS);

export const course = pgTable(
  "course",
  {
    id: id(),
    studentId: studentId(),
    semesterId: uuid("semester_id").notNull().references(() => semester.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    lecturerName: text("lecturer_name"),
    colour: courseColour("colour").notNull(),
    // The theory Course this is the Practical Course of (U13). Same Semester and no chains: checked in the data layer.
    practicalOfCourseId: uuid("practical_of_course_id").references((): AnyPgColumn => course.id, { onDelete: "set null" }),
    // The Student's own Session Group in this Course (#47); one of its own groups, checked in the data layer.
    sessionGroupId: uuid("session_group_id").references((): AnyPgColumn => sessionGroup.id, { onDelete: "set null" }),
    // #51: the share of classes the Student must attend, in whole percent.
    attendanceMinPercent: integer("attendance_min_percent").default(80).notNull(),
    // Online classes (#126): recorded only when the Student turns this on (D6); the Drive folder is made on first use.
    recordOnline: boolean("record_online").default(false).notNull(),
    driveFolderId: text("drive_folder_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("course_code_unique").on(t.studentId, t.semesterId, sql`lower(${t.code})`),
    uniqueIndex("course_practical_unique").on(t.practicalOfCourseId), // one Practical Course per theory Course
    check("course_practical_not_self_chk", sql`${t.practicalOfCourseId} <> ${t.id}`),
    check("course_attendance_min_chk", sql`${t.attendanceMinPercent} between 1 and 100`),
  ],
);

// Session Groups (M2, #47): a Course's lab or tutorial groups. A name is unique within its Course, ignoring case.
export const sessionGroup = pgTable(
  "session_group",
  {
    id: id(),
    studentId: studentId(),
    courseId: uuid("course_id").notNull().references(() => course.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("session_group_name_unique").on(t.courseId, sql`lower(${t.name})`)],
);

// Notes (M2, #55): formatted text on a Course. body is Tiptap JSON the server has checked (note.ts); body_text is its
// plain text, worked out by the server on every save, for search. version stops two devices overwriting each other.
export const noteKind = pgEnum("note_kind", ["manual", "from_whatsapp"]); // M3 (#119): the worker's one Note per Course
export const note = pgTable(
  "note",
  {
    id: id(),
    studentId: studentId(),
    courseId: uuid("course_id").notNull().references(() => course.id, { onDelete: "cascade" }),
    kind: noteKind("kind").default("manual").notNull(),
    title: text("title").notNull(),
    body: jsonb("body").default({ type: "doc", content: [{ type: "paragraph" }] }).notNull(),
    bodyText: text("body_text").default("").notNull(),
    version: integer("version").default(1).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("note_course_updated_idx").on(t.studentId, t.courseId, t.updatedAt.desc()),
    uniqueIndex("note_from_whatsapp_unique").on(t.courseId).where(sql`${t.kind} = 'from_whatsapp'`),
  ],
);

// Attachments (M2, #57): files on a Note, kept in Blob storage under <student_id>/<id>. The row is written before an
// upload link exists, so every blob we could have stored has a row; "uploading" ones are never shown or counted.
export const attachmentStatus = pgEnum("attachment_status", ["uploading", "ready"]);
export const attachmentSource = pgEnum("attachment_source", ["upload", "whatsapp"]);
export const attachmentText = pgEnum("attachment_text", ["ready", "partly", "no"]); // partly: longer than the limit
export const attachment = pgTable(
  "attachment",
  {
    id: id(),
    studentId: studentId(),
    noteId: uuid("note_id").notNull().references(() => note.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    blobName: text("blob_name").notNull().unique(),
    status: attachmentStatus("status").default("uploading").notNull(),
    // M3 (#119): saved from a Course Group. The message says who posted it; the SHA-256 (hex) spots repeats.
    source: attachmentSource("source").default("upload").notNull(),
    contentSha256: text("content_sha256"),
    inboxMessageId: uuid("inbox_message_id").references((): AnyPgColumn => inboxMessage.id, { onDelete: "set null" }),
    // For questions about lecture files (#259). Null: not read yet. The text is in attachment_page.
    textStatus: attachmentText("text_status"),
    textAttempts: integer("text_attempts").default(0).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("attachment_whatsapp_unique").on(t.noteId, t.contentSha256).where(sql`${t.source} = 'whatsapp'`),
    index("attachment_note_idx").on(t.noteId), check("attachment_size_chk", sql`${t.sizeBytes} between 1 and 20971520`)],
);

// The text of an Attachment, page by page (#259): kept readable like a Note's text, because encrypted text can't be
// searched. `page` counts a PDF's pages, a presentation's slides, or a Word file's pieces.
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
export const attachmentPage = pgTable(
  "attachment_page",
  {
    attachmentId: uuid("attachment_id").notNull().references(() => attachment.id, { onDelete: "cascade" }),
    page: integer("page").notNull(),
    studentId: studentId(),
    text: text("text").notNull(),
    words: tsvector("words").generatedAlwaysAs(sql`to_tsvector('english'::regconfig, "text")`).notNull(),
  },
  (t) => [primaryKey({ columns: [t.attachmentId, t.page] }), index("attachment_page_student_idx").on(t.studentId)],
);

// The Calendar Feed (M2, #60): one private link per Student. Only the SHA-256 of the token is kept; turning the feed off
// deletes the row and resetting replaces it.
export const calendarFeedToken = pgTable("calendar_feed_token", {
  studentId: text("student_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

export const nicknameSource = pgEnum("nickname_source", ["manual", "unknown_course"]);

export const courseNickname = pgTable(
  "course_nickname",
  {
    id: id(),
    studentId: studentId(),
    courseId: uuid("course_id").notNull().references(() => course.id, { onDelete: "cascade" }),
    nickname: text("nickname").notNull(), // stored lowercase
    source: nicknameSource("source").default("manual").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("course_nickname_unique").on(t.studentId, t.courseId, t.nickname)],
);

// Assessments and their history (§3, #7).
export const assignmentStatus = pgEnum("assignment_status", ["todo", "in_progress", "submitted"]);
export const itemSource = pgEnum("item_source", ["manual", "ai"]);
const versioned = () => ({
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  version: integer("version").default(1).notNull(),
  fieldSetAt: jsonb("field_set_at").$type<Record<string, string>>().default({}).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
const courseId = () => uuid("course_id").notNull().references(() => course.id, { onDelete: "cascade" });

export const assignment = pgTable(
  "assignment",
  {
    id: id(),
    studentId: studentId(),
    courseId: courseId(),
    title: text("title").notNull(),
    description: text("description"),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    dueTime: time("due_time"), // null: time not announced, treated as 23:59
    status: assignmentStatus("status").default("todo").notNull(), // the Student owns status and submittedAt
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submitWhere: text("submit_where"),
    isGroupWork: boolean("is_group_work").default(false).notNull(),
    source: itemSource("source").default("manual").notNull(),
    ...versioned(),
  },
  (t) => [index("assignment_student_due_idx").on(t.studentId, t.dueDate)],
);

// Steps of an Assignment (#264). `date` moves with the due date while the step isn't done (write-entity.ts).
export const assignmentStep = pgTable(
  "assignment_step",
  {
    id: id(),
    studentId: studentId(),
    assignmentId: uuid("assignment_id").notNull().references(() => assignment.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    text: text("text").notNull(),
    date: date("date", { mode: "string" }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("assignment_step_assignment_idx").on(t.assignmentId, t.position), index("assignment_step_student_idx").on(t.studentId)],
);

export const exam = pgTable(
  "exam",
  {
    id: id(),
    studentId: studentId(),
    courseId: courseId(),
    title: text("title").notNull(),
    kindLabel: text("kind_label"),
    date: date("date", { mode: "string" }), // null: TBA
    startTime: time("start_time"),
    location: text("location"),
    topics: text("topics"),
    source: itemSource("source").default("manual").notNull(),
    ...versioned(),
  },
  (t) => [index("exam_student_date_idx").on(t.studentId, t.date)],
);

// online_link (#128): a Zoom link the AI put on a class (entity id: its online_class row) or every class (its class_session).
export const entityType = pgEnum("entity_type", ["assignment", "exam", "session_change", "semester", "class_session", "online_link"]);
export const versionOp = pgEnum("version_op", ["create", "update", "delete", "undo", "status"]);
export const actor = pgEnum("actor", ["ai", "student", "system"]);

/** One row for every write to an AI-writable item, by anyone. */
export const entityVersion = pgTable(
  "entity_version",
  {
    id: id(),
    studentId: studentId(),
    entityType: entityType("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    version: integer("version").notNull(),
    op: versionOp("op").notNull(),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    beforeFieldSetAt: jsonb("before_field_set_at").$type<Record<string, string> | null>(),
    actor: actor("actor").notNull(),
    autoChangeId: uuid("auto_change_id"), // FK added with auto_change (#12)
    createdAt: createdAt(),
  },
  (t) => [index("entity_version_entity_idx").on(t.entityType, t.entityId)],
);

// The timetable (§3, #8). Occurrences are calculated from these, never stored.
export const sessionKind = pgEnum("session_kind", ["lecture", "tutorial", "lab"]);

export const classSession = pgTable(
  "class_session",
  {
    id: id(),
    studentId: studentId(),
    courseId: courseId(),
    kind: sessionKind("kind").notNull(),
    weekday: integer("weekday").notNull(), // ISO: 1 = Monday … 7 = Sunday
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    location: text("location"),
    // #46: every week or every 2 weeks, from Teaching Week N (the defaults keep every existing class as it was).
    repeatEveryWeeks: integer("repeat_every_weeks").default(1).notNull(),
    startsWeek: integer("starts_week").default(1).notNull(),
    // #47: the Session Group the class is for; null is everyone. NO ACTION (checked at the end of the statement), so a
    // Course's or account's cascades can delete groups and classes in any order; "still has classes" is the data layer's.
    sessionGroupId: uuid("session_group_id").references(() => sessionGroup.id),
    // #136: the first and last date it meets; null is the Semester's. A new timetable ends the old class and adds a new
    // one, never moves one in place: Attendance hangs off (class, date). No check that until is after from: a class
    // replaced before it started ends before it starts, so it never meets.
    effectiveFrom: date("effective_from", { mode: "string" }),
    effectiveUntil: date("effective_until", { mode: "string" }),
    source: itemSource("source").default("manual").notNull(),
    // #127: its Zoom link for every occurrence, encrypted with the data key. Not a versioned field, so no history row holds it.
    onlineLinkEnc: bytea("online_link_enc"),
    onlineLinkMessageId: uuid("online_link_message_id").references((): AnyPgColumn => inboxMessage.id, { onDelete: "set null" }), // #128: the message it came from; null when set by hand
    onlineLinkSetAt: timestamp("online_link_set_at", { withTimezone: true }), // #128: when it was set or removed (a message: sent), for "most recently sent wins"
    ...versioned(),
  },
  (t) => [
    check("class_session_time_chk", sql`${t.endTime} > ${t.startTime} and ${t.weekday} between 1 and 7`),
    check("class_session_repeat_chk", sql`${t.repeatEveryWeeks} in (1, 2) and ${t.startsWeek} between 1 and 30`),
    index("class_session_course_idx").on(t.courseId),
  ],
);

export const sessionChangeKind = pgEnum("session_change_kind", ["cancel", "reschedule", "extra"]);
export const attendanceStatus = pgEnum("attendance_status", ["present", "absent", "excused"]);

export const sessionChange = pgTable(
  "session_change",
  {
    id: id(),
    studentId: studentId(),
    courseId: courseId(),
    classSessionId: uuid("class_session_id").references(() => classSession.id, { onDelete: "cascade" }), // null for extras
    kind: sessionChangeKind("kind").notNull(),
    sessionKind: sessionKind("session_kind"), // for extras: what kind of class
    originalDate: date("original_date", { mode: "string" }), // the occurrence changed; null for extras
    newDate: date("new_date", { mode: "string" }),
    newStartTime: time("new_start_time"),
    newEndTime: time("new_end_time"),
    newLocation: text("new_location"),
    source: itemSource("source").default("manual").notNull(),
    ...versioned(),
  },
  (t) => [
    // Each occurrence has at most one active change, updated (never duplicated) when corrected.
    uniqueIndex("session_change_one_active")
      .on(t.classSessionId, t.originalDate)
      .where(sql`${t.deletedAt} is null and ${t.kind} in ('cancel', 'reschedule')`),
    index("session_change_course_idx").on(t.courseId),
  ],
);

// Attendance marks (M2, #50): one per Occurrence, keyed like attendanceKey: a weekly class by (class_session_id, its
// original date), an extra session by session_change_id. The Student's own; the AI never writes them. No course_id:
// a mark reaches its Course through its class, and both keys cascade when a Course is deleted.
export const attendance = pgTable(
  "attendance",
  {
    id: id(),
    studentId: studentId(),
    classSessionId: uuid("class_session_id").references(() => classSession.id, { onDelete: "cascade" }),
    occurrenceDate: date("occurrence_date", { mode: "string" }),
    sessionChangeId: uuid("session_change_id").references(() => sessionChange.id, { onDelete: "cascade" }),
    status: attendanceStatus("status").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("attendance_key_chk", sql`(${t.classSessionId} is not null and ${t.occurrenceDate} is not null and ${t.sessionChangeId} is null) or (${t.classSessionId} is null and ${t.occurrenceDate} is null and ${t.sessionChangeId} is not null)`),
    uniqueIndex("attendance_occurrence_unique").on(t.classSessionId, t.occurrenceDate).where(sql`${t.classSessionId} is not null`),
    uniqueIndex("attendance_extra_unique").on(t.sessionChangeId).where(sql`${t.sessionChangeId} is not null`),
    index("attendance_student_idx").on(t.studentId),
  ],
);

// Google Drive (#126, spec #124 D5): one connection per Student, drive.file scope. The refresh token is encrypted with
// the data key. disconnected_at is set when Google refuses the token (revoked or expired); Disconnect deletes the row.
export const googleDriveLink = pgTable("google_drive_link", {
  studentId: text("student_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  refreshTokenEnc: bytea("refresh_token_enc").notNull(),
  email: text("email").notNull(),
  rootFolderId: text("root_folder_id"), // "Course-manager", made on first use
  connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
  disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
  checkedAt: timestamp("checked_at", { withTimezone: true }), // the scheduler's last check that Google still accepts it
  almostFullAt: timestamp("almost_full_at", { withTimezone: true }), // #129: when under 1 GB was found free; null once there is more
});

// Online classes (#127, spec #124): one Zoom class on one day, matched to its class by (Course, date, start time). A link
// for one class is a row from the start; a class's every-week link gets its row when the recorder takes that day's class.
// The link is encrypted with the data key and never logged.
export const onlineClassStatus = pgEnum("online_class_status", ["scheduled", "starting", "waiting_room", "recording", "uploading", "done", "failed", "skipped", "cancelled"]);
export const onlineClass = pgTable(
  "online_class",
  {
    id: id(),
    studentId: studentId(),
    courseId: uuid("course_id").notNull().references(() => course.id, { onDelete: "cascade" }),
    classSessionId: uuid("class_session_id").references(() => classSession.id, { onDelete: "set null" }),
    date: date("date", { mode: "string" }).notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time"), // null: not announced; the recorder then stops 3 h after the start (D8)
    linkEnc: bytea("link_enc").notNull(),
    sourceMessageId: uuid("source_message_id").references((): AnyPgColumn => inboxMessage.id, { onDelete: "set null" }), // #128
    linkSetAt: timestamp("link_set_at", { withTimezone: true }).defaultNow().notNull(), // #128: as class_session.online_link_set_at
    status: onlineClassStatus("status").default("scheduled").notNull(), // cancelled: no online class this time
    failureReason: text("failure_reason"),
    driveFileId: text("drive_file_id"),
    driveLink: text("drive_link"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    durationSeconds: integer("duration_seconds"),
    reportedAt: timestamp("reported_at", { withTimezone: true }), // #129: when the recorder took it or last reported on it
    restartAt: timestamp("restart_at", { withTimezone: true }), // #129: when the VM's one restart for it began
    restartedAt: timestamp("restarted_at", { withTimezone: true }), // #129: and when, deallocated, it was started again
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("online_class_occurrence_unique").on(t.courseId, t.date, t.startTime), index("online_class_date_idx").on(t.date)],
);

// #128: what an Auto Change of a Zoom link replaced, for its Undo. Links stay out of entity_version; this keeps the earlier
// one encrypted. Unchanged since while the class's link still comes from message_id.
export const onlineLinkChange = pgTable("online_link_change", {
  autoChangeId: uuid("auto_change_id").primaryKey().references((): AnyPgColumn => autoChange.id, { onDelete: "cascade" }),
  onlineClassId: uuid("online_class_id").references(() => onlineClass.id, { onDelete: "set null" }), // one class, or (both null: the class is gone)
  classSessionId: uuid("class_session_id").references(() => classSession.id, { onDelete: "set null" }), // every class
  messageId: uuid("message_id").notNull(),
  beforeEnc: bytea("before_enc"), // null: no link before (one class: no row)
  beforeStatus: onlineClassStatus("before_status"),
  beforeMessageId: uuid("before_message_id"),
  beforeSetAt: timestamp("before_set_at", { withTimezone: true }),
});

// #129: the classes the worker has seen asked to be recorded, until the recorder takes them: one whose time to be taken
// passed is told, and one whose recording or link came too late isn't. No link here.
export const recordingDue = pgTable(
  "recording_due",
  {
    courseId: uuid("course_id").notNull().references(() => course.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    startTime: time("start_time").notNull(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.date, t.startTime] })],
);

// #129: what the recorder VM is being asked to do ("start" or "deallocate") and hasn't done yet, and since when. No row: the
// VM is as it should be.
export const recorderVmTrying = pgTable("recorder_vm_trying", {
  action: text("action").primaryKey(),
  since: timestamp("since", { withTimezone: true }).notNull(),
});

// The recorder VM's token (#127, D4): only its SHA-256 (hex). Not a Student's: one recorder serves the app.
export const recorderToken = pgTable("recorder_token", {
  tokenHash: text("token_hash").primaryKey(),
  createdAt: createdAt(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

// Email and health (§3, #9).
export const emailKind = pgEnum("email_kind", ["digest", "final_reminder", "alert", "password_reset", "account_deleted", "second_reminder", "email_confirm", "weekly_review"]);
export const emailStatus = pgEnum("email_status", ["sending", "sent", "failed", "skipped"]);

/** Written before every provider call; its id is the Idempotency-Key, so a resend never duplicates. */
export const emailLog = pgTable(
  "email_log",
  {
    id: id(),
    studentId: studentId(),
    kind: emailKind("kind").notNull(),
    digestDate: date("digest_date", { mode: "string" }), // the day a digest or a weekly review is for
    entityType: entityType("entity_type"),
    entityId: uuid("entity_id"),
    dueAt: timestamp("due_at", { withTimezone: true }), // the due instant a Final Reminder is for
    subject: text("subject").notNull(),
    status: emailStatus("status").notNull(),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    attempts: integer("attempts").default(0).notNull(),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("email_log_one_digest_per_day").on(t.studentId, t.digestDate).where(sql`${t.kind} = 'digest'`),
    // One weekly review too. No kind in the condition, as below: its value is new in the same migration.
    uniqueIndex("email_log_one_per_kind_and_day").on(t.kind, t.studentId, t.digestDate).where(sql`${t.digestDate} is not null`),
    uniqueIndex("email_log_one_final_reminder").on(t.entityType, t.entityId, t.dueAt).where(sql`${t.kind} = 'final_reminder'`),
    // One reminder of each kind per Deadline and due instant. No kind in the condition: Drizzle applies migrations in one
    // transaction, where the new second_reminder value can't be used yet.
    uniqueIndex("email_log_one_reminder_per_kind").on(t.kind, t.entityType, t.entityId, t.dueAt).where(sql`${t.dueAt} is not null`),
  ],
);

/** The weekly review as it was sent (#269), for the Dashboard. Encrypted; erased with its Semester's chat and messages, on archiving. */
export const weeklyReview = pgTable(
  "weekly_review",
  {
    id: id(),
    studentId: studentId(),
    semesterId: uuid("semester_id").notNull().references(() => semester.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(), // the day it was for
    bodyEnc: bytea("body_enc").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("weekly_review_one_per_day").on(t.studentId, t.day)],
);

export const healthComponent = pgEnum("health_component", ["wa_socket", "ai", "scheduler", "email", "backup"]);

/** Read by the banners and heartbeats (#10). One row per component. */
export const healthSignal = pgTable("health_signal", {
  component: healthComponent("component").primaryKey(),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
  detail: text("detail"),
});

// Activity Log entries that aren't Auto Changes (§3). Alerts are de-duplicated by kind + payload.cause within 12 h.
export const activityKind = pgEnum("activity_kind", ["ai_output_rejected", "ai_overflow", "alert", "stuck_messages", "file_too_large", "change_kept", "file_saved", "file_failed", "storage_full", "file_read", "file_unread", "message_reread", "recording_done", "recording_failed"]);
export const activityEvent = pgTable(
  "activity_event",
  {
    id: id(),
    studentId: studentId(),
    kind: activityKind("kind").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("activity_event_student_idx").on(t.studentId, t.createdAt)],
);

/** The Android app's phone (#192), for phone reminders. Set null, never cascade: a password change ends the session, not the phone. */
export const phone = pgTable("phone", {
  id: id(),
  studentId: studentId(),
  sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }).unique(),
  address: text("address").notNull().unique(), // Firebase's installation id
  keyEnc: bytea("key_enc").notNull(), // the phone's own message key (base64), encrypted with the data key
  addressGoneAt: timestamp("address_gone_at", { withTimezone: true }), // Firebase dropped the address; cleared when the app gives it again
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const phoneMessageKind = pgEnum("phone_message_kind", ["final_reminder", "second_reminder", "alert"]);

/** Written before every send to a phone, like email_log. Ids only: no title or Course is kept here. */
export const phoneMessage = pgTable(
  "phone_message",
  {
    id: id(),
    studentId: studentId(),
    phoneId: uuid("phone_id").notNull().references(() => phone.id, { onDelete: "cascade" }),
    kind: phoneMessageKind("kind").notNull(),
    entityType: entityType("entity_type"),
    entityId: uuid("entity_id"),
    dueAt: timestamp("due_at", { withTimezone: true }), // the due instant a reminder is for
    activityEventId: uuid("activity_event_id").references(() => activityEvent.id, { onDelete: "set null" }), // for alerts (#193)
    status: emailStatus("status").notNull(),
    error: text("error"), // our reason and Google's code, never its words
    attempts: integer("attempts").default(0).notNull(),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("phone_message_one_reminder").on(t.phoneId, t.kind, t.entityType, t.entityId, t.dueAt).where(sql`${t.dueAt} is not null`),
    uniqueIndex("phone_message_one_alert").on(t.phoneId, t.activityEventId).where(sql`${t.activityEventId} is not null`),
  ],
);

/** How to take back one change made by chat (#145): a version of an item, or the opposite step where items have no history. */
export type AssistantUndo =
  | { kind: "version"; entityType: "assignment" | "exam" | "session_change" | "class_session"; entityId: string; version: number }
  | { kind: "step"; step: Step }
  | { kind: "never" }
  | { kind: "reread"; messageId: string };

/** The Assistant's chat (M5, #144), encrypted. Erased by Clear chat, archiving its Semester and deleting the account. */
export const assistantRole = pgEnum("assistant_role", ["student", "assistant"]);
export const assistantMessage = pgTable(
  "assistant_message",
  {
    id: id(),
    studentId: studentId(),
    semesterId: uuid("semester_id").references(() => semester.id, { onDelete: "cascade" }), // the current one when it was sent; null: none was
    role: assistantRole("role").notNull(),
    textEnc: bytea("text_enc").notNull(),
    linksEnc: bytea("links_enc"), // an answer's links: their labels name the Student's items
    choicesEnc: bytea("choices_enc"), // the buttons of a question back to the Student (#145)
    heardGroup: boolean("heard_group").default(false).notNull(), // group messages or files were read for it, so later changes wait for Apply (#147, A7)
    createdAt: createdAt(),
  },
  (t) => [index("assistant_message_student_idx").on(t.studentId, t.createdAt)],
);

/**
 * Changes the Assistant wants to make that need the Student's Apply (#145). Open for 15 minutes; `expired` also means an
 * item changed meanwhile. message_id has no foreign key: the answer is stored after its changes, and all are erased together.
 */
export const assistantProposalStatus = pgEnum("assistant_proposal_status", ["open", "applied", "cancelled", "expired"]);
export const assistantProposal = pgTable(
  "assistant_proposal",
  {
    id: id(),
    studentId: studentId(),
    semesterId: uuid("semester_id").references(() => semester.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").notNull(),
    changesEnc: bytea("changes_enc").notNull(), // the exact steps, and what each says
    status: assistantProposalStatus("status").default("open").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("assistant_proposal_message_idx").on(t.studentId, t.messageId)],
);

/** One change the Assistant made (#145), with what Undo needs. Also an entry in the Activity Log: "You, in chat". */
export const assistantAction = pgTable(
  "assistant_action",
  {
    id: id(),
    studentId: studentId(),
    semesterId: uuid("semester_id").references(() => semester.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").notNull(),
    summary: text("summary").notNull(),
    undo: jsonb("undo").$type<AssistantUndo>().notNull(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("assistant_action_message_idx").on(t.studentId, t.messageId), index("assistant_action_created_idx").on(t.studentId, t.createdAt)],
);

// The WhatsApp Link and the inbox (§3, #11).
export const waStatus = pgEnum("wa_status", ["unlinked", "pairing", "connected", "logged_out", "error"]);

/** One per Student. The *_requested_at columns are how the web app asks the worker to act (§8, request poller). */
export const waSession = pgTable("wa_session", {
  studentId: text("student_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  credsEnc: bytea("creds_enc"), // Baileys credentials, encrypted (§12)
  status: waStatus("status").default("unlinked").notNull(),
  pairingPhone: text("pairing_phone"),
  pairingCode: text("pairing_code"),
  pairingRequestedAt: timestamp("pairing_requested_at", { withTimezone: true }),
  unlinkRequestedAt: timestamp("unlink_requested_at", { withTimezone: true }),
  groupsReloadRequestedAt: timestamp("groups_reload_requested_at", { withTimezone: true }),
  lastConnectedAt: timestamp("last_connected_at", { withTimezone: true }),
  disconnectedAt: timestamp("disconnected_at", { withTimezone: true }), // for the banner's "since"
  lastEventAt: timestamp("last_event_at", { withTimezone: true }),
  lastError: text("last_error"),
});

/** Baileys signal keys, encrypted. Replaces Baileys' file-based demo store. */
export const waAuthKey = pgTable(
  "wa_auth_key",
  {
    studentId: studentId(),
    keyType: text("key_type").notNull(),
    keyId: text("key_id").notNull(),
    valueEnc: bytea("value_enc").notNull(),
  },
  (t) => [primaryKey({ columns: [t.studentId, t.keyType, t.keyId] })],
);

export const waGroup = pgTable(
  "wa_group",
  {
    id: id(),
    studentId: studentId(),
    waJid: text("wa_jid").notNull(),
    subject: text("subject").notNull(),
    // A Course Group links to one Course; the Class Group links to the Semester. Deleting either unlinks it.
    linkedCourseId: uuid("linked_course_id").references(() => course.id, { onDelete: "set null" }),
    linkedSemesterId: uuid("linked_semester_id").references(() => semester.id, { onDelete: "set null" }),
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    readPhotos: boolean("read_photos").default(false).notNull(), // #140: off until this Class Group has been told
  },
  (t) => [
    uniqueIndex("wa_group_jid_unique").on(t.studentId, t.waJid),
    check("wa_group_one_link_chk", sql`${t.linkedCourseId} is null or ${t.linkedSemesterId} is null`),
  ],
);

export const inboxKind = pgEnum("inbox_kind", ["text", "edit", "revoke", "other"]);
export const inboxStatus = pgEnum("inbox_status", ["pending", "processing", "done"]);
export const inboxDecision = pgEnum("inbox_decision", ["ignored", "question", "applied", "unknown_course", "possibly_missed", "rejected", "superseded", "other_group"]);

/** Every message from a linked group. Text is encrypted and kept until its Semester is archived (D1). */
export const inboxMessage = pgTable(
  "inbox_message",
  {
    id: id(),
    studentId: studentId(),
    waGroupId: uuid("wa_group_id").notNull().references(() => waGroup.id, { onDelete: "cascade" }),
    semesterId: uuid("semester_id").references(() => semester.id, { onDelete: "set null" }), // the Semester when it arrived
    waMessageId: text("wa_message_id").notNull(), // originals: WhatsApp's id; "<id>:edit:<epoch>"; "<id>:revoke"; "<id>:unread:<edit's id>"; "<id>:refused:…" (#156)
    kind: inboxKind("kind").notNull(),
    editOf: uuid("edit_of").references((): AnyPgColumn => inboxMessage.id, { onDelete: "set null" }),
    senderName: text("sender_name"),
    senderHash: text("sender_hash").array(), // the sender's WhatsApp ids, scrambled, to check an edit or a delete (#156); null: not known
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(), // an edit's own time
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    textEnc: bytea("text_enc"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    possiblyMissed: boolean("possibly_missed").default(false).notNull(),
    possiblyMissedAt: timestamp("possibly_missed_at", { withTimezone: true }), // when last flagged: the digest lists those since the last one
    status: inboxStatus("status").default("pending").notNull(),
    processingStartedAt: timestamp("processing_started_at", { withTimezone: true }),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    batchId: uuid("batch_id"), // FK with ai_batch (#12)
    decision: inboxDecision("decision"),
    decisionReason: text("decision_reason"),
    rereadRequestedAt: timestamp("reread_requested_at", { withTimezone: true }), // the Student asked to read it again (#147); null once read
  },
  (t) => [
    uniqueIndex("inbox_message_unique").on(t.studentId, t.waGroupId, t.waMessageId),
    index("inbox_message_pending_idx").on(t.status, t.waGroupId),
  ],
);

export const waFileStatus = pgEnum("wa_file_status", ["pending", "saved", "skipped", "failed", "no_space"]); // no_space: waits until Attachments are under 3 GB (#121)
export const waFileRead = pgEnum("wa_file_read", ["waiting", "read", "no_text", "failed"]);
/**
 * A file posted in a linked group. In a Course Group (M3, #119) it is saved as an Attachment: its id is also the
 * Attachment's, so a retry after a crash finds what it had started. In the Class Group (M4, #134) it has no Course: it
 * is stored as `<student_id>/<id>` with no Attachment, and its text is read by the AI in a batch of its own. media_enc is WhatsApp's pointer and key to the
 * file, encrypted, and cleared once the file is saved or given up.
 */
export const waFile = pgTable(
  "wa_file",
  {
    id: id(),
    studentId: studentId(),
    inboxMessageId: uuid("inbox_message_id").notNull().references(() => inboxMessage.id, { onDelete: "cascade" }).unique(),
    courseId: uuid("course_id").references(() => course.id, { onDelete: "cascade" }), // null: a Class File
    fileName: text("file_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(), // hex
    mediaEnc: bytea("media_enc"),
    status: waFileStatus("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    // Class Files only. After saving, attempts and next_attempt_at count the AI's tries.
    readStatus: waFileRead("read_status"),
    textEnc: bytea("text_enc"),
    // Read from a picture by Azure (#140): when, how many of the month's free pages it took, and the words it was unsure of.
    ocrAt: timestamp("ocr_at", { withTimezone: true }),
    ocrPages: integer("ocr_pages").default(0).notNull(),
    unsureEnc: bytea("unsure_enc"),
    photoEnc: bytea("photo_enc"), // a photo until the AI has read it: then it is stored, or erased when nothing was in it (P4)
    truncated: boolean("truncated").default(false).notNull(), // only the first 40 pages or 60,000 characters were read (F10)
    batchId: uuid("batch_id").references(() => aiBatch.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("wa_file_pending_idx").on(t.status, t.createdAt)],
);

// AI processing and Auto Changes (§3, #12).
export const batchStatus = pgEnum("batch_status", ["running", "applied", "rejected", "failed"]);
export const aiBatch = pgTable("ai_batch", {
  id: id(),
  studentId: studentId(),
  waGroupId: uuid("wa_group_id").notNull().references(() => waGroup.id, { onDelete: "cascade" }),
  startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  modelId: text("model_id"),
  promptVersion: text("prompt_version"),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  status: batchStatus("status").default("running").notNull(),
  error: text("error"),
});

export const changeRisk = pgEnum("change_risk", ["normal", "moved_later", "cancelled", "timetable"]);
/** One row per change the AI applied. It powers the Activity Log and Undo. */
export const autoChange = pgTable(
  "auto_change",
  {
    id: id(),
    studentId: studentId(),
    batchId: uuid("batch_id").notNull().references(() => aiBatch.id, { onDelete: "cascade" }),
    entityType: entityType("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    op: versionOp("op").notNull(), // create, update or delete
    afterVersion: integer("after_version").notNull(),
    summary: text("summary").notNull(),
    risk: changeRisk("risk").default("normal").notNull(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    modelId: text("model_id"),
    promptVersion: text("prompt_version"),
    createdAt: createdAt(),
  },
  (t) => [index("auto_change_student_idx").on(t.studentId, t.createdAt), index("auto_change_entity_idx").on(t.entityType, t.entityId)],
);

/** Which messages caused which changes (many to many). */
export const autoChangeSource = pgTable(
  "auto_change_source",
  {
    autoChangeId: uuid("auto_change_id").notNull().references(() => autoChange.id, { onDelete: "cascade" }),
    inboxMessageId: uuid("inbox_message_id").notNull().references(() => inboxMessage.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.autoChangeId, t.inboxMessageId] })],
);

/** Created only when the Student undoes or deletes an AI-created Assessment, so a repeat announcement doesn't recreate it. */
export const suppression = pgTable(
  "suppression",
  {
    id: id(),
    studentId: studentId(),
    courseId: courseId(),
    entityType: entityType("entity_type").notNull(), // assignment or exam
    titleKey: text("title_key").notNull(), // normalised title
    dueDate: date("due_date", { mode: "string" }), // null for a TBA Exam
    createdAt: createdAt(),
  },
  (t) => [index("suppression_course_idx").on(t.courseId)],
);

// Unknown Courses (§3, #14): one per name a message used for a course that isn't in the context. A repeat while open
// appends its operations; "ignored" stops the name being logged. Each operation keeps its batch, for the Auto Change.
export const unknownCourseStatus = pgEnum("unknown_course_status", ["open", "added", "mapped", "ignored"]);
export const unknownCourseMention = pgTable(
  "unknown_course_mention",
  {
    id: id(),
    studentId: studentId(),
    name: text("name").notNull(), // as first written
    nameKey: text("name_key").notNull(), // lowercase, spaces collapsed
    firstMessageId: uuid("first_message_id").references(() => inboxMessage.id, { onDelete: "set null" }),
    pendingOps: jsonb("pending_ops").$type<{ batchId: string; op: Record<string, unknown> }[]>().default([]).notNull(),
    status: unknownCourseStatus("status").default("open").notNull(),
    courseId: uuid("course_id").references(() => course.id, { onDelete: "set null" }), // what it was resolved to
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("unknown_course_mention_unique").on(t.studentId, t.nameKey)],
);
