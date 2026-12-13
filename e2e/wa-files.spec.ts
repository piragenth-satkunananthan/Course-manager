// Seam: a file saved from a Course Group (M3, #119) on the Activity Log, the Notes list and the Note, at both sizes.
import { expect, test } from "@playwright/test";
import { auditLayout, seedCourse, seedWaFile, signIn } from "./helpers";

test("a PDF posted in a Course Group is on the From WhatsApp Note, says who posted it, and opens", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const code = phone ? "WFP" : "WFD";
  const min = phone ? 44 : 40;
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId } = await seedCourse(page, code);
  const name = `${code} lecture 5.pdf`;
  seedWaFile(courseId, name);
  const H = { origin: new URL(page.url()).origin };
  await page.request.post(`/api/v1/courses/${courseId}/notes`, { headers: H, data: { title: "My own Note" } });

  await page.goto(`/courses/${courseId}/notes`);
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows.first()).toContainText("From WhatsApp");
  await expect(rows.first()).toContainText("1 Attachment");
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-from-whatsapp-list.png`, fullPage: true });

  await page.goto("/activity");
  await page.getByRole("link", { name: `Saved ${name} to ${code}` }).click();
  const file = page.getByRole("link", { name: new RegExp(name) });
  await expect(file).toContainText("from Dr. Perera");
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-from-whatsapp-note.png`, fullPage: true });
  const opened = await page.request.get((await file.getAttribute("href"))!);
  expect(opened.headers()["content-type"]).toBe("application/pdf");
  expect((await opened.text()).startsWith("%PDF-")).toBe(true);

  await page.goto("/activity");
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-file-saved.png` });
});
