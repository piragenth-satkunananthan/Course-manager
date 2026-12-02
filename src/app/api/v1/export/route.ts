import { exportArchive, exportFileName } from "@/server/data/export";
import { withStudent } from "@/server/http/with-student";

// A plain download link (#62): the archive streams, so a large export never sits in memory.
export const GET = withStudent({}, async ({ studentId }) => {
  const now = new Date();
  return new Response(await exportArchive(studentId, now), {
    headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${exportFileName(now)}"`, "cache-control": "no-store" },
  });
});
