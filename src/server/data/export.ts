// Export my data (#61, #62; design M2 Setup and extras): what the Student made or can see, as a zip holding every
// Attachment (streamed from Blob storage one at a time) and data.json.
// shortcut: data.json is built in memory; move to paged streaming if it passes about 20 MB.
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { googleDriveLink, user } from "@/server/db/schema";
import { listClassFiles } from "@/server/data/class-files";
import { EXPORTED } from "@/server/domain/export-tables";
import { blobConfig, openBlob } from "@/server/files/blob";
import { type ZipEntry, zipStream } from "@/server/files/zip";
import { APP_TIME_ZONE, todayIn } from "@/server/domain/time";

export async function exportData(studentId: string, now = new Date()) {
  // One consistent snapshot even if the worker writes meanwhile; rows keep the database's column names.
  return db.transaction(
    async (tx) => {
      const [me] = await tx.select({ email: user.email, name: user.name, createdAt: user.createdAt }).from(user).where(eq(user.id, studentId));
      const tables: Record<string, unknown[]> = {};
      for (const t of EXPORTED) tables[t] = (await tx.execute(sql`select * from ${sql.identifier(t)} where student_id = ${studentId} order by 1`)).rows;
      // #119: points at a message row, and those aren't exported (D1).
      for (const a of tables.attachment as Record<string, unknown>[]) delete a.inbox_message_id;
      // #127: a join link, like online_class; #128: the message it came from, as for attachments.
      for (const c of tables.class_session as Record<string, unknown>[]) {
        delete c.online_link_enc;
        delete c.online_link_message_id;
        delete c.online_link_set_at;
      }
      // #126: which Google account recordings go to; never the token.
      const [drive] = await tx.select({ email: googleDriveLink.email }).from(googleDriveLink).where(eq(googleDriveLink.studentId, studentId));
      return { formatVersion: 1, exportedAt: now.toISOString(), timeZone: APP_TIME_ZONE, student: me, googleDrive: drive ?? null, classFiles: await listClassFiles(tx, studentId), tables };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export const exportFileName = (now = new Date()) => `course-manager-export-${todayIn(now)}.zip`;

type AttachmentRow = { id: string; file_name: string; blob_name: string; status: string };

/**
 * The export archive: files/<attachmentId>-<file name> for every ready Attachment and stored Class File (#138), then data.json. A file that can't be
 * opened is listed under data.json's missingFiles instead of failing the export; an error part-way through a file ends
 * the stream, so the browser marks the download as failed.
 */
export async function exportArchive(studentId: string, now = new Date()) {
  const data = await exportData(studentId, now);
  const ready = [
    ...(data.tables.attachment as AttachmentRow[]).filter((a) => a.status === "ready").map((a) => ({ id: a.id, fileName: a.file_name, blobName: a.blob_name, missing: { attachmentId: a.id } })),
    ...data.classFiles.map((f) => ({ id: f.id, fileName: f.fileName, blobName: `${studentId}/${f.id}`, missing: { classFileId: f.id } })),
  ];
  const missingFiles: ({ attachmentId: string; fileName: string } | { classFileId: string; fileName: string })[] = [];
  async function* entries(): AsyncGenerator<ZipEntry> {
    const cfg = ready.length ? blobConfig() : null;
    for (const a of ready) {
      const body = await openBlob(cfg!, a.blobName).catch(() => null);
      if (!body) {
        missingFiles.push({ ...a.missing, fileName: a.fileName });
        continue;
      }
      yield { name: `files/${a.id}-${a.fileName}`, data: body as unknown as AsyncIterable<Uint8Array> };
    }
    yield { name: "data.json", data: [new TextEncoder().encode(JSON.stringify({ ...data, missingFiles }, null, 2))] as unknown as AsyncIterable<Uint8Array> };
  }
  const chunks = zipStream(entries());
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next(); // a thrown error here errors the stream, so the download fails
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}
