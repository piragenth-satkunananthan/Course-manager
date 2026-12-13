// Settings → Your data (#61, #62) at phone and desktop sizes: Export my data downloads a zip whose data.json holds an Assignment
// made in this test; the Delete my account dialog links to it.
import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { auditLayout, openSettings, ownStudent, seedCourse, signIn } from "./helpers";

test("export my data downloads the Student's Assignments", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`export-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, phone ? "EXP" : "EXD");
  await page.request.post("/api/v1/assignments", { headers: { origin: new URL(page.url()).origin }, data: { courseId, title: "Export me lab", dueDate: shift(3) } });

  await openSettings(page, "#data");
  const section = page.getByRole("region", { name: "Your data" });
  await expect(section).toContainText("The file isn't encrypted on your device.");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  const [download] = await Promise.all([page.waitForEvent("download"), section.getByRole("link", { name: "Export my data" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^course-manager-export-\d{4}-\d{2}-\d{2}\.zip$/);
  const data = JSON.parse(execFileSync("unzip", ["-p", (await download.path())!, "data.json"]).toString("utf8"));
  expect(data).toMatchObject({ formatVersion: 1, student: { email: me.email } });
  expect(data.tables.assignment.map((a: { title: string }) => a.title)).toContain("Export me lab");

  await page.getByRole("button", { name: "Delete my account" }).click();
  await page.getByRole("link", { name: "Export my data first" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/#data$/);
});
