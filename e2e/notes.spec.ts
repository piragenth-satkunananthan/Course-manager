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

  await page.getByLabel("Note text").click();
  await page.getByRole("button", { name: "Heading" }).click();
  await page.keyboard.type("AVL");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Bold" }).click();
  await expect(page.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("rotations");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Bold" }).click();
  await page.getByRole("button", { name: "List" }).click();
  await page.keyboard.type("balance factor");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter"); // leaves the list
  await page.keyboard.type("slides");
  await page.keyboard.press("Shift+Home");
  await page.getByRole("button", { name: "Link" }).click();
  await page.getByLabel("Address").fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Save link" }).click();
  await expect(page.getByText("Start the address with https://, http:// or mailto:")).toBeVisible();
  await page.getByLabel("Address").fill("https://example.com/trees");
  await page.getByRole("button", { name: "Save link" }).click();
  await expect(page.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });

  await page.reload();
  const text = () => page.getByLabel("Note text");
  await expect(text().getByRole("heading", { level: 2, name: "AVL" })).toBeVisible();
  await expect(text().locator("strong")).toHaveText("rotations");
  await expect(text().getByRole("listitem")).toHaveText("balance factor");
  await expect(text().getByRole("link", { name: "slides" })).toHaveAttribute("href", "https://example.com/trees");

  // The same Note open on another device (a second browser context) saves first: this one shows the banner.
  const other = await (await page.context().browser()!.newContext({ storageState: await page.context().storageState() })).newPage();
  const typeOn = async (p: typeof page, words: string) => {
    await p.getByLabel("Note text").locator("strong").click();
    await p.keyboard.press("End");
    await p.keyboard.type(words);
  };
  await other.goto(page.url());
  await typeOn(other, " from my laptop");
  await expect(other.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  await typeOn(page, " and heights");
  const banner = page.getByRole("alert").filter({ hasText: "This Note was changed on another device." });
  await expect(banner).toBeVisible();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-note-conflict.png`, fullPage: true });

  // Keep mine saves this text over the other version.
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect(banner).toBeHidden();
  await expect(page.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  const noteId = page.url().split("/").at(-1)!;
  const kept = JSON.stringify((await (await page.request.get(`/api/v1/notes/${noteId}`)).json()).body);
  expect(kept).toContain("rotations and heights");
  expect(kept).not.toContain("from my laptop");

  // Load the other version asks first, then replaces this text.
  await other.reload();
  await typeOn(other, " from my laptop");
  await expect(other.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();
  await typeOn(page, " again");
  await expect(banner).toBeVisible();
  await page.getByRole("button", { name: "Load the other version" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Your unsaved text will be lost.");
  await page.getByRole("button", { name: "Replace" }).click();
  await expect(text().locator("strong")).toHaveText("rotations and heights from my laptop");
  await other.close();

  // Under Notes: recently edited, and the Course with its count.
  if (phone) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name: "Notes", exact: true }).click();
  await expect(page.getByRole("region", { name: "Recently edited" })).toContainText("Week 5 trees");
  await expect(page.getByRole("region", { name: "This Semester's Courses" })).toContainText(`${code}`);
  await expect(page.getByRole("region", { name: "This Semester's Courses" })).toContainText("1 Note");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
});
