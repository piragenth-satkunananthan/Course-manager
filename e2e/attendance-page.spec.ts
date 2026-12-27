// The Attendance page (#52) at phone and desktop sizes: under More, one summary row per Course, and the To mark list
// empties as its classes are marked.
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

test("the To mark list empties as classes are marked", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`attendance-page-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const code = phone ? "APP" : "APD";
  const { courseId, shift } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  for (const d of [shift(-1), shift(0)]) await page.request.post("/api/v1/session-changes", { headers: H, data: { kind: "extra", courseId, sessionKind: "lab", date: d, start: "00:00", end: "00:01" } });

  // Reached from More (the sheet on phones, the sidebar on desktop).
  if (phone) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name: "Attendance" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Attendance" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Attendance by Course" })).toContainText(`${code}`);
  await expect(page.getByText("This assumes you attend every class left.")).toBeVisible();
  const toMark = page.getByRole("region", { name: "Classes to mark" }).getByRole("group", { name: /^Attendance for / });
  await expect(toMark).toHaveCount(2);
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });

  for (const n of [1, 0]) {
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/v1/attendance") && r.request().method() === "PUT"), toMark.first().getByRole("button", { name: "Present" }).click()]);
    await expect(toMark).toHaveCount(n);
  }
  await expect(page.getByText(/^All caught up/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Attendance by Course" })).toContainText("Attendance: 100% · min 80%");

  // All shows the marked ones again, and the filter is in the URL.
  await page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "All" }).click();
  await expect(page).toHaveURL(/show=all/);
  await expect(page.getByRole("region", { name: "Classes so far" }).getByRole("group", { name: /^Attendance for / })).toHaveCount(2);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-attendance-page.png`, fullPage: true });
});
