// Seam: the Assistant's chat in the browser (M5, #144; changes #145), with a fake AI (support/fake-resend.ts).
import { expect, test } from "@playwright/test";
import { auditLayout, ownStudent, seedAutoChange, seedCourse, signIn } from "./helpers";

test("ask with the keyboard, follow the answer's link, come back to the chat, and clear it", async ({ page }, info) => {
  test.setTimeout(60_000); // "busy" is shown only after 3 more tries, 17 s apart in all
  const min = info.project.name === "phone" ? 44 : 40;
  const me = ownStudent("ask");
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, "AS1010");
  await page.request.post("/api/v1/assignments", { headers: { origin: new URL(page.url()).origin }, data: { courseId, title: "Lab report 3", dueDate: shift(2) } });

  const askButton = page.getByRole("button", { name: "Ask", exact: true });
  for (const path of ["/timetable", "/courses", "/settings", "/"]) {
    await page.goto(path);
    await expect(askButton).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
  await askButton.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "Ask" });
  await expect(panel.getByRole("button", { name: "What's due this week?" })).toBeVisible();
  expect((await auditLayout(page, min)).small).toEqual([]);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ask-empty.png` });

  const box = panel.getByRole("textbox", { name: "Your message" });
  await box.fill("what's due?");
  await box.press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Looking at your Deadlines…");
  await expect(panel.getByRole("log")).toContainText(/Answer: Lab report 3 is due /);
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ask.png` });

  await panel.getByRole("link", { name: "Lab report 3" }).click();
  await expect(page).toHaveURL(/\/assignments\?course=.*#assignment-/);
  await expect(panel).toBeHidden();

  // A failure says so and keeps the question, and the history is still there after a reload.
  await page.reload();
  await page.waitForLoadState("networkidle");
  await askButton.click();
  await expect(panel.getByRole("log")).toContainText("Lab report 3 is due");
  await box.fill("busy");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByRole("alert")).toHaveText("The AI is busy. Try again in a minute.", { timeout: 25_000 });
  await expect(box).toHaveValue("busy");

  await panel.getByRole("button", { name: "Clear chat" }).click();
  await page.getByRole("alertdialog", { name: "Clear this chat?" }).getByRole("button", { name: "Clear chat" }).click();
  await expect(page.getByText("Chat cleared", { exact: true })).toBeVisible();
  await expect(panel.getByText("Lab report 3 is due")).toHaveCount(0);
  await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(askButton).toBeFocused();
});

