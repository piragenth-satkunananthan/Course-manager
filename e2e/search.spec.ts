// Search (#56) at phone and desktop sizes: a word from a Note's text finds the Note; a Submitted Assignment opens the
// Submitted list scrolled to its row; an Exam on an archived Course opens the Course page.
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedCourse, signIn } from "./helpers";

test("search finds Notes, Assignments and Exams and opens each in its place", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const me = ownStudent(`search-${info.project.name}`);
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, phone ? "SRP" : "SRD");
  const H = { origin: new URL(page.url()).origin };
  const post = async (url: string, data: object) => (await page.request.post(url, { headers: H, data })).json();
  // Enough Assignments that the Submitted one is below the fold.
  for (let i = 1; i <= 12; i++) await post("/api/v1/assignments", { courseId, title: `Filler ${i}`, dueDate: shift(i) });
  const lab = await post("/api/v1/assignments", { courseId, title: "Lab zebra", dueDate: shift(-1) });
  await page.request.put(`/api/v1/assignments/${lab.id}/status`, { headers: H, data: { status: "submitted" } });
  for (let i = 1; i <= 12; i++) {
    const f = await post("/api/v1/assignments", { courseId, title: `Done ${i}`, dueDate: shift(-2 - i) });
    await page.request.put(`/api/v1/assignments/${f.id}/status`, { headers: H, data: { status: "submitted" } });
  }
  const note = await post(`/api/v1/courses/${courseId}/notes`, { title: "Week 5" });
  await page.request.patch(`/api/v1/notes/${note.id}`, { headers: H, data: { expectedVersion: 1, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "AVL trees use quokka rotations" }] }] } } });
  const other = (await seedCourse(page, phone ? "SRQ" : "SRE")).courseId;
  await post("/api/v1/exams", { courseId: other, title: "Zebra midterm", date: shift(3) });
  await page.request.post(`/api/v1/courses/${other}/archive`, { headers: H });

  if (phone) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name: "Search", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Search" })).toBeVisible();
  await expect(page.locator("#more-menu")).toBeHidden(); // the More sheet closes once its link opens the page

  await page.getByLabel("Search").fill("quokka");
  await expect(page).toHaveURL(/q=quokka/);
  const notes = page.getByRole("region", { name: /^Notes/ });
  await expect(notes).toContainText("Week 5");
  await expect(notes.locator("mark")).toHaveText("quokka");
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });

  await page.getByLabel("Search").fill("nothingmatches");
  await expect(page.getByText(/^No results for "nothingmatches"\. Search looks at titles and Note text, not inside Attachments\./)).toBeVisible();

  await page.getByLabel("Search").fill("zebra");
  await expect(page.getByRole("region", { name: /^Assignments/ })).toContainText("Lab zebra");
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-search.png`, fullPage: true });
  await page.getByRole("region", { name: /^Assignments/ }).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`status=submitted.*#assignment-${lab.id}`));
  await expect(page.locator(`#assignment-${lab.id}`)).toBeInViewport();

  await page.goBack();
  await expect(page.getByLabel("Search")).toHaveValue("zebra");
  await page.getByRole("region", { name: /^Exams/ }).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/courses/${other}$`));
});
