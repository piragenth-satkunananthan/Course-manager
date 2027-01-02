// Seam: the steps of an Assignment in a browser at phone and desktop sizes, by keyboard too (#265).
import { expect, test } from "@playwright/test";
import { ownStudent, seedCourse, signIn } from "./helpers";

test("add, tick, change, move and delete steps", async ({ page }, info) => {
  const code = `${info.project.name === "phone" ? "P" : "D"}2650`;
  const me = ownStudent(`steps-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  await page.request.post("/api/v1/assignments", { headers: H, data: { courseId, title: `Essay ${code}`, dueDate: shift(5) } });
  await page.reload();
  await page.getByRole("button", { name: new RegExp(`Essay ${code}`) }).click();
  const box = page.getByRole("dialog", { name: `Essay ${code}` });

  for (const [text, date] of [["Read two papers", shift(1)], ["Write the plan", ""]] as const) {
    await box.getByRole("button", { name: "Add step" }).click();
    await box.getByLabel("Step", { exact: true }).fill(text);
    if (date) await box.getByLabel("Do it by (optional)").fill(date);
    await page.keyboard.press("Enter");
    await expect(box.getByRole("checkbox", { name: text })).toBeVisible();
  }
  const steps = box.getByRole("region", { name: /^Steps/ });
  await expect(steps).toContainText("0 of 2 done");
  await box.getByRole("checkbox", { name: "Read two papers" }).press("Space");
  await expect(steps).toContainText("1 of 2 done");
  await expect(box.getByRole("checkbox", { name: "Read two papers" })).toBeChecked();

  await box.getByRole("button", { name: "Edit step: Write the plan" }).click();
  await box.getByLabel("Do it by (optional)").fill(shift(6));
  await box.getByRole("button", { name: "Save step" }).click();
  await expect(box.getByText("Choose a date on or before the due date")).toBeVisible();
  await box.getByLabel("Do it by (optional)").fill(shift(0));
  await box.getByRole("button", { name: "Save step" }).click();
  await expect(box.getByRole("checkbox", { name: /Write the plan\s*Today/ })).toBeVisible();

  await box.getByRole("button", { name: "Edit step: Write the plan" }).click();
  await box.getByRole("button", { name: "Move up" }).click();
  await expect(steps.getByRole("listitem").first().getByLabel("Step", { exact: true })).toHaveValue("Write the plan");
  await box.getByRole("button", { name: "Cancel" }).click();
  await box.screenshot({ path: info.outputPath("steps.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await box.screenshot({ path: info.outputPath("steps-dark.png") });

  await box.getByRole("button", { name: "Edit step: Read two papers" }).click();
  await box.getByRole("button", { name: "Delete step" }).click();
  await expect(box.getByText("Read two papers")).toHaveCount(0);
  // Still there after opening it again
  await page.reload();
  await page.getByRole("button", { name: new RegExp(`Essay ${code}`) }).click();
  await expect(box.getByRole("checkbox", { name: /Write the plan/ })).toBeVisible();
  await expect(box.getByText("Read two papers")).toHaveCount(0);
});

test("the AI suggests steps; the Student changes them and applies", async ({ page }, info) => {
  const code = `${info.project.name === "phone" ? "P" : "D"}2660`;
  const me = ownStudent(`steps-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  await page.request.post("/api/v1/assignments", { headers: H, data: { courseId, title: `Report ${code}`, dueDate: shift(5) } });
  await page.reload();
  await page.getByRole("button", { name: new RegExp(`Report ${code}`) }).click();
  const box = page.getByRole("dialog", { name: `Report ${code}` });
  await box.getByRole("button", { name: "Suggest steps" }).click();
  await expect(box.getByRole("button", { name: "Thinking of steps…" })).toBeDisabled();
  await expect(box.getByLabel("Step 1", { exact: true })).toHaveValue("Read the task");
  await expect(box.getByLabel("Do step 1 by")).toHaveValue(shift(5));
  await box.getByLabel("Step 2", { exact: true }).fill("Make an outline");
  await box.screenshot({ path: info.outputPath("suggested.png") });
  await box.getByRole("button", { name: "Leave out step 3" }).click();
  await box.getByLabel("Do step 2 by").fill(shift(6));
  await box.getByRole("button", { name: "Apply" }).click();
  await expect(box.getByRole("alert")).toBeVisible();
  await box.getByLabel("Do step 2 by").fill(shift(2));
  await box.getByRole("button", { name: "Apply" }).click();
  await expect(box.getByRole("checkbox", { name: /Make an outline/ })).toBeVisible();
  await expect(box.getByRole("region", { name: /^Steps/ })).toContainText("0 of 2 done");
});
