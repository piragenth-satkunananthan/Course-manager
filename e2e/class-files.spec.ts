// Seam: a PDF from the Class Group (M4, #134): its switch in Settings, and its entry in the Activity Log with its
// changes, Open file and Undo all, at phone and desktop sizes, and at 320 px in the dark.
import { expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import { TEST_DATABASE_URL } from "../tests/test-db";
import { auditLayout, openSettings, ownStudent, seedAutoChange, seedCourse, signIn } from "./helpers";

async function start(page: Page, prefix: string) {
  const me = ownStudent(prefix);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  return me;
}

test("reading files is off until the Student turns it on, and says the class must be told first", async ({ page }, info) => {
  const min = info.project.name === "phone" ? 44 : 40;
  const me = await start(page, "cf-switch");
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  await pool.query("insert into wa_session (student_id, status) select id, 'connected' from \"user\" where email = $1 on conflict (student_id) do update set status = 'connected'", [me.email]);
  await pool.end();
  await openSettings(page);
  const toggle = page.getByRole("switch", { name: "Read files from the Class Group" });
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toHaveAccessibleDescription(/^Off\. Tell your class before you turn this on: .*NVIDIA/);
  expect((await auditLayout(page, min)).small).toEqual([]);
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Files from the Class Group will be read", { exact: true })).toBeVisible();
  await expect(toggle).toBeChecked();
  await page.getByRole("region", { name: "WhatsApp" }).screenshot({ path: `test-results/screenshots/${info.project.name}-read-class-files.png` });
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(page.getByRole("switch", { name: "Auto Changes" })).toBeChecked(); // its own switch
});

test("photos are read only in a Class Group that is switched on, and it says who reads them", async ({ page }, info) => {
  const min = info.project.name === "phone" ? 44 : 40;
  const me = await start(page, "cp-switch");
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  const { id } = (await pool.query("update \"user\" set read_class_files = true where email = $1 returning id", [me.email])).rows[0];
  await pool.query("insert into wa_session (student_id, status) values ($1, 'connected') on conflict (student_id) do update set status = 'connected'", [id]);
  const jid = `${Date.now()}${info.workerIndex}@g.us`;
  await pool.query("with s as (insert into semester (student_id, name, start_date, end_date) select $1, 'Photos', current_date, current_date + 90 returning id) insert into wa_group (student_id, wa_jid, subject, linked_semester_id) select $1, $2, 'Batch notices', id from s", [id, jid]);
  await pool.end();
  await openSettings(page);
  const toggle = page.getByRole("switch", { name: "Read photos in Batch notices" });
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toHaveAccessibleDescription(/^Off\. Tell this group before you turn it on: .*Microsoft Azure and NVIDIA/);
  expect((await auditLayout(page, min)).small).toEqual([]);
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Photos in Batch notices will be read", { exact: true })).toBeVisible();
  await page.getByRole("region", { name: "WhatsApp" }).screenshot({ path: `test-results/screenshots/${info.project.name}-read-photos.png` });
  await page.reload();
  await expect(toggle).toBeChecked();
});

test("a file's entry lists its changes, opens the file, and undoes them all", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = await start(page, "cf-entry");
  const { courseId, shift } = await seedCourse(page, "CF2010");
  seedAutoChange(courseId, "Final exam timetable", shift(5), me.email, "file");
  for (const filter of ["", "?filter=changes"]) {
    await page.goto(`/activity${filter}`);
    const entry = page.getByRole("listitem").filter({ hasText: "Read Final exam timetable.pdf: 2 changes, 1 row for other Courses" });
    await expect(entry.getByRole("list", { name: "Changes from Final exam timetable.pdf" }).getByRole("listitem")).toHaveCount(2);
  }
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-class-file.png`, fullPage: true });
  const opened = await page.request.get((await page.getByRole("link", { name: "Open file" }).getAttribute("href"))!);
  expect(opened.headers()["content-type"]).toBe("application/pdf");

  await page.getByRole("button", { name: "Undo all" }).click();
  await page.getByRole("alertdialog", { name: "Undo all 2 changes from this file?" }).getByRole("button", { name: "Undo 2 changes" }).click();
  await expect(page.getByText("Undid 2 changes", { exact: true })).toBeVisible();
  await expect(page.getByText("Undone", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Undo all" })).toHaveCount(0);
  expect(await (await page.request.get("/api/v1/assignments")).json()).toEqual([]);
});

test("Courses named in a file are ticked, named and added in one go (#256)", async ({ page }, info) => {
  const min = info.project.name === "phone" ? 44 : 40;
  const me = await start(page, "cf-courses");
  const { courseId, shift } = await seedCourse(page, "CF2050");
  seedAutoChange(courseId, "Module list", shift(5), me.email, "file"); // names ZZ9999, without its name
  await page.goto("/activity");
  await expect(page.getByText("It names 1 Course you didn't have when it was read.")).toBeVisible();
  await page.getByRole("button", { name: "Add Courses" }).click();
  const dialog = page.getByRole("dialog", { name: "Add Courses from this file" });
  const box = dialog.getByRole("checkbox", { name: "ZZ9999" });
  await expect(box).not.toBeChecked();
  expect((await auditLayout(page, min)).small).toEqual([]);
  await dialog.getByRole("button", { name: "Add Courses" }).click();
  await expect(dialog.getByText("Tick at least one Course")).toBeVisible();
  await box.focus();
  await page.keyboard.press("Space");
  await dialog.getByRole("button", { name: "Add 1 Course" }).click();
  await expect(dialog.getByText("Enter the Course name")).toBeVisible();
  const name = dialog.getByRole("textbox", { name: "Name of ZZ9999" });
  await expect(name).toBeFocused();
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-courses-from-file.png` });
  await name.fill("Software Engineering");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Added 1 Course to .+\. The file is being read again for their classes\.$/)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.goto("/courses");
  await expect(page.getByText("Software Engineering")).toBeVisible();
});

