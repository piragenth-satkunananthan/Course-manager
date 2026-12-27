// Settings → Online classes (#126) at phone and desktop sizes: Connect sends the browser to Google's consent screen with
// PKCE, and a Course's "Record online classes" turns on only after confirming the class agreed.
import { expect, test } from "@playwright/test";
import { auditLayout, openSettings, ownStudent, seedCourse, signIn } from "./helpers";

test("connect Google Drive and turn recording on for a Course", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`online-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const code = phone ? "OCP" : "OCD";
  await seedCourse(page, code);

  await openSettings(page, "#online-classes");
  const section = page.getByRole("region", { name: "Online classes" });
  const connect = section.getByRole("link", { name: "Connect Google Drive" });
  await expect(connect).toBeVisible();
  const toGoogle = await page.request.get((await connect.getAttribute("href"))!, { maxRedirects: 0 });
  expect(toGoogle.status()).toBe(302);
  const google = new URL(toGoogle.headers().location!);
  expect(google.origin).toBe("https://accounts.google.com");
  expect(google.searchParams.get("code_challenge_method")).toBe("S256");

  const record = section.getByRole("switch", { name: `${code} Data Structures` });
  await expect(record).not.toBeChecked();
  await record.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Only turn this on if the lecturer and the class agreed");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(record).not.toBeChecked();
  await record.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "They agreed: record" }).click();
  await expect(record).toBeChecked();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-online-classes.png`, fullPage: true });
  await page.reload();
  await expect(record).toBeChecked();
  // How they are recorded (#232): each choice is saved at once.
  const pick = async (label: string, choice: string) => {
    await section.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: choice }).click();
    await expect(section.getByRole("combobox", { name: label })).toHaveText(choice);
    await expect(section.getByRole("combobox", { name: label })).toBeEnabled();
  };
  await expect(section.getByRole("combobox", { name: "Smoothness" })).toHaveText("Standard (15 frames a second)");
  await pick("Smoothness", "Smooth (25 frames a second)");
  await pick("Picture quality", "High");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await section.screenshot({ path: `test-results/screenshots/${info.project.name}-recording-settings.png` });
  await page.reload();
  await expect(section.getByRole("combobox", { name: "Smoothness" })).toHaveText("Smooth (25 frames a second)");
  await expect(section.getByRole("combobox", { name: "Picture quality" })).toHaveText("High");
  // The name it joins Zoom with (#236).
  const zoomName = section.getByRole("textbox", { name: "Name in Zoom" });
  await expect(zoomName).toHaveValue("Student");
  await zoomName.fill("Waiting room");
  await section.getByRole("button", { name: "Save name" }).click();
  await expect(section.getByRole("alert")).toContainText("Choose another name");
  await zoomName.fill(" Kavin ");
  await expect(section.getByRole("alert")).toHaveCount(0);
  await section.getByRole("button", { name: "Save name" }).click();
  await expect(section.getByText("“Kavin”")).toBeVisible();
  await expect(zoomName).toHaveValue("Kavin");
  await expect(section.getByRole("button", { name: "Save name" })).toBeDisabled();
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await section.screenshot({ path: `test-results/screenshots/${info.project.name}-recorder-name.png` });
  await page.reload();
  await expect(section.getByRole("combobox", { name: "Picture quality" })).toHaveText("High"); // filled in by the browser: the page is ready for clicks
  await expect(zoomName).toHaveValue("Kavin");
  await record.click(); // turning off needs no confirmation
  await expect(record).not.toBeChecked();
  await record.click();
  await expect(page.getByRole("alertdialog")).toContainText("joins each online class as “Kavin”");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

  // Back from Google having refused: a message, and the address is cleaned up.
  await page.goto("/settings?drive=denied#online-classes");
  await expect(page.getByText("access wasn't allowed")).toBeVisible();
  await expect(page).not.toHaveURL(/drive=/);
});
