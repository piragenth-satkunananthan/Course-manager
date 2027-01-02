import { orderSteps } from "@/server/data/assignment-steps";
import { withStudent } from "@/server/http/with-student";
import { StepOrder } from "@/shared/schemas/assignment-step";

export const PUT = withStudent({ body: StepOrder }, ({ studentId, id, body }) => orderSteps(studentId, id, body.ids));
