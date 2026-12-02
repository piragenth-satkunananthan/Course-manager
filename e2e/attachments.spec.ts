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
  await expect(section.getByRole("alert")).toContainText("Attachments must be 20 MB or smaller");
  await section.getByRole("button", { name: "Dismiss" }).click();
  expect(asked).toBe(false);

  // A real one, with a progress bar, straight to storage.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), section.getByRole("button", { name: "Add Attachment" }).click()]);
  const progressSeen = page.getByRole("progressbar", { name: "Adding Lecture 5 – trees.pdf" }).waitFor({ timeout: 5_000 }).then(() => true, () => false);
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

// #58: Office files and photos, several at a time.
const zip = (bytes: number) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(bytes - 4, 0x20)]);

test("add a .pptx and a .docx in one pick, each with its own progress bar; Office files download", async ({ page }, info) => {
  const me = ownStudent(`attach2-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId } = await seedCourse(page, info.project.name === "phone" ? "AKP" : "AKD");
  const note = await (await page.request.post(`/api/v1/courses/${courseId}/notes`, { headers: { origin: new URL(page.url()).origin }, data: { title: "Week 6" } })).json();
  await page.goto(`/courses/${courseId}/notes/${note.id}`);
  const section = page.getByRole("region", { name: "Attachments" });

  // Slow the uploads a little so both bars can be seen together.
  await page.route(`${AZURITE_ENV.ATTACHMENTS_BLOB_ENDPOINT}/**`, async (r) => (await new Promise((d) => setTimeout(d, 400)), r.continue()));
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), section.getByRole("button", { name: "Add Attachment" }).click()]);
  await chooser.setFiles([
    { name: "Week 6 slides.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer: zip(50_000) },
    { name: "Lab sheet.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: zip(20_000) },
  ]);
  await expect(section.getByRole("progressbar")).toHaveCount(2);
  await expect(section.getByRole("link", { name: /Week 6 slides\.pptx/ })).toContainText("PowerPoint");
  await expect(section.getByRole("link", { name: /Lab sheet\.docx/ })).toContainText("Word");
  await expect(section.getByRole("progressbar")).toHaveCount(0);
  await page.unroute(`${AZURITE_ENV.ATTACHMENTS_BLOB_ENDPOINT}/**`);

  // The row opens a new tab; the browser saves the file from whichever page receives it.
  const downloaded = new Promise<import("@playwright/test").Download>((done) => {
    page.on("download", done);
    page.context().on("page", (p) => p.on("download", done));
  });
  await section.getByRole("link", { name: /Lab sheet\.docx/ }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("Lab sheet.docx");
});
