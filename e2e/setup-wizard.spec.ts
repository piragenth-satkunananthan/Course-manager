// The setup wizard (#63) at phone and desktop sizes: a new account lands on step 1 after sign-in, Next saves the step
// so the next sign-in resumes there, the dashboard offers "Continue setup" without redirecting, Skip setup ends it,
// and Settings → Semesters can start it again for a new Semester.
import { expect, test, type Page } from "@playwright/test";
import { auditLayout, openSettings, ownStudent, signIn } from "./helpers";

const signOut = async (page: Page) => {
  await openSettings(page, "#account");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
};

test("a new Student is walked through setup and can leave it at any step", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`wizard-${info.project.name}`, "wizard long password", true);
  const H = () => ({ origin: new URL(page.url()).origin });
  await signIn(page, me.password, me.email);
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { level: 1, name: "Set up Course-manager" })).toBeVisible();
  if (phone) await expect(page.getByText("Step 1 of 5", { exact: true })).toBeVisible();
  else await expect(page.getByRole("list", { name: "Setup steps" }).locator('[aria-current="step"]')).toContainText("Semester");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });

  // Step 1: the existing Semester form.
  await expect(page.getByRole("button", { name: "Skip for now" })).toBeVisible();
  await page.getByRole("button", { name: "Add Semester" }).click();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
  const shift = (d: number) => new Date(Date.parse(today) + d * 86_400_000).toISOString().slice(0, 10);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name (required)").fill("Year 2 · Sem 2");
  await dialog.getByLabel("Start date (required)").fill(shift(-30));
  await dialog.getByLabel("End date (required)").fill(shift(90));
  await dialog.getByRole("button", { name: "Add Semester" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Next" }).click();

  // Step 2: shows where things go; a Course made here (through the API, as the form is tested elsewhere).
  await expect(page).toHaveURL(/step=2/);
  await expect(page.getByRole("heading", { level: 2, name: /Courses/ })).toBeFocused();
  await expect(page.getByText("Adding to: Year 2 · Sem 2")).toBeVisible();
  const semesterId = (await (await page.request.get("/api/v1/semesters")).json())[0].id;
  const course = await (await page.request.post("/api/v1/courses", { headers: H(), data: { semesterId, code: "WZ1010", name: "Wizardry", colour: "cyan" } })).json();
  await page.reload();
  await page.getByRole("button", { name: "Next" }).click();

  // Step 3: a weekly class, then Next to step 4.
  await expect(page).toHaveURL(/step=3/);
  await page.request.post(`/api/v1/courses/${course.id}/class-sessions`, { headers: H(), data: { kind: "lecture", weekday: 1, startTime: "08:00", endTime: "10:00" } });
  await page.reload();
  const classes = page.getByRole("region", { name: "WZ1010 Wizardry" }); // each box names its Course, and so does its window (#240)
  await classes.getByRole("button", { name: "Add class to WZ1010" }).click();
  await expect(page.getByRole("dialog", { name: "Add weekly class" })).toContainText("WZ1010 Wizardry");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Next" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/step=4/);
  await expect(page.getByRole("button", { name: "Add" })).toBeVisible(); // the Add menu, outlined
  // Everything saved here is listed, an Exam with a date too (#239).
  for (const exam of [{ title: "Potions test", date: shift(20) }, { title: "Charms final" }]) await page.request.post("/api/v1/exams", { headers: H(), data: { courseId: course.id, ...exam } });
  await page.reload();
  const open = page.getByRole("list", { name: "Open Deadlines" });
  await expect(open).toContainText("Potions test");
  await expect(open).toContainText("Charms final");

  // Signing in again resumes at step 4; the dashboard offers to continue and never redirects.
  await signOut(page);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 2, name: /Open Deadlines/ })).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue setup" })).toBeVisible();
  await page.getByRole("link", { name: "Continue setup" }).click();
  await expect(page.getByRole("heading", { level: 2, name: /Open Deadlines/ })).toBeVisible();

  // Skip setup lands on the dashboard, and the next sign-in goes straight there.
  await page.getByRole("button", { name: "Skip setup" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue setup" })).toHaveCount(0);
  await signOut(page);
  // On the page that comes up, without loading it again (#238); and Back doesn't show what was open before.
  await page.getByLabel("Email").fill(me.email);
  await page.getByLabel("Password (required)").fill(me.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await signOut(page);
  await page.goBack();
  await expect(page.getByLabel("Password (required)")).toBeVisible();
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // A new Semester: Settings → Semesters starts it again; the new one is set current and gets a Course.
  await openSettings(page, "#semesters");
  await page.getByRole("button", { name: "Set up a new Semester" }).click();
  await expect(page).toHaveURL(/\/setup\?step=1/);
  await expect(page.getByText("Your Courses go into Year 2 · Sem 2, the current Semester. If you're starting a new one, add it and set it as current first.")).toBeVisible();
  const next = await (await page.request.post("/api/v1/semesters", { headers: H(), data: { name: "Year 3 · Sem 1", startDate: shift(-5), endDate: shift(120) } })).json();
  await page.request.post(`/api/v1/semesters/${next.id}/set-current`, { headers: H() });
  await page.request.post("/api/v1/courses", { headers: H(), data: { semesterId: next.id, code: "WZ3030", name: "Advanced Wizardry", colour: "blue" } });
  await page.goto("/setup?step=5");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Archive your old Semester after its exams.", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.goto("/courses");
  await expect(page.getByRole("list", { name: "Courses" })).toContainText("WZ3030");
});
