// Notes and files journey (#59) at phone and desktop sizes: add a Note, format it, add a PDF, open it, find the Note
// by a word in its text, delete the Note, and check in Azurite that its blob is gone.
import { expect, test } from "@playwright/test";
import { blobConfig, firstBytes } from "../src/server/files/blob";
import { AZURITE_ENV } from "../tests/test-db";
import { ownStudent, seedCourse, signIn } from "./helpers";

test("a Note with a PDF, found by Search, deleted with its file", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`journey-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const code = phone ? "JRP" : "JRD";
  const { courseId } = await seedCourse(page, code);

  // Add a Note from the Course and format it.
  await page.goto(`/courses/${courseId}`);
  await page.getByRole("main").getByRole("link", { name: /^Notes/ }).click();
  await page.getByRole("button", { name: "Add Note" }).click();
  await page.getByLabel("Title (required)").fill("Graphs week");
  await page.getByRole("dialog").getByRole("button", { name: "Add Note" }).click();
  await page.getByLabel("Note text").click();
  await page.getByRole("button", { name: "Heading" }).click();
  await page.keyboard.type("Dijkstra");
  await page.keyboard.press("Enter");
  await page.keyboard.type("shortest paths with a wombat heap");
  await expect(page.getByText(/^Saved \d\d:\d\d$/)).toBeVisible();

  // Add a PDF and open it.
  const section = page.getByRole("region", { name: "Attachments" });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), section.getByRole("button", { name: "Add Attachment" }).click()]);
  await chooser.setFiles({ name: "Graphs.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(4096, 0x20)]) });
  const row = section.getByRole("link", { name: /Graphs\.pdf/ });
  await expect(row).toBeVisible();
  const href = (await row.getAttribute("href"))!;
  const opened = await page.request.get(href, { maxRedirects: 0 });
  expect(opened.status()).toBe(302);
  expect(opened.headers().location).toContain(AZURITE_ENV.ATTACHMENTS_BLOB_ENDPOINT);
  const blobName = decodeURIComponent(new URL(opened.headers().location!).pathname.split("/attachments/")[1]!);
  const cfg = blobConfig(AZURITE_ENV as unknown as NodeJS.ProcessEnv);
  expect(await firstBytes(cfg, blobName)).not.toBeNull();

  // Find it by a word in its text.
  if (phone) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name: "Search", exact: true }).click();
  await page.getByLabel("Search").fill("wombat");
  const notes = page.getByRole("region", { name: /^Notes/ });
  await expect(notes).toContainText("Graphs week");
  await notes.getByRole("link").click();
  await expect(page.getByLabel("Note title")).toHaveValue("Graphs week");

  // Delete the Note: its file goes with it.
  await page.getByRole("button", { name: "Actions for this Note" }).click();
  await page.getByRole("menuitem", { name: "Delete Note" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("The Note and its Attachment are deleted.");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete Note" }).click();
  await expect(page.getByText("No Notes yet. Add your first Note.")).toBeVisible();
  expect(await firstBytes(cfg, blobName)).toBeNull();
  expect((await page.request.get(href, { maxRedirects: 0 })).status()).toBe(404);
});
