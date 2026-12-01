// Session Groups of a Course (M2, #47). The Student's own settings: the AI never writes them. Every query filters on
// studentId.
import { and, count, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { classSession, course, sessionGroup } from "@/server/db/schema";
import { AppError, invalid, notFound } from "@/server/http/errors";
import type { SessionGroup, SessionGroupCreate } from "@/shared/schemas/course";
import { isUniqueViolation } from "./util";

const toGroup = (r: typeof sessionGroup.$inferSelect): SessionGroup => ({ id: r.id, courseId: r.courseId, name: r.name });
const mine = (studentId: string, id: string) => and(eq(sessionGroup.studentId, studentId), eq(sessionGroup.id, id));

async function uniqueName<T>(write: () => Promise<T>) {
  try {
    return await write();
  } catch (e) {
    if (isUniqueViolation(e, "session_group_name_unique")) throw invalid("name", "This Course already has a Session Group with that name");
    throw e;
  }
}

export async function createSessionGroup(studentId: string, courseId: string, { name }: SessionGroupCreate) {
  const [c] = await db.select({ id: course.id }).from(course).where(and(eq(course.studentId, studentId), eq(course.id, courseId)));
  if (!c) throw notFound("Course");
  const [row] = await uniqueName(() => db.insert(sessionGroup).values({ studentId, courseId, name }).returning());
  return toGroup(row!);
}

/** Kept, because deleting a group with classes is blocked: renaming is the easy way to fix a typo. */
export async function renameSessionGroup(studentId: string, id: string, { name }: SessionGroupCreate) {
  const [row] = await uniqueName(() => db.update(sessionGroup).set({ name }).where(mine(studentId, id)).returning());
  if (!row) throw notFound("Session Group");
  return toGroup(row);
}

/** Blocked while classes are tied to the group; deleting the Student's own group clears their pick (set null). */
export async function deleteSessionGroup(studentId: string, id: string) {
  const [g] = await db.select().from(sessionGroup).where(mine(studentId, id));
  if (!g) throw notFound("Session Group");
  const [{ n }] = (await db.select({ n: count() }).from(classSession).where(and(eq(classSession.studentId, studentId), eq(classSession.sessionGroupId, id)))) as [{ n: number }];
  if (n > 0) throw new AppError("CONFLICT", `${g.name} has ${n} ${n === 1 ? "class" : "classes"}. Change or delete them first.`);
  await db.delete(sessionGroup).where(mine(studentId, id));
  return null;
}
