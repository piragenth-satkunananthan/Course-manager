// Settings → Calendar Feed (#60) at phone and desktop sizes: make the link, fetch it as a calendar app would, reset it
// (the old link stops), and turn it off.
import { expect, test } from "@playwright/test";
import { auditLayout, openSettings, ownStudent, seedCourse, signIn } from "./helpers";

test("make, use, reset and turn off the calendar link", async ({ page, playwright }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`feed-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, phone ? "CFP" : "CFD");
  await page.request.post("/api/v1/session-changes", { headers: { origin: new URL(page.url()).origin }, data: { kind: "extra", courseId, sessionKind: "lab", date: shift(2), start: "09:00", end: "11:00" } });
  const calendarApp = await playwright.request.newContext(); // no session, like a calendar app

  await openSettings(page, "#calendar-feed");
  const section = page.getByRole("region", { name: "Calendar Feed" });
  await section.getByRole("button", { name: "Create calendar link" }).click();
  const field = section.getByLabel("Your calendar link");
  await expect(field).toHaveValue(/\/api\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
  await expect(section).toContainText("You won't see the full link again.");
  await expect(section).toContainText(/On · made \d+ \w+ · not fetched yet/);
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  const first = await field.inputValue();
  const res = await calendarApp.get(first);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
  expect(await res.text()).toContain(`SUMMARY:${phone ? "CFP" : "CFD"} Lab (extra)`);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-calendar-feed.png`, fullPage: true });

  await page.reload();
  await expect(section).toContainText(/last fetched/);
  await expect(section.getByLabel("Your calendar link")).toHaveCount(0); // shown once
  await section.getByRole("button", { name: "Reset link" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("The old link stops working now.");
  await page.getByRole("alertdialog").getByRole("button", { name: "Reset link" }).click();
  await expect(section.getByLabel("Your calendar link")).not.toHaveValue(first);
  const second = await section.getByLabel("Your calendar link").inputValue();
  expect((await calendarApp.get(first)).status()).toBe(404);
  expect((await calendarApp.get(second)).status()).toBe(200);

  await section.getByRole("button", { name: "Turn off" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click();
  await expect(section.getByRole("button", { name: "Create calendar link" })).toBeVisible();
  expect((await calendarApp.get(second)).status()).toBe(404);
});
