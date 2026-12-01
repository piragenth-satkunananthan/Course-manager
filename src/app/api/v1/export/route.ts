import { exportData, exportFileName } from "@/server/data/export";
import { withStudent } from "@/server/http/with-student";

export const GET = withStudent({}, async ({ studentId }) => {
  const now = new Date();
  return Response.json(await exportData(studentId, now), { headers: { "content-disposition": `attachment; filename="${exportFileName(now)}"`, "cache-control": "no-store" } });
});
