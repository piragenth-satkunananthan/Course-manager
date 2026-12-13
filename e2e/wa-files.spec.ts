// Seam: a file saved from a Course Group (M3, #119, #122), from the Activity Log, the Notes list and the Note to Export
// and erasing it with its Course, at both sizes.
import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { TEST_DATABASE_URL } from "../tests/test-db";
import { auditLayout, openSettings, ownStudent, seedCourse, seedWaFile, signIn } from "./helpers";

test("a PDF posted in a Course Group is on the From WhatsApp Note, says who posted it, opens, is exported, and is erased with its Course", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const code = phone ? "WFP" : "WFD";
  const min = phone ? 44 : 40;
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId } = await seedCourse(page, code);
  const name = `${code} lecture 5.pdf`;
  seedWaFile(courseId, name);
  seedWaFile(courseId, `${code} marks.xlsx`);
  const H = { origin: new URL(page.url()).origin };
  await page.request.post(`/api/v1/courses/${courseId}/notes`, { headers: H, data: { title: "My own Note" } });

  await page.goto(`/courses/${courseId}/notes`);
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows.first()).toContainText("From WhatsApp");
  await expect(rows.first()).toContainText("2 Attachments");
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-from-whatsapp-list.png`, fullPage: true });

  await page.goto("/activity");
  await page.getByRole("link", { name: `Saved ${name} to ${code}` }).click();
  const file = page.getByRole("link", { name: new RegExp(name) });
  await expect(file).toContainText("from Dr. Perera");
  await expect(page.getByRole("link", { name: new RegExp(`${code} marks.xlsx`) })).toContainText(/Excel .* from Dr\. Perera/);
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-from-whatsapp-note.png`, fullPage: true });
  const opened = await page.request.get((await file.getAttribute("href"))!);
  expect(opened.headers()["content-type"]).toBe("application/pdf");
  expect((await opened.text()).startsWith("%PDF-")).toBe(true);

  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  await pool.query(
    "insert into activity_event (student_id, kind, payload) select id, 'file_failed', $1 from \"user\" where email = 'student@example.com'",
    [{ fileName: `${code} broken.docx` }],
  );
  await pool.end();
  await openSettings(page);
  await expect(page.getByRole("region", { name: "Your data" }).getByText(/^Attachments use .+ of 3 GB\.$/)).toBeVisible();
  await page.goto("/activity?filter=attention");
  await expect(page.getByText(`Couldn't save "${code} broken.docx". Get it from the group.`)).toBeVisible();
  await expect(page.getByText(`Saved ${name}`)).toHaveCount(0); // information, not something to act on
  await page.goto("/activity");
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-file-saved.png` });

  // Export includes the file; deleting the Course erases it from storage.
  await openSettings(page, "#data");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("region", { name: "Your data" }).getByRole("link", { name: "Export my data" }).click()]);
  const zip = execFileSync("unzip", ["-l", (await download.path())!]).toString("utf8");
  expect(zip).toContain(name);
  expect(zip).toContain(`${code} marks.xlsx`);
  expect((await fetch(opened.url())).status).toBe(200); // the 5-minute link to the blob itself
  expect((await page.request.delete(`/api/v1/courses/${courseId}?confirmCode=${code}`, { headers: H })).status()).toBe(204);
  expect((await fetch(opened.url())).status).toBe(404);
});

// Pre-delivery checklist (design-system §11, #122): 320 px, and 640 px (a 1280 px window at 200% zoom), light and dark.
for (const width of [320, 640]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width} px, ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 800 }, colorScheme });
      test("the From WhatsApp Note, the Activity Log and Your data fit long file names", async ({ page }, info) => {
        test.skip(info.project.name !== "phone", "one run per width is enough");
        const me = ownStudent(`wa-${width}-${colorScheme}`);
        await signIn(page, me.password, me.email);
        await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
        const { courseId } = await seedCourse(page, `WF${width}`);
        seedWaFile(courseId, "CS2010_Lecture_05_Balanced_Binary_Search_Trees_final_version_2.pdf", me.email); // no spaces to break at
        const pool = new Pool({ connectionString: TEST_DATABASE_URL });
        await pool.query("insert into activity_event (student_id, kind, payload) select id, 'file_failed', $2 from \"user\" where email = $1", [me.email, { fileName: "CS2010_Lecture_06_Red_Black_Trees_final_version_3_corrected.pdf" }]);
        await pool.end();
        const [note] = await (await page.request.get(`/api/v1/courses/${courseId}/notes`)).json();
        for (const path of [`/courses/${courseId}/notes`, `/courses/${courseId}/notes/${note.id}`, "/activity", "/settings#data"]) {
          await page.goto(path);
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          expect(await auditLayout(page, 44), `${path} at ${width}px`).toMatchObject({ sidewaysScroll: 0, small: [] });
          if (path.endsWith(note.id) || path === "/activity") await page.screenshot({ path: `test-results/screenshots/wa-${width}-${colorScheme}-${path === "/activity" ? "activity" : "note"}.png`, fullPage: true });
        }
      });
    });
  }
}
