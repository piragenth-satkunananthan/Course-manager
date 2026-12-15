// Apply on the Assistant's card (M5, #145): the only way its risky changes run.
import { decideProposal } from "@/server/data/assistant";
import { withStudent } from "@/server/http/with-student";

export const POST = withStudent({}, ({ studentId, id }) => decideProposal(studentId, id, "apply"));
