// The AI output contract, ops.v2 (design §9, file 30; set_weekly_classes: M4, #137; set_online_link: #128): a strict union on `op` with no extra keys. Changing it means a
// new version, a new prompt version and a re-run of the evaluation (scripts/ai-eval.ts).
import * as z from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const id = z.string().min(1);
const src = { sourceMessageIds: z.array(id).min(1) };
// The model sometimes sends "" for a field it has nothing for: blank text means not given, never an empty value.
const text = z.string().transform((s) => s.trim() || undefined).optional();

const createAssignment = z.strictObject({
  op: z.literal("create_assignment"), courseId: id, title: z.string(), dueDate: date, dueTime: time.optional(),
  description: text, submitWhere: text, isGroupWork: z.boolean().optional(), ...src,
});
const createExam = z.strictObject({
  op: z.literal("create_exam"), courseId: id, title: z.string(), kindLabel: text, date: date.optional(),
  startTime: time.optional(), location: text, topics: text, ...src,
});
const addExtraSession = z.strictObject({
  op: z.literal("add_extra_session"), courseId: id, kind: z.enum(["lecture", "tutorial", "lab"]),
  date, start: time, end: time, location: text, ...src,
});

export const operation = z.discriminatedUnion("op", [
  createAssignment,
  z.strictObject({
    op: z.literal("update_assignment"), assignmentId: id,
    fields: createAssignment.pick({ title: true, dueDate: true, dueTime: true, description: true, submitWhere: true, isGroupWork: true }).partial(),
    ...src,
  }),
  z.strictObject({ op: z.literal("cancel_assignment"), assignmentId: id, ...src }),
  createExam,
  z.strictObject({
    op: z.literal("update_exam"), examId: id,
    // date and startTime may be null: an Exam postponed to an unknown day goes back to TBA.
    fields: createExam.pick({ title: true, kindLabel: true, location: true, topics: true }).extend({ date: date.nullable(), startTime: time.nullable() }).partial(),
    ...src,
  }),
  z.strictObject({ op: z.literal("cancel_exam"), examId: id, ...src }),
  z.strictObject({ op: z.literal("cancel_occurrence"), classSessionId: id, date, ...src }),
  z.strictObject({
    op: z.literal("reschedule_occurrence"), classSessionId: id, date, newDate: date, newStart: time, newEnd: time,
    newLocation: text, ...src,
  }),
  addExtraSession,
  z.strictObject({
    op: z.literal("update_session_change"), sessionChangeId: id,
    fields: z.strictObject({
      kind: z.enum(["cancelled", "rescheduled", "extra"]), newDate: date, newStart: time, newEnd: time, newLocation: z.string(),
    }).partial(),
    ...src,
  }),
  z.strictObject({ op: z.literal("remove_session_change"), sessionChangeId: id, ...src }),
  z.strictObject({ op: z.literal("extend_semester"), semesterId: id, newEndDate: date, ...src }),
  // A Class File's weekly timetable: every class of one kind for one Course. Validation refuses an empty list.
  z.strictObject({
    op: z.literal("set_weekly_classes"), courseId: id, kind: z.enum(["lecture", "tutorial", "lab"]), effectiveFrom: date.optional(),
    classes: z.array(z.strictObject({
      quote: z.array(z.string()).min(1), // the file's own words for this class, checked against the file: a misread row is refused
      weekday: z.number().int().min(1).max(7), start: time, end: time, location: text, sessionGroup: text, everyWeeks: z.union([z.literal(1), z.literal(2)]).optional(),
    })),
    ...src,
  }),
  // #128: a Zoom link on one class (date and start), the next class (neither), or every weekly class of a kind (every).
  // Never the link itself: the app takes it from the source message, and validation fills in the class.
  z.strictObject({
    op: z.literal("set_online_link"), courseId: id, date: date.optional(), start: time.optional(), kind: z.enum(["lecture", "tutorial", "lab"]).optional(),
    every: z.boolean().optional(), ...src,
  }),
]);

// Unknown Courses carry only creates, with courseId null until the Student resolves them.
const proposed = z.discriminatedUnion("op", [
  createAssignment.extend({ courseId: z.null() }),
  createExam.extend({ courseId: z.null() }),
  addExtraSession.extend({ courseId: z.null() }),
]);

/** update_session_change speaks "cancelled|rescheduled|extra"; the session_change table stores these. */
export const CHANGE_KIND = { cancelled: "cancel", rescheduled: "reschedule", extra: "extra" } as const;

// other_group (#49, U26): a message for another Session Group of the Course, dropped quietly (not Possibly Missed).
export const DECISIONS = ["applied", "question", "ignored", "unknown_course", "possibly_missed", "other_group"] as const;

export const opsV2 = z.strictObject({
  // Mistral sometimes leaves the reason out of a right answer: only shown to the Student, so not worth a rejection.
  messages: z.array(z.strictObject({ id, decision: z.enum(DECISIONS), reason: z.string().default("") })),
  operations: z.array(operation),
  unknownCourses: z.array(z.strictObject({ name: z.string(), messageIds: z.array(id), proposedOperations: z.array(proposed) })),
});

export type Operation = z.infer<typeof operation>;
export type OpsV2 = z.infer<typeof opsV2>;
export const OPS_SCHEMA_VERSION = "ops.v2";
export const opsV2JsonSchema = () => z.toJSONSchema(opsV2);
