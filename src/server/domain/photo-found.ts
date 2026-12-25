// What the AI found in a photo (#140), as the reason under Possibly Missed: nothing from a photo is applied by itself (P3).
import type { AiContext } from "@/server/ai/context";
import type { Operation } from "@/shared/schemas/ai-ops";

export const FROM_PHOTO = "From a photo"; // how every such reason starts
const MAX = 1_000;
const clean = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" ");

export function photoFound(operations: Operation[], ctx: Pick<AiContext, "courses" | "assignments" | "exams">) {
  const code = (id: string) => ctx.courses.find((c) => c.id === id)?.code ?? "";
  const known = (id: string) => {
    const i = [...ctx.assignments, ...ctx.exams].find((x) => x.id === id);
    return i ? clean(code(i.courseId), i.title) : "";
  };
  const lines = operations.map((o) => {
    switch (o.op) {
      case "create_assignment": return clean(code(o.courseId), o.title, "due", o.dueDate, o.dueTime);
      case "update_assignment": return clean(known(o.assignmentId), o.fields.dueDate && "due", o.fields.dueDate, o.fields.dueTime);
      case "create_exam": return clean(code(o.courseId), o.title, o.date, o.startTime, o.location);
      case "update_exam": return clean(known(o.examId), o.fields.date, o.fields.startTime, o.fields.location);
      case "cancel_assignment": return clean(known(o.assignmentId), "cancelled");
      case "cancel_exam": return clean(known(o.examId), "cancelled");
      case "add_extra_session": return clean(code(o.courseId), "extra", o.kind, o.date, o.start);
      case "reschedule_occurrence": return clean("a class moved to", o.newDate, o.newStart);
      case "cancel_occurrence": return clean("a class cancelled on", o.date);
      case "set_weekly_classes": return clean("a weekly timetable for", code(o.courseId), "(look at the photo for the times)");
      default: return "a change to a class or the Semester";
    }
  });
  const found = [...new Set(lines.filter(Boolean))].join("; ");
  return `${FROM_PHOTO}, not added. Check it: ${found}`.slice(0, MAX - 1) + ".";
}

/** Words Azure wasn't sure of, added when the item is shown: they are the photo's own text, so they are only stored encrypted. */
export const hardToRead = (unsure: string[]) => (unsure.length ? ` Hard to read: ${unsure.slice(0, 8).join(", ")}.` : "");
