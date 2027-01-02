// The steps of an Assignment (#264).
import * as z from "zod";
import { Id, IsoDate, optionalDate, Version } from "./common";

export const MAX_STEPS = 20;
const StepText = z.string().trim().min(1, "Enter the step").max(200, "Use at most 200 characters");

export const StepCreate = z.strictObject({ text: StepText, date: optionalDate });
export type StepCreate = z.output<typeof StepCreate>;
export const StepUpdate = z.strictObject({ expectedVersion: Version, text: StepText.optional(), date: z.union([IsoDate, z.literal("").transform(() => null), z.null()]).optional(), done: z.boolean().optional() });
export type StepUpdate = z.output<typeof StepUpdate>;
/** Several at once: what the Student kept of the AI's suggestions (#266). */
export const StepsAdd = z.strictObject({ steps: z.array(StepCreate).min(1).max(MAX_STEPS) });
export const StepSuggestion = z.object({ text: z.string(), date: z.string().nullable() });
export type StepSuggestion = z.infer<typeof StepSuggestion>;
/** Every step of the Assignment, in the new order. */
export const StepOrder = z.strictObject({ ids: z.array(Id).min(1).max(MAX_STEPS) });

export const Step = z.object({
  id: Id,
  assignmentId: Id,
  text: z.string(),
  date: z.string().nullable(),
  doneAt: z.string().nullable(),
  version: z.number().int(),
});
export type Step = z.infer<typeof Step>;
