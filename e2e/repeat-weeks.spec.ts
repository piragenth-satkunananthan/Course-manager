// Every 2 weeks and from week N (#46) at phone and desktop sizes: set on the class form, shown on the list row, and the
// week grid's header numbers the Teaching Week.
import { expect, test } from "@playwright/test";
import { auditLayout, seedCourse, signIn } from "./helpers";

test("a lab every 2 weeks from week 2, and the Teaching Week in the week header", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const code = phone ? "RWP" : "RWD";
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId } = await seedCourse(page, code);

  await page.goto(`/courses/${courseId}`);
  await page.getByRole("button", { name: "Add class" }).click();
  const form = page.getByRole("dialog", { name: "Add weekly class" });
  await form.getByLabel("Kind (required)").click();
  await page.getByRole("option", { name: "Lab" }).click();
  await form.getByLabel("Day (required)").click();
  await page.getByRole("option", { name: "Monday" }).click();
  await form.getByLabel("Start (required)").fill("14:00");
  await form.getByLabel("End (required)").fill("16:00");
  await form.getByLabel("Repeats (required)").click();
  await page.getByRole("option", { name: "Every 2 weeks" }).click();
  await form.getByLabel("Starts in week (required)").fill("31");
  await form.getByRole("button", { name: "Save class" }).click();
  await expect(form.getByLabel("Starts in week (required)")).toHaveAccessibleDescription(/Use week 30 at most/);
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await form.getByLabel("Starts in week (required)").fill("2");
  await form.getByRole("button", { name: "Save class" }).click();
  await expect(page.getByRole("list", { name: `${code} weekly classes` })).toContainText("Every 2 weeks from week 2");

  // The seeded Semester started 60 days ago, so this week has a Teaching Week number.
  if (!phone) {
    await page.goto("/timetable?view=week");
    await expect(page.getByText(/^Week \d+ · /)).toBeVisible();
  }
});
