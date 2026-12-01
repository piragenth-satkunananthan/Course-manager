// Session Groups (#47) at phone and desktop sizes: add Group A and Group B on the Course page, tie a lab to each, pick
// Group B, and Group A's lab is gone from the timetable (the week grid on desktop, the day list on phones).
import { expect, test } from "@playwright/test";
import { auditLayout, seedCourse, signIn } from "./helpers";

test("pick Group B, and Group A's lab is gone from the timetable", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const code = phone ? "SGP" : "SGD";
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  const day = shift(2);
  const weekday = ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

  await page.goto(`/courses/${courseId}`);
  const block = page.getByRole("region", { name: "Session Groups" });
  await expect(block.getByText("No Session Groups. Every class is for everyone.")).toBeVisible();
  for (const name of ["Group A", "Group B"]) {
    await block.getByLabel("Add a Session Group (required)").fill(name);
    await block.getByRole("button", { name: "Add", exact: true }).click();
    await expect(block.getByRole("button", { name: `Rename or delete ${name}` })).toBeVisible();
  }
  const course = await (await page.request.get(`/api/v1/courses/${courseId}`)).json();
  const id = (name: string) => course.sessionGroups.find((g: { name: string }) => g.name === name).id;
  for (const [group, start, end] of [["Group A", "14:00", "16:00"], ["Group B", "16:00", "18:00"]] as const)
    await page.request.post(`/api/v1/courses/${courseId}/class-sessions`, { headers: H, data: { kind: "lab", weekday, startTime: start, endTime: end, sessionGroupId: id(group) } });

  // Pick Group B: only its lab stays.
  await page.reload();
  await block.getByRole("combobox", { name: "Your Session Group" }).click();
  await page.getByRole("option", { name: "Group B" }).click();
  await expect(block.getByRole("combobox", { name: "Your Session Group" })).toHaveText("Group B");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  // #48: Group A's lab stays on the Course page, muted, with "Other Session Group".
  const rows = page.getByRole("list", { name: `${code} weekly classes` }).getByRole("listitem");
  await expect(rows.filter({ hasText: "Group A" })).toContainText("Other Session Group");
  await expect(rows.filter({ hasText: "Group B" })).not.toContainText("Other Session Group");

  if (phone) {
    await page.goto(`/timetable?date=${day}`);
    const labs = page.getByRole("region", { name: /^Classes on/ }).getByRole("listitem").filter({ hasText: `${code} Lab` });
    await expect(labs).toHaveCount(1);
    await expect(labs).toContainText("16:00");
    await expect(labs).toContainText("Group B"); // #48: the session item names the group
  } else {
    await page.goto(`/timetable?view=week&week=${day}`);
    const grid = page.getByRole("region", { name: /^Week of / });
    await expect(grid.getByRole("button", { name: new RegExp(`^${code} Lab, .+, 16:00 to 18:00`) })).toBeVisible();
    await expect(grid.getByRole("button", { name: new RegExp(`^${code} Lab, .+, 14:00 to 16:00`) })).toHaveCount(0);
  }
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-session-groups.png`, fullPage: true });
});
