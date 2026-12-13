// Settings → Appearance (#106, U51) at phone and desktop sizes: Light or Dark overrides the device and survives a reload;
// System follows the device again. The change applies with no reload.
import { expect, test } from "@playwright/test";
import { auditLayout, openSettings, signIn } from "./helpers";

const LIGHT_PAGE = "rgb(248, 250, 252)"; // #F8FAFC
const DARK_PAGE = "rgb(11, 17, 32)"; // #0B1120

test.describe("on a dark device", () => {
  test.use({ colorScheme: "dark" });

  test("Light keeps the page light after a reload; System follows the device again", async ({ page }, info) => {
    await signIn(page);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await openSettings(page, "#appearance");
    const body = page.locator("body");
    const choice = page.getByRole("radiogroup", { name: "Appearance" });
    await expect(choice.getByRole("radio", { name: "System" })).toBeChecked();
    await expect(body).toHaveCSS("background-color", DARK_PAGE);

    await choice.getByRole("radio", { name: "Light" }).click();
    await expect(body).toHaveCSS("background-color", LIGHT_PAGE); // at once, no reload
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#F8FAFC"); // the browser bar too
    expect(await auditLayout(page, info.project.name === "phone" ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
    await page.reload();
    await expect(body).toHaveCSS("background-color", LIGHT_PAGE);
    await expect(choice.getByRole("radio", { name: "Light" })).toBeChecked();
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#F8FAFC"); // from the server
    await page.goto("/");
    await expect(body).toHaveCSS("background-color", LIGHT_PAGE); // every page, not only Settings

    await openSettings(page, "#appearance");
    await choice.getByRole("radio", { name: "System" }).click();
    await expect(body).toHaveCSS("background-color", DARK_PAGE);
    await page.reload();
    await expect(body).toHaveCSS("background-color", DARK_PAGE);
  });
});

test("on a light device, Dark makes the page and a toast dark", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await openSettings(page, "#appearance");
  await page.getByRole("radiogroup", { name: "Appearance" }).getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("body")).toHaveCSS("background-color", DARK_PAGE);
  await page.getByRole("region", { name: "Defaults" }).getByRole("button", { name: "Save defaults" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Defaults saved" })).toHaveCSS("background-color", "rgb(17, 24, 39)");
  await page.getByRole("radiogroup", { name: "Appearance" }).getByRole("radio", { name: "System" }).click();
});
