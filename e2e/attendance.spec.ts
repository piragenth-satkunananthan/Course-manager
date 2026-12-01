// Attendance (#50) at phone and desktop sizes: an extra session today from 00:00 to 00:01 has started, so the
// dashboard's Today list shows Present, Absent and Excused on it; one tap marks it, the same tap clears it.
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

test("mark a started class Present from the dashboard, then clear it", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const code = phone ? "ATP" : "ATD";
  const me = ownStudent(`attendance-${info.project.name}`); // its own: auth.spec checks the shared Student's empty dashboard
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  await page.request.post("/api/v1/session-changes", { headers: H, data: { kind: "extra", courseId, sessionKind: "lab", date: shift(0), start: "00:00", end: "00:01" } });

  await page.reload();
  const item = page.getByRole("list", { name: "Today's classes" }).getByRole("listitem").filter({ hasText: `${code} Lab` });
  const marks = item.getByRole("group", { name: new RegExp(`^Attendance for ${code} Lab`) });
  await expect(marks.getByRole("button", { name: "Present" })).toHaveAttribute("aria-pressed", "false");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });

  const saved = (method: string) => page.waitForResponse((r) => r.url().includes("/api/v1/attendance") && r.request().method() === method && r.ok());
  await Promise.all([saved("PUT"), marks.getByRole("button", { name: "Present" }).click()]);
  await expect(marks.getByRole("button", { name: "Present" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(marks.getByRole("button", { name: "Present" })).toHaveAttribute("aria-pressed", "true"); // saved
  await expect(item.getByText("Present", { exact: true }).first()).toBeVisible(); // the badge
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-attendance.png`, fullPage: true });

  await Promise.all([saved("DELETE"), marks.getByRole("button", { name: "Present" }).click()]); // the same tap clears it
  await expect(marks.getByRole("button", { name: "Present" })).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(marks.getByRole("button", { name: "Present" })).toHaveAttribute("aria-pressed", "false");
});
