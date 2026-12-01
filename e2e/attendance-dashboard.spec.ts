// The dashboard's Attendance section (#53) at phone and desktop sizes: right after Today, a red warning for a Course
// that can't reach its minimum, and "N classes to mark ›".
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

test("a minimum of 100% and one Absent mark show the red warning", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`attendance-dash-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Attendance" })).toHaveCount(0); // nothing to show yet
  const code = phone ? "ADP" : "ADD";
  const { courseId, shift } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  await page.request.patch(`/api/v1/courses/${courseId}`, { headers: H, data: { attendanceMinPercent: 100 } });
  const extra = async (d: string) => (await (await page.request.post("/api/v1/session-changes", { headers: H, data: { kind: "extra", courseId, sessionKind: "lab", date: d, start: "00:00", end: "00:01" } })).json()).id;
  const missed = await extra(shift(-1));
  await extra(shift(0)); // left unmarked
  await page.request.put("/api/v1/attendance", { headers: H, data: { sessionChangeId: missed, status: "absent" } });

  await page.reload();
  const section = page.getByRole("region", { name: "Attendance" });
  await expect(section.getByRole("link", { name: new RegExp(`^${code} attendance: 0% \\(min 100%\\)\\. You can't reach 100% even if you attend every class left\\.$`) })).toHaveAttribute("href", `/attendance?course=${courseId}`);
  await expect(section.getByRole("link", { name: "1 class to mark ›" })).toHaveAttribute("href", "/attendance");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-attendance-dashboard.png`, fullPage: true });
});
