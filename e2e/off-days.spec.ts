// Break Weeks and Holidays (#44) at phone and desktop sizes: added from Settings → Semesters, summarised on the row,
// and the weekly class is gone from the timetable that day.
import { expect, test } from "@playwright/test";
import { auditLayout, openSettings, seedCourse, signIn } from "./helpers";

test("add a Holiday and a Break Week from Settings, then delete one", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const code = phone ? "OFP" : "OFD";
  const { courseId, shift } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  const holiday = shift(3);
  const weekday = ((new Date(`${holiday}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // ISO weekday
  await page.request.post(`/api/v1/courses/${courseId}/class-sessions`, { headers: H, data: { kind: "lecture", weekday, startTime: "09:00", endTime: "11:00" } });

  await openSettings(page, "#semesters");
  await page.getByRole("button", { name: `Actions for Sem ${code}` }).click();
  await page.getByRole("menuitem", { name: "Break Weeks and Holidays" }).click();
  const dialog = page.getByRole("dialog", { name: "Break Weeks and Holidays" });
  await expect(dialog.getByText("No Break Weeks or Holidays yet.")).toBeVisible();

  await dialog.getByLabel("Date (required)").fill(holiday);
  await dialog.getByLabel("Name").fill("Medin Poya");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByText(/· Holiday · Medin Poya$/)).toBeVisible();

  await dialog.getByRole("combobox", { name: "Kind (required)" }).click();
  await page.getByRole("option", { name: "Break Week" }).click();
  await expect(dialog.getByText("Any day in that week")).toBeVisible();
  await dialog.getByLabel("Date (required)").fill(shift(45)); // far from other tests' days: the month grid labels any Semester's Break Week on the shared Student
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByText(/· Break Week$/)).toBeVisible();
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-off-days.png` });
  // design-system §11: the dialog in dark mode too.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(dialog).toHaveCSS("background-color", "rgb(17, 24, 39)"); // the dark card, #111827
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-off-days-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });

  // A Holiday inside that Break Week is refused, on the Date field.
  await dialog.getByRole("combobox", { name: "Kind (required)" }).click();
  await page.getByRole("option", { name: "Holiday" }).click();
  await dialog.getByLabel("Date (required)").fill(shift(45));
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByText("That day is already in a Break Week").first()).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByText("1 Break Week · 1 Holiday")).toBeVisible();

  // The Holiday is named on the timetable screens (#45): the day list, the week grid (desktop) and the month view.
  await page.goto(`/timetable?date=${holiday}`);
  // "other": the phone run's own class can be on that day (#245).
  await expect(page.getByText(/^Medin Poya \(Holiday\)\. No (other )?classes\.$/)).toBeVisible();
  if (!phone) {
    await page.goto(`/timetable?view=week&week=${holiday}`);
    await expect(page.getByRole("region", { name: /^Week of / }).getByText("Holiday · Medin Poya")).toBeVisible();
  }
  await page.goto(`/calendar?month=${holiday.slice(0, 7)}`);
  const cell = page.getByRole("gridcell").getByRole("button", { name: /, Medin Poya, Holiday/ });
  await expect(cell).toContainText("Holiday");
  await cell.click();
  await expect(page.getByRole("dialog").getByText(/^Medin Poya \(Holiday\)\. No (other )?classes\.$/)).toBeVisible();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-off-day-labels.png` });

  // The weekly class doesn't meet on the Holiday, and comes back once it's deleted.
  const lecture = page.getByRole("region", { name: /^Classes on/ }).getByRole("listitem").filter({ hasText: `${code} Lecture` });
  await page.goto(`/timetable?date=${holiday}`);
  await expect(page.getByRole("region", { name: /^Classes on/ })).toBeVisible();
  await expect(lecture).toHaveCount(0);
  await openSettings(page, "#semesters");
  await page.getByRole("button", { name: `Actions for Sem ${code}` }).click();
  await page.getByRole("menuitem", { name: "Break Weeks and Holidays" }).click();
  await dialog.getByRole("button", { name: "Delete Medin Poya" }).click();
  await expect(dialog.getByText(/· Holiday · Medin Poya$/)).toHaveCount(0);
  await page.goto(`/timetable?date=${holiday}`);
  await expect(lecture).toBeVisible();
});
