// Notes (#55) at phone and desktop sizes: add a Note from the Course, format and autosave its text, find it again under
// Notes, and keep your text when it was changed on another device.
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

test("write a Note, see it saved, and keep mine on a conflict", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`notes-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const code = phone ? "NTP" : "NTD";
  const { courseId } = await seedCourse(page, code);

  await page.goto(`/courses/${courseId}`);
  await page.getByRole("main").getByRole("link", { name: /^Notes/ }).click();
  await expect(page.getByText("No Notes yet. Add your first Note.")).toBeVisible();
  await page.getByRole("button", { name: "Add Note" }).click();
  await page.getByLabel("Title (required)").fill("Week 5 trees");
  await page.getByRole("dialog").getByRole("button", { name: "Add Note" }).click();
  await expect(page.getByLabel("Note title")).toHaveValue("Week 5 trees");

  const text = page.getByLabel("Note text");
  await text.click();
  await page.getByRole("button", { name: "Heading" }).click();
  await page.keyboard.type("AVL");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Bold" }).click();
  await expect(page.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("rotations");
  await expect(page.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });

  await page.reload();
  await expect(page.getByLabel("Note text").getByRole("heading", { level: 2, name: "AVL" })).toBeVisible();
  await expect(page.getByLabel("Note text").locator("strong")).toHaveText("rotations");

  // Another device saves first: the banner shows, and Keep mine saves this text over it.
  const H = { origin: new URL(page.url()).origin };
  const noteId = page.url().split("/").at(-1)!;
  const current = await (await page.request.get(`/api/v1/notes/${noteId}`)).json();
  await page.request.patch(`/api/v1/notes/${noteId}`, { headers: H, data: { expectedVersion: current.version, title: "From my laptop" } });
  await page.getByLabel("Note text").locator("strong").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and heights");
  await expect(page.getByRole("alert").filter({ hasText: "This Note was changed on another device." })).toBeVisible();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-note-conflict.png`, fullPage: true });
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  const saved = await (await page.request.get(`/api/v1/notes/${noteId}`)).json();
  expect(saved).toMatchObject({ title: "Week 5 trees", version: current.version + 2 });
  expect(JSON.stringify(saved.body)).toContain("rotations and heights");

  // Under Notes: recently edited, and the Course with its count.
  if (phone) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name: "Notes", exact: true }).click();
  await expect(page.getByRole("region", { name: "Recently edited" })).toContainText("Week 5 trees");
  await expect(page.getByRole("region", { name: "This Semester's Courses" })).toContainText(`${code}`);
  await expect(page.getByRole("region", { name: "This Semester's Courses" })).toContainText("1 Note");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
});
