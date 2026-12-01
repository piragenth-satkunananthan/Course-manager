// Seam: Export my data (#61) against a real Postgres: the file's shape and name, only the Student's own rows, and no
// WhatsApp message text or sender name, ever.
import { beforeAll, describe, expect, it } from "vitest";
import * as assignments from "@/app/api/v1/assignments/route";
import * as courses from "@/app/api/v1/courses/route";
import * as exportRoute from "@/app/api/v1/export/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { pool } from "@/server/db/client";
import { todayIn } from "@/server/domain/time";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
const bIds: string[] = [];

beforeAll(async () => {
  await resetData();
  const sa = await seedStudent("a@example.com");
  a = client(sa.cookie);
  const sb = await seedStudent("b@example.com");
  const b = client(sb.cookie);
  for (const [who, code] of [[a, "CS2010"], [b, "MA9999"]] as const) {
    const semesterId = (await who(semesters.POST, "POST", "/semesters", { body: { name: `S ${code}`, startDate: "2026-08-03", endDate: "2026-12-18" } })).json.id;
    const courseId = (await who(courses.POST, "POST", "/courses", { body: { semesterId, code, name: "N", colour: "blue" } })).json.id;
    const assignmentId = (await who(assignments.POST, "POST", "/assignments", { body: { courseId, title: `Lab for ${code}`, dueDate: "2026-12-20" } })).json.id;
    if (who !== a) bIds.push(sb.id, semesterId, courseId, assignmentId);
    const group = (await pool.query("insert into wa_group (student_id, wa_jid, subject) values ($1, $2, 'Class group') returning id", [who === a ? sa.id : sb.id, `${code}@g.us`])).rows[0].id;
    await pool.query(
      "insert into inbox_message (student_id, wa_group_id, semester_id, wa_message_id, kind, sent_at, text_enc, sender_name) values ($1, $2, $3, 'M1', 'text', now(), convert_to('Lab moved to Friday', 'UTF8'), 'Nimal Perera')",
      [who === a ? sa.id : sb.id, group, semesterId],
    );
  }
});

describe("export", () => {
  it("downloads the Student's own tables as one named JSON file", async () => {
    const res = await a(exportRoute.GET, "GET", "/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="course-manager-export-${todayIn()}.json"`);
    expect(res.json).toMatchObject({ formatVersion: 1, timeZone: "Asia/Colombo", student: { email: "a@example.com" } });
    expect(Object.keys(res.json.tables)).toContain("assignment");
    expect(res.json.tables.assignment).toMatchObject([{ title: "Lab for CS2010", due_date: "2026-12-20" }]); // database column names
    expect(res.json.tables.wa_group).toMatchObject([{ subject: "Class group" }]);
  });

  it("never holds another Student's rows, message text or sender names", async () => {
    const text = JSON.stringify((await a(exportRoute.GET, "GET", "/export")).json);
    for (const id of bIds) expect(text).not.toContain(id);
    expect(text).not.toMatch(/MA9999|Nimal Perera|Lab moved to Friday|inbox_message|text_enc/);
  });
});
