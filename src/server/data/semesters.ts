// Semesters, scoped to the Student (design file 38). Every query filters on studentId.
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { eraseClassFiles, withFilesLock } from "@/server/data/attachments";
import { db, type Tx } from "@/server/db/client";
import { assistantAction, assistantMessage, assistantProposal, course, inboxMessage, semester, semesterOffDay, waAuthKey, waGroup, waSession, weeklyReview } from "@/server/db/schema";
import { AppError, invalid, notFound } from "@/server/http/errors";
import { END_BEFORE_START, type Semester, type SemesterCreate, type SemesterUpdate } from "@/shared/schemas/semester";
import { writeEntity } from "./write-entity";
import { iso } from "./util";

type Row = typeof semester.$inferSelect;
const toDto = (r: Row): Semester => ({
  id: r.id,
  name: r.name,
  startDate: r.startDate,
  endDate: r.endDate,
  isCurrent: r.isCurrent,
  archivedAt: iso(r.archivedAt),
  version: r.version,
});

const mine = (studentId: string, id: string) => and(eq(semester.studentId, studentId), eq(semester.id, id));

// Serialises changes to which Semester is current, per Student, so two tabs can't race into the one-current index.
const lockCurrent = (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], studentId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"semester-current:" + studentId}))`);

export async function listSemesters(studentId: string) {
  const rows = await db.select().from(semester).where(eq(semester.studentId, studentId)).orderBy(desc(semester.startDate), desc(semester.createdAt));
  return rows.map(toDto);
}

export async function createSemester(studentId: string, input: SemesterCreate) {
  return db.transaction(async (tx) => {
    await lockCurrent(tx, studentId);
    // The first Semester becomes current, so a new account has somewhere to put its Courses.
    const [current] = await tx.select({ id: semester.id }).from(semester).where(and(eq(semester.studentId, studentId), eq(semester.isCurrent, true)));
    const [row] = await tx.insert(semester).values({ studentId, ...input, isCurrent: !current }).returning();
    return toDto(row!);
  });
}

/** Design §7: the Student renames a Semester or moves its dates. Break Weeks and Holidays must stay inside it. */
export async function updateSemester(studentId: string, id: string, { expectedVersion, ...proposed }: SemesterUpdate) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(semester).where(mine(studentId, id));
    if (!row) throw notFound("Semester");
    if (row.archivedAt) throw new AppError("VALIDATION", "An archived Semester can't be changed");
    const start = proposed.startDate ?? row.startDate;
    const end = proposed.endDate ?? row.endDate;
    if (end < start) throw invalid("endDate", END_BEFORE_START);
    const [outside] = await tx
      .select({ date: semesterOffDay.date })
      .from(semesterOffDay)
      .where(and(eq(semesterOffDay.semesterId, id), sql`(${semesterOffDay.date} < ${start} or ${semesterOffDay.date} > ${end})`))
      .limit(1);
    if (outside) throw invalid(proposed.startDate && outside.date < start ? "startDate" : "endDate", "A Break Week or Holiday would fall outside these dates. Remove it first.");
    const { row: saved } = await writeEntity(tx, {
      studentId, entityType: "semester", op: "update", entityId: id, proposed, expectedVersion, actor: "student", setAt: new Date().toISOString(),
      toDto: async (r) => toDto(r as unknown as Row),
    });
    return toDto(saved as unknown as Row);
  });
}

export async function setCurrentSemester(studentId: string, id: string) {
  return db.transaction(async (tx) => {
    await lockCurrent(tx, studentId);
    const [row] = await tx.select().from(semester).where(mine(studentId, id));
    if (!row) throw notFound("Semester");
    if (row.archivedAt) throw new AppError("VALIDATION", "An archived Semester can't be the current one");
    const previous = await tx
      .update(semester)
      .set({ isCurrent: false })
      .where(and(eq(semester.studentId, studentId), ne(semester.id, id), eq(semester.isCurrent, true)))
      .returning({ id: semester.id });
    const [updated] = await tx.update(semester).set({ isCurrent: true }).where(mine(studentId, id)).returning();
    // U14: one Class Group for the whole degree, so it follows the current Semester. Messages already stored keep
    // the Semester they arrived in, so archiving the old one still erases only its text. linkedAt stays: no gap.
    // Only from the previously current Semester: a group the Student linked to another Semester on purpose stays.
    const moved = previous.length
      ? await tx
          .update(waGroup)
          .set({ linkedSemesterId: id })
          .where(and(eq(waGroup.studentId, studentId), inArray(waGroup.linkedSemesterId, previous.map((p) => p.id))))
          .returning({ id: waGroup.id })
      : [];
    if (moved.length) await tx.update(waSession).set({ groupsReloadRequestedAt: new Date() }).where(eq(waSession.studentId, studentId));
    return toDto(updated!);
  });
}

export async function archiveSemester(studentId: string, id: string) {
  // shortcut: #12 also expires this Semester's suppressions here.
  return withFilesLock(studentId, async (tx) => {
    const [row] = await tx
      .update(semester)
      .set({ archivedAt: sql`coalesce(${semester.archivedAt}, now())`, isCurrent: false }) // archiving twice keeps the first time
      .where(mine(studentId, id))
      .returning();
    if (!row) throw notFound("Semester");
    // D1: message text is kept only until its Semester is archived; the decision rows stay. So are Class Files (#134, F9).
    // Its groups (the Class Group and its Courses' groups) stop being read, so nothing new arrives, and the worker
    // reloads its list.
    await tx.update(inboxMessage).set({ textEnc: null, senderHash: null }).where(and(eq(inboxMessage.studentId, studentId), eq(inboxMessage.semesterId, id)));
    // The messages' secrets go too (#158), every Semester's: WhatsApp allows an edit for only 20 minutes.
    await tx.delete(waAuthKey).where(and(eq(waAuthKey.studentId, studentId), eq(waAuthKey.keyType, "message-secret")));
    const courseIds = tx.select({ id: course.id }).from(course).where(and(eq(course.studentId, studentId), eq(course.semesterId, id)));
    await tx
      .update(waGroup)
      .set({ linkedCourseId: null, linkedSemesterId: null, linkedAt: null })
      .where(and(eq(waGroup.studentId, studentId), sql`(${waGroup.linkedSemesterId} = ${id} or ${waGroup.linkedCourseId} in ${courseIds})`));
    await tx.update(waSession).set({ groupsReloadRequestedAt: new Date() }).where(eq(waSession.studentId, studentId));
    // Its chat with the Assistant (#144), and what was said while no Semester was current.
    for (const t of [assistantMessage, assistantProposal, assistantAction]) await tx.delete(t).where(and(eq(t.studentId, studentId), or(eq(t.semesterId, id), isNull(t.semesterId))));
    await tx.delete(weeklyReview).where(and(eq(weeklyReview.studentId, studentId), eq(weeklyReview.semesterId, id))); // #269
    await eraseClassFiles(tx, studentId, { semesterId: id }, "Couldn't archive the Semester: some files from the Class Group couldn't be erased. Try again.");
    return toDto(row);
  });
}

/** Is there anything in a Semester? `asCurrent`: the Class Group followed it when it became current and goes back, so it doesn't count. */
export async function semesterInUse(x: typeof db | Tx, studentId: string, id: string, asCurrent = false) {
  for (const t of [course, semesterOffDay, inboxMessage, assistantMessage, assistantProposal, assistantAction] as const)
    if ((await x.select({ id: t.id }).from(t).where(and(eq(t.studentId, studentId), eq(t.semesterId, id))).limit(1)).length) return true;
  return !asCurrent && (await x.select({ id: waGroup.id }).from(waGroup).where(and(eq(waGroup.studentId, studentId), eq(waGroup.linkedSemesterId, id))).limit(1)).length > 0;
}

/** Only for the Undo of adding one in the chat: a Semester with anything in it is archived, never deleted. */
export async function deleteUnusedSemester(studentId: string, id: string) {
  await db.transaction(async (tx) => {
    await lockCurrent(tx, studentId);
    const [row] = await tx.select({ id: semester.id }).from(semester).where(mine(studentId, id)).for("update"); // nothing can be put in it meanwhile
    if (!row) throw notFound("Semester");
    if (await semesterInUse(tx, studentId, id)) throw new AppError("UNDO_BLOCKED", "Something is in this Semester now");
    await tx.delete(semester).where(mine(studentId, id));
  });
}
