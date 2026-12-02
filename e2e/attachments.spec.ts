// Attachments (#57) at phone and desktop sizes: add a small PDF with a progress bar, open it (the 302 goes to the
// storage host), refuse a 21 MB file before uploading, and delete it.
import { expect, test } from "@playwright/test";
import { AZURITE_ENV } from "../tests/test-db";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

const pdf = (bytes: number) => Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(bytes - 9, 0x20)]);

test("add, open and delete a PDF Attachment", async ({ page, context }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`attach-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId } = await seedCourse(page, phone ? "ATP" : "ATD");
  const note = await (await page.request.post(`/api/v1/courses/${courseId}/notes`, { headers: { origin: new URL(page.url()).origin }, data: { title: "Week 5" } })).json();
  await page.goto(`/courses/${courseId}/notes/${note.id}`);
  const section = page.getByRole("region", { name: "Attachments" });
  await expect(section).toContainText("No Attachments yet.");

  // Too big: refused in the browser, nothing is sent.
  let asked = false;
  page.on("request", (r) => r.url().includes("/attachments") && r.method() === "POST" && (asked = true));
  const [big] = await Promise.all([page.waitForEvent("filechooser"), section.getByRole("button", { name: "Add Attachment" }).click()]);
  await big.setFiles({ name: "huge.pdf", mimeType: "application/pdf", buffer: pdf(21 * 1024 * 1024) });
  await expect(section.getByRole("alert")).toHaveText("Attachments must be 20 MB or smaller");
  expect(asked).toBe(false);

  // A real one, with a progress bar, straight to storage.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), section.getByRole("button", { name: "Add Attachment" }).click()]);
  const progressSeen = page.getByRole("progressbar", { name: "Adding the Attachment" }).waitFor({ timeout: 5_000 }).then(() => true, () => false);
  const stored = page.waitForResponse((r) => r.url().startsWith(AZURITE_ENV.ATTACHMENTS_BLOB_ENDPOINT) && r.request().method() === "PUT");
  await chooser.setFiles({ name: "Lecture 5 – trees.pdf", mimeType: "application/pdf", buffer: pdf(2 * 1024 * 1024) });
  expect((await stored).status()).toBe(201);
  expect(await progressSeen).toBe(true);
  const row = section.getByRole("link", { name: /Lecture 5 – trees\.pdf/ });
  await expect(row).toContainText("PDF · 2.0 MB");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-attachments.png`, fullPage: true });

  // Opening: a 302 from our server to a short read link on the storage host.
  const href = (await row.getAttribute("href"))!;
  const redirect = await page.request.get(href, { maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  expect(redirect.headers().location).toMatch(new RegExp(`^${AZURITE_ENV.ATTACHMENTS_BLOB_ENDPOINT}/attachments/.*sp=r`));
  // Tapping the row opens a new tab that follows the redirect to storage (headless Chromium saves the PDF instead of
  // showing it, so the tab's request is what we can see).
  const [fetched] = await Promise.all([context.waitForEvent("request", (r) => r.url().startsWith(`${AZURITE_ENV.ATTACHMENTS_BLOB_ENDPOINT}/attachments/`) && r.method() === "GET"), row.click()]);
  expect((await fetched.response())?.status()).toBe(200);
  for (const p of context.pages()) if (p !== page) await p.close();

  await section.getByRole("button", { name: /^Actions for Lecture 5/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(section).toContainText("No Attachments yet.");
  expect((await page.request.get(href, { maxRedirects: 0 })).status()).toBe(404);
});
