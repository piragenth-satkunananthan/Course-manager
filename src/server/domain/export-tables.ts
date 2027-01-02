// Export my data (#61): which tables go in the file. Pure, so the guard test needs no database.
/** Every table is on exactly one list (tests/unit/export-tables.test.ts checks this against schema.ts). */
export const EXPORTED = [
  "semester", "semester_off_day", "course", "course_nickname", "session_group", "class_session", "session_change",
  "assignment", "assignment_step", "exam", "attendance", "note", "attachment", "wa_group", "auto_change", "activity_event",
] as const;
export const NOT_EXPORTED = [
  // secrets
  "session", "account", "verification", "rate_limit", "wa_session", "wa_auth_key", "calendar_feed_token", "google_drive_link",
  "phone", // #192: the phone's message key and Firebase address
  "online_class", // #127: Zoom join links (passcodes in them) and the recorder's working record
  "online_link_change", // #128: earlier Zoom links, for Undo
  "recording_due", // #129: the worker's own list of classes to record
  "weekly_review", // #269: put together from the tables above
  "attachment_page", // #259: text taken from the Attachments, which are in the Export themselves
  // internal records; no message rows, so no classmate's text or name can be in the file (D1)
  "inbox_message", "wa_file", "auto_change_source", "ai_batch", "entity_version", "suppression", "email_log", "phone_message", "unknown_course_mention",
  // the Assistant's chat (#144): a working record, encrypted, that the Student can clear; what it says comes from the tables above
  "assistant_message", "assistant_proposal", "assistant_action",
] as const;
export const NOT_PER_STUDENT = ["user", "health_signal", "recorder_token", "recorder_vm_trying"] as const;
