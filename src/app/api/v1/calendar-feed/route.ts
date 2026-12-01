import { createCalendarFeed, deleteCalendarFeed } from "@/server/data/calendar-feed";
import { withStudent } from "@/server/http/with-student";

export const POST = withStudent({ status: 201 }, ({ studentId }) => createCalendarFeed(studentId, process.env.APP_ORIGIN ?? ""));
export const DELETE = withStudent({}, ({ studentId }) => deleteCalendarFeed(studentId));
