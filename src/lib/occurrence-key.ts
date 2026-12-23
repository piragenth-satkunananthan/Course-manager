import type { AttendanceKey, AttendanceStatus } from "@/shared/schemas/attendance";
import type { Occurrence } from "@/shared/schemas/timetable";

/**
 * The key of an attendance mark (#50; design M2 Attendance): a weekly class (rescheduled or cancelled too) by its Class
 * Session and original date, so a moved class keeps its mark; an extra session by its Session Change. A weekly class's
 * own sessionChangeId (its cancel or reschedule) is never a key. The buttons and the server both use this.
 */
export const attendanceKey = (o: Pick<Occurrence, "classSessionId" | "originalDate" | "date" | "sessionChangeId">): AttendanceKey =>
  o.classSessionId ? { classSessionId: o.classSessionId, date: o.originalDate ?? o.date } : { sessionChangeId: o.sessionChangeId! };
export const attendanceKeyString = (k: AttendanceKey) => ("classSessionId" in k ? `${k.classSessionId}|${k.date}` : `x|${k.sessionChangeId}`);

/** What a tap on a mark gives: that mark, or none when it was already chosen. */
export const nextMark = (mark: AttendanceStatus | null, tapped: AttendanceStatus) => (mark === tapped ? null : tapped);

/** A list key that stays unique when a class is moved onto a day that has its own occurrence of that class. Usable on server and client. */
export const occurrenceKey = (o: Occurrence) => `${o.classSessionId ?? "extra"}-${o.sessionChangeId ?? "weekly"}-${o.date}`;
