// Dark mode (#43, U36): with the device in dark mode, every screen is dark from the first paint, toasts and confirm
// dialogs included, and the layout checks still pass at 375 and 1440 px (contrast is the unit test's job).
import { expect, test } from "@playwright/test";
import { auditLayout, openSettings, seedCourse, signIn } from "./helpers";

test.use({ colorScheme: "dark" });

const DARK_PAGE = "rgb(11, 17, 32)"; // --background, #0B1120
const DARK_CARD = "rgb(17, 24, 39)"; // --card and --popover, #111827

test("the app follows the device's dark mode: pages, a toast and a confirm dialog", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await expect(page.locator("body"), "sign-in").toHaveCSS("background-color", DARK_PAGE);
  expect(await auditLayout(page, phone ? 44 : 40), "sign-in").toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-dark-signin.png`, fullPage: true });
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("background-color", DARK_PAGE);
  const code = phone ? "DKP" : "DKD";
  const { courseId } = await seedCourse(page, code);

  for (const [name, url] of [
    ["dashboard", "/"],
    ["week", "/timetable?view=week"],
    ["month", "/calendar"],
    ["activity", "/activity"],
    ["course", `/courses/${courseId}`],
    ["settings", "/settings"],
  ] as const) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("body"), name).toHaveCSS("background-color", DARK_PAGE);
    expect(await auditLayout(page, phone ? 44 : 40), name).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
    await page.screenshot({ path: `test-results/screenshots/${info.project.name}-dark-${name}.png`, fullPage: true });
  }

  // A toast: saving the defaults as they are.
  await openSettings(page, "#defaults");
  await page.getByRole("region", { name: "Defaults" }).getByRole("button", { name: "Save defaults" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Defaults saved" })).toHaveCSS("background-color", DARK_CARD);

  // A confirm dialog, over a dimmer overlay than in light mode: deleting the Course, then cancelling.
  await page.goto(`/courses/${courseId}`);
  await page.getByRole("button", { name: `Actions for ${code}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog", { name: `Delete ${code}?` });
  await expect(dialog).toHaveCSS("background-color", DARK_CARD);
  await expect(page.locator('[data-slot="alert-dialog-overlay"]')).toHaveCSS("background-color", /^(rgba\(0, 0, 0, 0\.6\)|oklab\(0 0 0 \/ 0\.6\))$/); // black at 60%
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-dark-confirm.png` });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});
