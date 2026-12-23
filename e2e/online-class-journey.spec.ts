// Seam: an online class from its Zoom link to its recording (#130), at phone and desktop sizes: the Student adds the link
// in the app, a fake recorder with its own token reports on the class and uploads to a fake Google Drive, and the class
// shows "Recording". Then the recorded screens, and those of a class that wasn't recorded and an almost full Google Drive
// (#129), at 320 px and at 640 px (a 1280 px window at 200% zoom), light and dark.
import { createHash, randomBytes } from "node:crypto";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { Pool } from "pg";
import { GOOGLE_PORT } from "../playwright.config";
import { instantToLocal, weekdayOf } from "../src/server/domain/time";
import { startFakeGoogle } from "../tests/fake-google";
import { TEST_DATABASE_URL } from "../tests/test-db";
import { auditLayout, openSettings, ownStudent, seedCourse, signIn } from "./helpers";

const LINK = "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1"; // made up
const TOKEN = randomBytes(32).toString("hex");
const VIDEO = "video bytes";

let google: Awaited<ReturnType<typeof startFakeGoogle>>;
test.beforeAll(async () => {
  google = await startFakeGoogle(GOOGLE_PORT);
});
test.afterAll(() => google.close());

test.beforeEach(async () => {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  // One recorder takes one class at a time, so a class left half recorded by a failed try would hold up this one.
  await pool.query("delete from online_class");
  await pool.query("insert into recorder_token (token_hash) values ($1) on conflict do nothing", [createHash("sha256").update(TOKEN).digest("hex")]);
  await pool.end();
});

/** A class starting in 5 minutes, inside the recorder's 15. Near midnight it's tomorrow's, or ends at 23:59, as a class can't run past midnight. */
function soon() {
  const inMinutes = (m: number) => instantToLocal(new Date(Date.now() + m * 60_000));
  const start = inMinutes(5).time === "23:59" ? inMinutes(6) : inMinutes(5);
  const end = inMinutes(65);
  return { date: start.date, startTime: start.time, endTime: end.date === start.date ? end.time : "23:59" };
}

/** A new Student with Google Drive connected and one weekly lecture starting soon, on a Course with recording on. */
async function studentWithClass(page: Page, code: string) {
  const me = ownStudent(`journey-${code}`.toLowerCase());
  await signIn(page, me.password, me.email);
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  const { courseId } = await seedCourse(page, code);
  const H = { origin: new URL(page.url()).origin };
  expect((await page.request.patch(`/api/v1/courses/${courseId}`, { headers: H, data: { recordOnline: true } })).status()).toBe(200);
  const cls = soon();
  const added = await page.request.post(`/api/v1/courses/${courseId}/class-sessions`, { headers: H, data: { kind: "lecture", weekday: weekdayOf(cls.date), startTime: cls.startTime, endTime: cls.endTime } });
  expect(added.ok()).toBe(true);

  // Google's consent screen is skipped: the fake Google gives the code it would send the browser back with.
  const toGoogle = await page.request.get("/api/v1/google-drive/connect", { maxRedirects: 0 });
  const asked = new URL(toGoogle.headers().location!).searchParams;
  const back = new URLSearchParams({ code: google.issueCode(asked.get("code_challenge")!), state: asked.get("state")! });
  await page.goto(`/api/v1/google-drive/callback?${back}`);
  await expect(page.getByText("Google Drive connected", { exact: true })).toBeVisible();
  return { courseId, H, cls, classSessionId: (await added.json()).id as string };
}

const headers = { authorization: `Bearer ${TOKEN}` };
/** The recorder takes the class. Returns how it reports on it. */
async function take(request: APIRequestContext, code: string) {
  const next = await request.get("/api/recorder/next", { headers });
  expect(next.status()).toBe(200);
  const given = await next.json();
  expect(given).toMatchObject({ link: LINK, courseCode: code, kind: "lecture", joinAs: "Student (recorder)" });
  const report = async (data: object) => expect((await request.post(`/api/recorder/${given.id}/status`, { headers, data })).status()).toBe(204);
  return { id: given.id as string, report };
}

/** What the recorder does (ADR-0008), with only its own token: takes the class, reports, uploads to Drive, says it's done. */
async function record(request: APIRequestContext, code: string, beforeDone = async () => {}) {
  const { id, report } = await take(request, code);
  for (const status of ["waiting_room", "recording", "uploading"]) await report({ status });
  const upload = await request.post(`/api/recorder/${id}/upload`, { headers, data: { name: `${code} lecture.mp4`, sizeBytes: VIDEO.length, mimeType: "video/mp4" } });
  expect(upload.status()).toBe(200);
  const put = await fetch((await upload.json()).uploadUrl, { method: "PUT", headers: { "content-range": `bytes 0-${VIDEO.length - 1}/${VIDEO.length}` }, body: VIDEO });
  const file = (await put.json()) as { id: string };
  await beforeDone();
  await report({ status: "done", driveFileId: file.id, durationSeconds: 6720 });
  return new RegExp(`^https://drive\\.google\\.com/file/d/${file.id}/`);
}

const row = (page: Page, code: string) => page.getByRole("region", { name: /^Classes on/ }).getByRole("listitem").filter({ hasText: `${code} Lecture` });

