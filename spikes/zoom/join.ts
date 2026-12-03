// #74 spike, step 1: can a scripted browser join a Zoom meeting through the web client by link, with a name?
// It joins like a normal browser (fake camera and microphone, both muted) and reports each stage it reaches. It does
// NOT try to get past Zoom's CAPTCHA or hide that it is automated: if Zoom blocks it, that is the result.
//   npx tsx spikes/zoom/join.ts "<zoom link>" [--name "Course-manager recorder"] [--headed] [--minutes 5]
// Screenshots go to spikes/zoom/out/ (git-ignored: they show the meeting).
import { mkdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { chromium, type Page } from "@playwright/test";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { name: { type: "string", default: "Course-manager recorder" }, headed: { type: "boolean", default: false }, minutes: { type: "string", default: "5" } } });
const link = positionals[0];
if (!link) throw new Error('usage: join.ts "<zoom link>" [--name …] [--headed] [--minutes 5]');

// https://zoom.us/j/123?pwd=abc  →  https://app.zoom.us/wc/join/123?pwd=abc (the web client, no app download page)
const u = new URL(link);
const id = u.pathname.match(/\/j\/(\d+)/)?.[1];
if (!id) throw new Error("not a Zoom meeting link (expected …/j/<number>)");
const webClient = `https://app.zoom.us/wc/join/${id}${u.search}`;

const out = "spikes/zoom/out";
mkdirSync(out, { recursive: true });
const t0 = Date.now();
const log = (stage: string, extra: object = {}) => console.log(JSON.stringify({ s: Math.round((Date.now() - t0) / 1000), stage, ...extra }));
const shot = (page: Page, name: string) => page.screenshot({ path: `${out}/${name}.png` }).catch(() => {});

const browser = await chromium.launch({ headless: !values.headed, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, permissions: ["camera", "microphone"] });
// Zoom's own replies around joining (status and error codes only; never bodies with tokens).
page.on("response", async (r) => {
  const url = r.url();
  if (!/recaptcha|\/wc\/.*(join|validate|captcha)|\/api\/.*meeting|zoom\.us\/.*(auth|token)/i.test(url) || /\.(js|css|png|svg|woff2?)(\?|$)/.test(url)) return;
  const body = /json/.test(r.headers()["content-type"] ?? "") ? await r.text().catch(() => "") : "";
  const pick = (k: string) => body.match(new RegExp(`"${k}"\\s*:\\s*("[^"]{0,160}"|-?\\w+)`))?.[1];
  const code = ["status", "errorCode", "errorMessage", "message"].map((k) => [k, pick(k)]).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(" ");
  log("zoom reply", { status: r.status(), url: url.replace(/\?.*/, "").slice(0, 100), ...(code ? { code } : {}) });
});
page.on("framenavigated", (f) => f === page.mainFrame() && log("navigated", { url: f.url().replace(/pwd=[^&]+/, "pwd=…") }));

try {
  await page.goto(webClient, { waitUntil: "domcontentloaded" });
  log("web client loaded");
  // The cookie banner: closed with its ✕ (only strictly necessary cookies), as a person would.
  const banner = page.locator("#onetrust-close-btn-container button, button[aria-label='Close']").first();
  if (await banner.isVisible({ timeout: 10_000 }).catch(() => false)) (await banner.click(), log("cookie banner closed"));
  const name = page.locator("#input-for-name, input[aria-label*='name' i]").first();
  const invalid = page.getByText(/meeting link is invalid|invalid meeting id/i).first();
  await Promise.race([name.waitFor({ timeout: 30_000 }), invalid.waitFor({ timeout: 30_000 })]);
  if (await invalid.isVisible()) throw new Error(`Zoom says: ${await invalid.innerText()}`);
  await name.fill(values.name!);
  log("name entered");
  // The passcode field appears only when the link carries none.
  const pass = page.locator("#input-for-pwd");
  if (await pass.isVisible().catch(() => false)) log("needs a passcode the link doesn't carry: stopping");
  await shot(page, "1-before-join");
  await page.getByRole("button", { name: /^join$/i }).click();
  log("join clicked");

  const deadline = Date.now() + Number(values.minutes) * 60_000;
  let last = "";
  while (Date.now() < deadline) {
    const text = (await page.locator("body").innerText().catch(() => "")).slice(0, 4000);
    const state =
      // "Zoom is protected by reCAPTCHA" is the normal footer; a challenge is a visible bframe or a "verify" prompt.
      /verify you are human|i'm not a robot|security check/i.test(text) || (await page.locator("iframe[src*='recaptcha/api2/bframe'], iframe[title*='challenge' i]").filter({ visible: true }).count()) ? "captcha challenge shown"
      : /waiting room|host will let you in|please wait.*host/i.test(text) ? "in waiting room"
      : /meeting has been ended|this meeting has ended|removed you from the meeting/i.test(text) ? "meeting ended or removed"
      : /invalid meeting id|meeting.*not.*exist/i.test(text) ? "invalid meeting"
      : /not started|waiting for the host/i.test(text) ? "waiting for the host to start"
      : (await page.locator("[aria-label*='leave' i], button:has-text('Leave')").count()) ? "in the meeting"
      : "unknown";
    if (state !== last) {
      log(state);
      await shot(page, `2-${state.replace(/\W+/g, "-")}`);
      last = state;
    }
    if (state === "meeting ended or removed" || state === "invalid meeting") break;
    await page.waitForTimeout(3_000);
  }
  log("done", { lastState: last });
} catch (e) {
  log("error", { error: (e as Error).message.split("\n")[0] });
  await shot(page, "error");
} finally {
  await browser.close();
}
