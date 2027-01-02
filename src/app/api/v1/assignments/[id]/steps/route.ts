import { addSteps, listSteps } from "@/server/data/assignment-steps";
import { withStudent } from "@/server/http/with-student";
import { StepCreate } from "@/shared/schemas/assignment-step";

export const GET = withStudent({}, ({ studentId, id }) => listSteps(studentId, id));
export const POST = withStudent({ body: StepCreate, status: 201 }, ({ studentId, id, body }) => addSteps(studentId, id, [body]));