test("a class's Zoom link is given to the recorder, and the class then shows its Recording in Drive", async ({ page, request }, info) => {
  const phone = info.project.name === "phone";
  const code = phone ? "OJP" : "OJD";
  const { cls } = await studentWithClass(page, code);
  const day = `/timetable?date=${cls.date}`;
  const sheet = page.getByRole("dialog");
  const recording = page.getByRole("link", { name: /^Recording/ });

  await page.goto(day);
  await row(page, code).getByRole("button").first().click();
  await sheet.getByRole("button", { name: "Add link" }).click();
  await sheet.getByRole("textbox", { name: "Zoom link" }).fill(LINK);
  await sheet.getByRole("button", { name: "Save link" }).click();
  await expect(page.getByText("Link saved")).toBeVisible();
  // Scheduled: the class is marked Online, and its sheet has the link.
  await expect(row(page, code).getByText("Online", { exact: true })).toBeVisible();
  await row(page, code).getByRole("button").first().click();
  await expect(sheet.getByRole("link", { name: /^Zoom/ })).toHaveAttribute("href", LINK);

  const inDrive = await record(request, code, async () => {
    await page.goto(day);
    await expect(row(page, code).getByText("Online", { exact: true })).toBeVisible();
    await expect(recording).toHaveCount(0); // not before the file is in Drive
  });

  await page.goto(day);
  await expect(row(page, code).getByRole("link", { name: /^Recording/ })).toHaveAttribute("href", inDrive);
  expect(await auditLayout(page, phone ? 44 : 40)).toMatchObject({ sidewaysScroll: 0, small: [] });
  await page.screenshot({ path: `test-results/screenshots/${info.project.name}-recorded-class.png`, fullPage: true });
  await row(page, code).getByRole("button").first().click();
  await expect(sheet.getByRole("link", { name: /^Recording/ })).toHaveAttribute("href", inDrive);
  await expect(sheet.getByRole("button", { name: "Change link" })).toHaveCount(0);

  await page.goto("/activity");
  await expect(page.getByRole("link", { name: `Recorded ${code} lecture (1 h 52 min) to Drive` })).toHaveAttribute("href", inDrive);
});

// The link's own screens are in online-links-narrow.spec.ts.
for (const width of [320, 640]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width} px, ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 800 }, colorScheme });
      test("a recorded class, its Activity Log entry and Settings → Online classes fit", async ({ page, request }, info) => {
        test.skip(info.project.name !== "phone", "one run per width is enough");
        const code = `OJ${width}${colorScheme === "dark" ? "D" : "L"}`;
        const { courseId, H, cls, classSessionId } = await studentWithClass(page, code);
        const fits = async (what: string) => {
          expect(await auditLayout(page, 44), `${what} at ${width}px`).toMatchObject({ sidewaysScroll: 0, small: [] });
          await page.screenshot({ path: `test-results/screenshots/online-${width}-${colorScheme}-${what.replaceAll(" ", "-")}.png`, fullPage: true });
        };
        expect((await page.request.put("/api/v1/online-classes", { headers: H, data: { courseId, classSessionId, ...cls, every: false, link: LINK } })).status()).toBe(204);
        await record(request, code);

        await page.goto(`/timetable?date=${cls.date}`);
        await expect(row(page, code).getByRole("link", { name: /^Recording/ })).toBeVisible();
        await fits("recorded class");
        await row(page, code).getByRole("button").first().click();
        await expect(page.getByRole("dialog").getByRole("link", { name: /^Recording/ })).toBeVisible();
        await fits("recorded class sheet");

        await page.goto("/activity");
        await expect(page.getByRole("link", { name: `Recorded ${code} lecture` })).toBeVisible();
        await fits("activity log");

        await openSettings(page, "#online-classes");
        const toggle = page.getByRole("region", { name: "Online classes" }).getByRole("switch", { name: `${code} Data Structures` });
        await expect(toggle).toBeChecked();
        await fits("settings");
        await toggle.click(); // off, then on again: the question about the class agreeing
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        await fits("consent dialog");
      });

      test("a class that wasn't recorded, its Activity Log entry and an almost full Google Drive fit", async ({ page, request }, info) => {
        test.skip(info.project.name !== "phone", "one run per width is enough");
        const code = `OF${width}${colorScheme === "dark" ? "D" : "L"}`;
        const { courseId, H, cls, classSessionId } = await studentWithClass(page, code);
        const fits = async (what: string) => {
          expect(await auditLayout(page, 44), `${what} at ${width}px`).toMatchObject({ sidewaysScroll: 0, small: [] });
          await page.screenshot({ path: `test-results/screenshots/online-${width}-${colorScheme}-${what.replaceAll(" ", "-")}.png`, fullPage: true });
        };
        expect((await page.request.put("/api/v1/online-classes", { headers: H, data: { courseId, classSessionId, ...cls, every: false, link: LINK } })).status()).toBe(204);
        const { report } = await take(request, code);
        await report({ status: "waiting_room" });
        await report({ status: "failed", error: "not let in from the waiting room" });
        const pool = new Pool({ connectionString: TEST_DATABASE_URL });
        await pool.query("update google_drive_link set almost_full_at = now() where student_id = (select student_id from course where id = $1)", [courseId]);
        await pool.end();
        const why = "Not recorded: not let in from the waiting room";

        await page.goto(`/timetable?date=${cls.date}`);
        await expect(row(page, code).getByText(why)).toBeVisible();
        await fits("class not recorded");
        await row(page, code).getByRole("button").first().click();
        await expect(page.getByRole("dialog").getByText(why)).toBeVisible();
        await expect(page.getByRole("dialog").getByRole("button", { name: "Change link" })).toHaveCount(0);
        await fits("class not recorded sheet");

        await page.goto("/activity");
        await expect(page.getByText(new RegExp(`^Couldn't record ${code} lecture on .*: not let in from the waiting room$`))).toBeVisible();
        await fits("activity log not recorded");

        await openSettings(page, "#online-classes");
        await expect(page.getByRole("region", { name: "Online classes" }).getByText(/^Google Drive is almost full/)).toBeVisible();
        await fits("settings drive almost full");
      });
    });
  }
}
