import { deleteStep, updateStep } from "@/server/data/assignment-steps";
import { withStudent } from "@/server/http/with-student";
import { StepUpdate } from "@/shared/schemas/assignment-step";
import { VersionQuery } from "@/shared/schemas/common";

export const PATCH = withStudent({ body: StepUpdate }, ({ studentId, id, body }) => updateStep(studentId, id, body));
export const DELETE = withStudent({ query: VersionQuery }, ({ studentId, id, query }) => deleteStep(studentId, id, query.expectedVersion));
