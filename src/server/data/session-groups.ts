// Session Groups of a Course (M2, #47). The Student's own settings: the AI never writes them. Every query filters on
// studentId.
import { and, count, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { classSession, course, sessionGroup } from "@/server/db/schema";
import { AppError, invalid, notFound } from "@/server/http/errors";
import type { SessionGroup, SessionGroupCreate } from "@/shared/schemas/course";
import { isForeignKeyViolation, isUniqueViolation } from "./util";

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

/** #47: a Session Group named for a class or a pick must be one of that Course's groups; 400 on `field` otherwise. */
export async function assertGroupOf(studentId: string, courseId: string, groupId: string | null | undefined, field: string) {
  if (!groupId) return;
  const [g] = await db.select({ id: sessionGroup.id }).from(sessionGroup).where(and(mine(studentId, groupId), eq(sessionGroup.courseId, courseId)));
  if (!g) throw invalid(field, "Choose a Session Group of this Course");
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
  const stillUsed = (n: number) =>
    new AppError("CONFLICT", n === 1 ? `${g.name} has 1 class. Change or delete it first.` : `${g.name} has ${n} classes. Change or delete them first.`);
  const used = async () => ((await db.select({ n: count() }).from(classSession).where(and(eq(classSession.studentId, studentId), eq(classSession.sessionGroupId, id), isNull(classSession.deletedAt)))) as [{ n: number }])[0].n;
  const n = await used();
  if (n > 0) throw stillUsed(n);
  try {
    await db.transaction(async (tx) => {
      // #136: a deleted class is kept for its history; it must not hold on to the group.
      await tx.update(classSession).set({ sessionGroupId: null }).where(and(eq(classSession.studentId, studentId), eq(classSession.sessionGroupId, id), isNotNull(classSession.deletedAt)));
      await tx.delete(sessionGroup).where(mine(studentId, id));
    });
  } catch (e) {
    if (isForeignKeyViolation(e)) throw stillUsed(await used()); // a class was tied to it meanwhile
    throw e;
  }
  return null;
}