test("change by chat: done with Undo, which one, Apply, and the Activity Log", async ({ page }, info) => {
  const min = info.project.name === "phone" ? 44 : 40;
  const me = ownStudent("ask-change");
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { shift } = await seedCourse(page, "CH1010");
  await page.goto("/assignments");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Ask" });
  const say = async (text: string) => {
    await panel.getByRole("textbox", { name: "Your message" }).fill(text);
    await page.keyboard.press("Enter");
  };

  await say(`add CH1010 Essay 1 due ${shift(2)}`);
  const changes = panel.getByRole("list", { name: "Changes" });
  await expect(changes.last()).toContainText(/Added CH1010 Essay 1, due /);
  await say(`add CH1010 Essay 2 due ${shift(3)}`);
  await expect(changes).toHaveCount(2);
  await say(`add CH1010 Essay 3 due ${shift(3)}`);
  await expect(changes).toHaveCount(3);
  await changes.last().getByRole("button", { name: /^Undo/ }).click();
  await expect(changes.last().getByText("Undone", { exact: true })).toBeVisible();

  await say("delete essay");
  const which = panel.getByRole("list", { name: "Which one?" });
  await expect(which.getByRole("button")).toHaveText(["CH1010 Essay 1", "CH1010 Essay 2"]);
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await which.getByRole("button", { name: "CH1010 Essay 2" }).click();
  const card = panel.getByRole("region", { name: "Waiting for you" });
  await expect(card).toContainText("Nothing has changed yet. Apply this?");
  await expect(card).toContainText("Delete CH1010 Essay 2");
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ask-apply.png` });
  await card.getByRole("button", { name: "Apply" }).click();
  await expect(card).toHaveCount(0);
  await expect(panel.getByRole("textbox", { name: "Your message" })).toBeFocused();
  await expect(changes.last()).toContainText("Deleted CH1010 Essay 2");
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ask-done.png` });
  await page.keyboard.press("Escape");

  // The page behind shows it without a reload, and the Activity Log has all of it.
  await expect(page.getByText("Essay 1").first()).toBeVisible();
  await expect(page.getByText("Essay 2")).toHaveCount(0);
  await page.goto("/activity");
  const log = page.getByRole("list", { name: "Activity" });
  await expect(log.getByText(/You, in chat/)).toHaveCount(4);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ask-activity.png` });
  await log.getByRole("button", { name: "Undo: Deleted CH1010 Essay 2" }).click();
  await expect(page.getByText("Undone: Deleted CH1010 Essay 2")).toBeVisible();
  await page.goto("/assignments");
  await expect(page.getByText("Essay 2").first()).toBeVisible();
});

test("the whole journey: ask, change, Undo, Cancel, Apply, and have a message read again (#148)", async ({ page }, info) => {
  test.slow(); // it waits for the worker twice
  const min = info.project.name === "phone" ? 44 : 40;
  const me = ownStudent("ask-journey");
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId, shift } = await seedCourse(page, "JN1010");
  seedAutoChange(courseId, "Quiz prep", shift(2), me.email); // a group message, read wrongly
  await page.goto("/assignments");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Ask" });
  const say = async (text: string) => {
    await panel.getByRole("textbox", { name: "Your message" }).fill(text);
    await page.keyboard.press("Enter");
  };
  const due = async () => ((await (await page.request.get("/api/v1/assignments")).json()) as { title: string; dueDate: string }[]).map((a) => `${a.title} ${a.dueDate}`).sort();
  expect(await due()).toEqual([`Quiz prep ${shift(2)}`]);

  await say("what's due?");
  await expect(panel.getByRole("log")).toContainText(/Quiz prep is due /);
  const changes = panel.getByRole("list", { name: "Changes" });
  await say(`add JN1010 Poster due ${shift(4)}`);
  await expect(changes).toHaveCount(1);
  await changes.getByRole("button", { name: /^Undo/ }).click();
  await expect(changes.getByText("Undone", { exact: true })).toBeVisible();
  await say(`add JN1010 Slides due ${shift(4)}`);
  await expect(changes).toHaveCount(2);

  const card = panel.getByRole("region", { name: "Waiting for you" });
  await say("delete slides");
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByRole("region", { name: "Not applied" })).toContainText("Cancelled: nothing was changed");
  expect(await due()).toEqual([`Quiz prep ${shift(2)}`, `Slides ${shift(4)}`]);
  await say("delete slides");
  await card.getByRole("button", { name: "Apply" }).click();
  await expect(changes.last()).toContainText("Deleted JN1010 Slides");

  await say("read quiz prep again");
  await expect(changes.last()).toContainText(/Reading the message of .* in Course group again/);
  await expect(changes.last().getByRole("status")).toBeVisible();
  seedAutoChange(courseId, "Quiz prep", shift(5), me.email, "again");
  await expect(changes.last().getByRole("status")).toContainText("Read again: 1 earlier change undone, 1 change made.", { timeout: 20_000 }); // the panel looks every 10 s
  expect(await auditLayout(page, min)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ask-again.png` });
  expect(await due()).toEqual([`Quiz prep ${shift(5)}`]);

  await changes.last().getByRole("link", { name: "See the Activity Log" }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole("list", { name: "Activity" })).toContainText(/Read again: 1 earlier change undone/);
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-ask-again-activity.png` });
});

test.describe("320 px, dark", () => {
  test.use({ viewport: { width: 320, height: 640 }, colorScheme: "dark" });
  test("the chat fills the screen and nothing is cut off", async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "one run is enough");
    const me = ownStudent("ask-narrow");
    await signIn(page, me.password, me.email);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Ask" });
    await panel.getByRole("button", { name: "How many more classes can I miss?" }).click();
    await expect(panel.getByRole("log")).toContainText("Nothing is due.");
    expect(await auditLayout(page, 44)).toMatchObject({ sidewaysScroll: 0, small: [] });
    expect((await panel.boundingBox())!.width).toBe(320);
    await page.screenshot({ path: "test-results/screenshots/ask-320-dark.png" });
  });
});
