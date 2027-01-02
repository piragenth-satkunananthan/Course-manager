// The weekly review's settings at phone and desktop sizes (#269). The email and the Dashboard's text: weekly-review.test.ts.
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { encrypt } from "../src/server/crypto";
import { TEST_DATABASE_URL } from "../tests/test-db";
import { auditLayout, openSettings, seedCourse, signIn } from "./helpers";

test("the weekly review is off at first; its switch, day and time are saved", async ({ page }, info) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await openSettings(page);
  const section = page.getByRole("region", { name: "Weekly review" });
  const on = section.getByRole("checkbox", { name: "Send me a weekly review" });
  await expect(on).not.toBeChecked();
  await expect(section.getByRole("combobox", { name: "Day" })).toHaveText("Sunday");
  await expect(section.getByRole("combobox", { name: "Time" })).toHaveText("18:00");
  expect(await auditLayout(page, info.project.name === "phone" ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
  await on.click();
  await section.getByRole("combobox", { name: "Day" }).click();
  await page.getByRole("option", { name: "Saturday" }).click();
  await section.screenshot({ path: info.outputPath("weekly.png") });
  await section.getByRole("button", { name: "Save weekly review" }).click();
  await expect(page.getByText("Weekly review saved")).toBeVisible();
  await page.reload();
  await expect(on).toBeChecked();
  await expect(section.getByRole("combobox", { name: "Day" })).toHaveText("Saturday");
  // Back to off, for the other project and the next run
  await on.click();
  await section.getByRole("combobox", { name: "Day" }).click();
  await page.getByRole("option", { name: "Sunday" }).click();
  await section.getByRole("button", { name: "Save weekly review" }).click();
  await expect(section.getByText("Not saved yet")).toHaveCount(0);
});

test("the Dashboard shows the last one, closed until opened", async ({ page }, info) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await seedCourse(page, `${info.project.name === "phone" ? "P" : "D"}2690`);
  const body = encrypt(JSON.stringify({ sentences: "The Essay for CS2010 is due on Thu 21 Jan. You missed one Lecture.", sections: [{ title: "Last week", lines: ["Missed: CS2010 Lecture on Tue 12 Jan"] }, { title: "Next 7 days", lines: ["Assignment: CS2010 · Essay, Thu 21 Jan, 16:30"] }] }), Buffer.from("e2e-key-e2e-key-e2e-key-e2e-key!"));
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  try {
    await pool.query('update "user" set weekly_on = true');
    await pool.query("insert into weekly_review (student_id, semester_id, day, body_enc) select student_id, id, (now() at time zone 'Asia/Colombo')::date, $1 from semester where is_current on conflict (student_id, day) do nothing", [body]);
    await page.reload();
    const card = page.locator("details", { hasText: "Weekly review" });
    await expect(card.getByText("You missed one Lecture.")).toBeHidden();
    await card.getByText(/^Weekly review · /).click();
    await expect(card.getByText("You missed one Lecture.")).toBeVisible();
    await expect(card.getByRole("region", { name: "Next 7 days" }).getByRole("listitem")).toHaveText(["Assignment: CS2010 · Essay, Thu 21 Jan, 16:30"]);
    expect(await auditLayout(page, info.project.name === "phone" ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, h1Count: 1 });
    await page.screenshot({ path: info.outputPath("card.png") });
  } finally {
    await pool.query('update "user" set weekly_on = false');
    await pool.query("delete from weekly_review");
    await pool.end();
  }
});
