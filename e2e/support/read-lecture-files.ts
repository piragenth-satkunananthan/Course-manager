// Reads a Student's Attachments for the chat's questions (#259) with the worker's own code. Usage: tsx e2e/support/read-lecture-files.ts <email>
import { eq } from "drizzle-orm";
import { db, pool } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { workerStorage } from "@/server/files/blob";
import { workerSas } from "../../tests/test-db";
import { readNextLectureFile } from "../../src/worker/files/lecture-files";

const [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, process.argv[2]!));
const storage = workerStorage({ ...process.env, ATTACHMENTS_WORKER_SAS: workerSas() })!;
while (await readNextLectureFile(u!.id, storage));
await pool.end();