test("an exam timetable from post to Undo all: the Exams change in the app, the posted file opens, and all is as it was (#141)", async ({ page }) => {
  const me = await start(page, "cf-exams");
  const { courseId, shift } = await seedCourse(page, "CF2040");
  const headers = { origin: new URL(page.url()).origin };
  expect((await page.request.post("/api/v1/exams", { headers, data: { courseId, title: "Final exam" } })).status()).toBe(201); // date TBA
  seedAutoChange(courseId, "Exam timetable", shift(5), me.email, "exams");

  const tba = page.getByRole("region", { name: /^Date TBA/ });
  const practical = page.getByText("Practical exam", { exact: true });
  await page.goto("/exams");
  await expect(practical).toBeVisible();
  await expect(page.getByText("Final exam", { exact: true })).toBeVisible();
  await expect(tba).toHaveCount(0);

  await page.goto("/activity");
  const changes = page.getByRole("list", { name: "Changes from Exam timetable.pdf" }).getByRole("listitem");
  await expect(changes).toHaveCount(2);
  await expect(changes.filter({ hasText: "Final exam: date TBA → " })).toContainText("09:00");
  await expect(changes.filter({ hasText: "Practical exam: on " })).toContainText("14:00");
  const opened = await page.request.get((await page.getByRole("link", { name: "Open file" }).getAttribute("href"))!);
  expect(await opened.text()).toContain(`CF2040  Final exam  ${shift(5)}  09:00`); // the file as it was posted

  await page.getByRole("button", { name: "Undo all" }).click();
  await page.getByRole("button", { name: "Undo 2 changes" }).click();
  await expect(page.getByText("Undid 2 changes", { exact: true })).toBeVisible();
  await page.goto("/exams");
  await expect(tba).toContainText("Final exam");
  await expect(practical).toHaveCount(0);
});

test("a weekly timetable replaces the Course's lectures, Undo all brings them back, and the file can be deleted (#137, #138)", async ({ page }, info) => {
  const min = info.project.name === "phone" ? 44 : 40;
  const me = await start(page, "cf-weekly");
  const { courseId, shift } = await seedCourse(page, "CF2030");
  const headers = { origin: new URL(page.url()).origin };
  for (const c of [{ kind: "lecture", weekday: 1 }, { kind: "lab", weekday: 2 }])
    expect((await page.request.post(`/api/v1/courses/${courseId}/class-sessions`, { headers, data: { ...c, startTime: "08:00", endTime: "10:00" } })).status()).toBe(201);
  seedAutoChange(courseId, "Lecture timetable", shift(5), me.email, "timetable");
  const classes = page.getByRole("list", { name: "CF2030 weekly classes" }).getByRole("listitem");
  await page.goto(`/courses/${courseId}`);
  await expect(classes).toHaveCount(3);
  await expect(classes.filter({ hasText: "Monday 08:00–10:00 Lecture" })).toContainText(/until /);
  await expect(classes.filter({ hasText: "Wednesday 13:30–15:30 Lecture" })).toContainText(/from .*Hall B/);
  await expect(classes.filter({ hasText: "Tuesday 08:00–10:00 Lab" })).not.toContainText(/until|from/);

  await page.goto("/activity");
  await expect(page.getByText("Timetable changed", { exact: true })).toHaveCount(2);
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-timetable-file.png`, fullPage: true });
  await page.getByRole("button", { name: "Undo all" }).click();
  await page.getByRole("button", { name: "Undo 2 changes" }).click();
  await expect(page.getByText("Undid 2 changes", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Delete file" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete Lecture timetable.pdf?" });
  expect((await auditLayout(page, min)).small).toEqual([]);
  await dialog.getByRole("button", { name: "Delete file" }).click();
  await expect(page.getByText("File deleted", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open file" })).toHaveCount(0);

  await page.goto(`/courses/${courseId}`);
  await expect(classes).toHaveCount(2);
  await expect(classes.filter({ hasText: "Monday 08:00–10:00 Lecture" })).not.toContainText(/until/);
});

test.describe("320 px, dark", () => {
  test.use({ viewport: { width: 320, height: 800 }, colorScheme: "dark" });
  test("a long file name fits", async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "one run is enough");
    const me = await start(page, "cf-narrow");
    const { courseId, shift } = await seedCourse(page, "CF2020");
    seedAutoChange(courseId, "Faculty_of_Computing_Final_Examination_Timetable_December_2026_corrected", shift(5), me.email, "file"); // no spaces to break at
    await page.goto("/activity");
    await expect(page.getByRole("link", { name: "Open file" })).toBeVisible();
    expect(await auditLayout(page, 44)).toMatchObject({ sidewaysScroll: 0, h1Count: 1, small: [] });
    await page.screenshot({ path: "test-results/screenshots/cf-320-dark.png", fullPage: true });
  });
});
