// Pre-delivery checklist (design-system §11, #59) for the M2 screens: no sideways scrolling and no small targets at
// 320 px, and at 640 px (a 1280 px window at 200% zoom).
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

for (const width of [320, 640]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });
    test("Notes, a Note with an Attachment, Search, Attendance, Settings and the wizard fit", async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "one run per width is enough");
      const me = ownStudent(`narrow-${width}`, undefined, true); // still in setup, so the wizard can be checked too
      await signIn(page, me.password, me.email);
      await expect(page.getByRole("heading", { level: 1, name: "Set up Course-manager" })).toBeVisible();
      const { courseId } = await seedCourse(page, `NR${width}`);
      const H = { origin: new URL(page.url()).origin };
      const note = await (await page.request.post(`/api/v1/courses/${courseId}/notes`, { headers: H, data: { title: "A long Note title about balanced binary search trees" } })).json();
      const ask = await (await page.request.post(`/api/v1/notes/${note.id}/attachments`, { headers: H, data: { fileName: "A rather long lecture file name for week five.pdf", sizeBytes: 9 } })).json();
      await fetch(ask.uploadUrl, { method: "PUT", headers: { "x-ms-blob-type": "BlockBlob" }, body: "%PDF-1.7\n" });
      await page.request.post(`/api/v1/attachments/${ask.attachmentId}/complete`, { headers: H });
      const min = width < 768 ? 44 : 40;
      for (const [path, heading] of [
        ["/notes", "Notes"],
        [`/courses/${courseId}/notes`, /· Notes$/],
        [`/courses/${courseId}/notes/${note.id}`, null],
        ["/search?q=trees", "Search"],
        ["/attendance", "Attendance"],
        ["/settings#calendar-feed", "Settings"],
        ["/setup?step=1", "Set up Course-manager"],
        ["/setup?step=4", "Set up Course-manager"],
      ] as const) {
        await page.goto(path);
        if (heading) await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
        else await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await auditLayout(page, min), `${path} at ${width}px`).toMatchObject({ sidewaysScroll: 0, small: [] });
      }
    });
  });
}
