// Seam: questions about lecture files (#258) in the browser: the switch, each Attachment's state, and an answer whose
// link opens the file at its page. The real reader, with a fake AI that searches for "deadlock".
import { expect, test } from "@playwright/test";
import { makePdf } from "../tests/fixtures/pdf";
import { auditLayout, openSettings, ownStudent, readLectureFiles, seedCourse, signIn } from "./helpers";

test("switched on, a file is read, and the chat names its page", async ({ page }, info) => {
  const min = info.project.name === "phone" ? 44 : 40;
  const me = ownStudent("lecture");
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId } = await seedCourse(page, "LF2040");

  await openSettings(page, "#ai");
  const on = page.getByRole("switch", { name: "Answer questions from my lecture files" });
  await expect(on).not.toBeChecked();
  await expect(page.getByText(/^Off\. When on: .*Only the pages that match your question go to an AI service \(NVIDIA\)/)).toBeVisible();
  await on.focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Your lecture files will be read", { exact: true })).toBeVisible();
  await expect(on).toBeChecked();
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.getByRole("region", { name: "AI", exact: true }).screenshot({ path: `test-results/screenshots/${info.project.name}-lecture-switch.png` });

  await page.goto(`/courses/${courseId}/notes`);
  await page.getByRole("button", { name: "Add Note" }).first().click();
  await page.getByLabel("Title (required)").fill("Slides");
  await page.getByRole("dialog").getByRole("button", { name: "Add Note" }).click();
  const section = page.getByRole("region", { name: "Attachments" });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), section.getByRole("button", { name: "Add Attachment" }).click()]);
  await chooser.setFiles({ name: "Week 3.pdf", mimeType: "application/pdf", buffer: Buffer.from(makePdf([[{ x: 50, y: 800, text: "Scheduling" }], [{ x: 50, y: 800, text: "A deadlock needs four conditions" }]])) });
  await expect(section.getByRole("link", { name: /Week 3\.pdf/ })).toBeVisible();
  await page.reload();
  await expect(section.getByText(/waiting to be read for questions/)).toBeVisible();
  readLectureFiles(me.email);
  await page.reload();
  await expect(section.getByText(/ready for questions/)).toBeVisible();
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0 });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-lecture-note.png` });

  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Ask" });
  await panel.getByRole("textbox", { name: "Your message" }).fill("explain deadlock");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Looking in your lecture files…");
  const link = panel.getByRole("link", { name: "Week 3.pdf, page 2" });
  await expect(link).toHaveAttribute("href", /^\/api\/v1\/attachments\/[0-9a-f-]{36}\/file#page=2$/);
  await expect(link).toHaveAttribute("target", "_blank");
  const file = await page.request.get((await link.getAttribute("href"))!, { maxRedirects: 0 });
  expect(file.status()).toBe(302);
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-lecture-answer.png` });
});
