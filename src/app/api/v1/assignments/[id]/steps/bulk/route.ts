import { addSteps } from "@/server/data/assignment-steps";
import { withStudent } from "@/server/http/with-student";
import { StepsAdd } from "@/shared/schemas/assignment-step";

export const POST = withStudent({ body: StepsAdd, status: 201 }, ({ studentId, id, body }) => addSteps(studentId, id, body.steps));
