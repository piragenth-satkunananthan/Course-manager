// Tomorrow on the Dashboard (#247) at phone and desktop sizes: its classes, what is due, and a Holiday by name.
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

test("the Dashboard shows tomorrow's classes and names what is due", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`tomorrow-${info.project.name}`, "tomorrow long password");
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, "TMR1");
  const headers = { origin: new URL(page.url()).origin };
  const tomorrow = shift(1);
  const block = page.getByRole("region", { name: /^Tomorrow · / });
  await page.goto("/");
  await expect(block).toContainText("No classes tomorrow.");
  await expect(block.getByRole("link")).toHaveCount(0);

  const weekday = ((new Date(`${tomorrow}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // ISO weekday
  await page.request.post(`/api/v1/courses/${courseId}/class-sessions`, { headers, data: { kind: "lecture", weekday, startTime: "08:00", endTime: "10:00", location: "Hall 1" } });
  for (const [title, dueDate] of [["Lab report 3", tomorrow], ["Essay", tomorrow], ["Later", shift(2)]]) await page.request.post("/api/v1/assignments", { headers, data: { courseId, title, dueDate } });
  await page.reload();
  await expect(block.getByRole("list", { name: "Tomorrow's classes" })).toContainText("TMR1 Lecture");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-tomorrow.png`, fullPage: true });

  const due = block.getByRole("link", { name: /^Due tomorrow: / });
  await expect(due).toContainText("Lab report 3");
  await expect(due).toContainText("Essay");
  await expect(due).not.toContainText("Later");
  await due.click();
  await expect(page).toHaveURL(new RegExp(`/timetable\\?date=${tomorrow}`));
  await expect(page.getByRole("region", { name: "Due" })).toContainText("Lab report 3");

  // A Holiday takes its place
  const semesterId = (await (await page.request.get("/api/v1/semesters")).json())[0].id;
  await page.request.post(`/api/v1/semesters/${semesterId}/off-days`, { headers, data: { kind: "holiday", date: tomorrow, name: "Medin Poya" } });
  await page.goto("/");
  await expect(block).toContainText("Medin Poya (Holiday). No classes.");
  await expect(block.getByRole("list")).toHaveCount(0);
});
