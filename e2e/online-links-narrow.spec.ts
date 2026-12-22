// #127 (#180): a class's Zoom link controls fit at 320 px and at 640 px (a 1280 px window at 200% zoom): no sideways
// scrolling and 44 px targets on the class sheet, the link form and the "remove from which classes" choice, light and dark.
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

const weekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

for (const [width, colorScheme] of [[320, "light"], [320, "dark"], [640, "light"], [640, "dark"]] as const) {
  test.describe(`${width} px, ${colorScheme}`, () => {
    test.use({ viewport: { width, height: 800 }, colorScheme });
    test("add, check and remove a class's Zoom link", async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "one run per width is enough");
      const me = ownStudent(`links-${width}-${colorScheme}`);
      await signIn(page, me.password, me.email);
      await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
      const code = `ZL${width}`;
      const { courseId, shift } = await seedCourse(page, code);
      const H = { origin: new URL(page.url()).origin };
      const day = shift(1);
      await page.request.post(`/api/v1/courses/${courseId}/class-sessions`, { headers: H, data: { kind: "lecture", weekday: weekday(day), startTime: "09:00", endTime: "11:00" } });
      const sheet = page.getByRole("dialog");
      const open = async () => {
        await page.goto(`/timetable?date=${day}`);
        const row = page.getByRole("region", { name: /^Classes on/ }).getByRole("listitem").filter({ hasText: `${code} Lecture` });
        await row.getByRole("button").first().click();
        await expect(sheet).toBeVisible();
      };
      const fits = async (what: string) =>
        expect(await auditLayout(page, 44), `${what} at ${width}px`).toMatchObject({ sidewaysScroll: 0, small: [] });

      await open();
      await expect(sheet.getByText("No online class link")).toBeVisible();
      await fits("class sheet without a link");
      await sheet.getByRole("button", { name: "Add link" }).click();
      await expect(sheet.getByRole("textbox", { name: "Zoom link" })).toBeVisible();
      await fits("link form");
      await sheet.getByRole("button", { name: "Save link" }).click(); // empty: says what's wrong
      await expect(sheet.getByRole("alert").first()).toBeVisible();
      await fits("link form with an error");
      await sheet.getByRole("textbox", { name: "Zoom link" }).fill("https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1");
      await sheet.getByRole("checkbox", { name: `Every ${code} Lecture` }).check();
      await sheet.getByRole("button", { name: "Save link" }).click();
      await expect(page.getByText("Link saved")).toBeVisible();

      await open();
      await expect(sheet.getByText("every week")).toBeVisible();
      await expect(sheet.getByRole("link", { name: /Zoom/ })).toBeVisible();
      await fits("class sheet with a link");
      await page.screenshot({ path: `test-results/screenshots/online-link-${width}-${colorScheme}.png`, fullPage: true });
      await sheet.getByRole("button", { name: "Remove link" }).click();
      await expect(sheet.getByRole("button", { name: "This class only" })).toBeVisible();
      await fits("remove from which classes");
      await sheet.getByRole("button", { name: "This class only" }).click();
      await expect(page.getByText("Link removed from this class")).toBeVisible();
    });
  });
}
