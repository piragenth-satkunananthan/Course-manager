// Steps the AI suggests (#266). Nothing is saved: the Student adds the ones they keep with /steps/bulk.
import { suggestSteps } from "@/server/data/assistant";
import { withStudent } from "@/server/http/with-student";

export const POST = withStudent({}, ({ studentId, id }) => suggestSteps(studentId, id));
