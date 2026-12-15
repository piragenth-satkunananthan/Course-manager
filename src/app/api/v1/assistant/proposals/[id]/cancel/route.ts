import { decideProposal } from "@/server/data/assistant";
import { withStudent } from "@/server/http/with-student";

export const POST = withStudent({}, ({ studentId, id }) => decideProposal(studentId, id, "cancel"));
