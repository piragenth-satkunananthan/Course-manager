import { search } from "@/server/data/search";
import { withStudent } from "@/server/http/with-student";
import { SearchQuery } from "@/shared/schemas/search";

export const GET = withStudent({ query: SearchQuery }, ({ studentId, query }) => search(studentId, query.q));
