# Class photo test (#139)

Can an image-reading model on the NVIDIA account read a timetable photo or scan well enough to set up a Semester's classes?

Scripts: `node --import tsx scripts/photo-fixtures.ts` makes the made-up images ([scripts/photo-fixtures.ts](../scripts/photo-fixtures.ts)); `node --env-file=.env --import tsx scripts/photo-eval.ts` runs the test ([scripts/photo-eval.ts](../scripts/photo-eval.ts)). `--models a,b` and `--images prefix,…` narrow a run; `--probe` sends one tiny image to each model and prints the status, to tell when NVIDIA takes images again.

## What is tested

Real photos are optional (product owner, 2026-12-19); any real ones sent later are added to the set. The images and their right answers stay on the laptop in `$AI_EVAL_DIR/photos` and are never committed: this repository is public.

- **One real timetable**, 12 weekly sessions: a clean scan (PNG) and a phone-like photo of it (JPEG). Its right answers were written by hand.
- **Made-up images** from `photo-fixtures.ts`. Course codes (like KLM2041), subjects, rooms and dates are invented. Each image is drawn from one data object, and the same object is written to `answers.json` as its right answers, so the answers exist before any model runs.

| Key | Kind | Items | What it checks |
|---|---|---|---|
| `grid-rows` | weekly timetable, days as rows and hours as columns, a lunch column, 24-hour times | 9 sessions | a layout turned the other way; multi-hour cells; course and room in one cell |
| `exam-list` | final exam list over three weeks of January 2027: date (`11-Jan-2027`), day, time, code, subject, hall | 10 dated | dates with a month name; `9.00 a.m. - 12.00 noon` and `1.30 p.m. - 4.30 p.m.` times |
| `exam-list-dmy` | repeat exam list with `dd/mm/yyyy` dates, the year in its heading | 8 dated | day-first dates: 5 of them (like `05/02/2027`) give a different real date if read month first |
| `notice-hand` | handwritten-style notice (Z003 script font, tilted, lined paper): a CA test, a lab report deadline, a moved lecture | 3 dated | script handwriting; items with a subject but no code; a deadline with one time; the year only in the heading |
| `screenshot` | dark-mode phone screenshot (1080 × 2340, status bar) of a chat message | 4 dated | `d/m` dates without a year, the year only in the chat's date chip; `11.59pm`, `7.00am` |
| `screen-photo` | the exam list photographed off a laptop screen: perspective skew, glare, moire, noise, blur, JPEG | 10 dated | a hard photo of a printed list |
| `grid-rows-wa`, `exam-list-wa` | WhatsApp-style copies: longest side 1600 px, JPEG quality 55, slight sharpening | 9, 10 | the compression an image gets when it is forwarded |

## Method

- Each image goes to each model as a `data:` URL on NVIDIA's OpenAI-compatible `/chat/completions`, temperature 0. Every image gets the same prompt, since the app would not know in advance what a picture holds. It asks for JSON `{"sessions": [...], "dated": [...]}`:
  - sessions (weekly classes): the course code as printed without spaces, weekday (1 = Monday), start and end in 24-hour time, location. Consecutive 1-hour slots of one course are merged.
  - dated (exams, tests, deadlines, moved classes): code (or "" if none is printed), title, date as `YYYY-MM-DD`, start and end, location. **Dates written d/m/y are day first** (`05/02/2027` is 5 February). If the year is not printed with the date, the year printed elsewhere in the image is used, else 2027. A time that is not printed is "".
  - Afternoon times like 1.30 mean 13:30; only what is printed is listed, never a guess.
- The answer is scored against the right answers, sessions and dated items alike: **exact** (sessions: code, weekday, start and end; dated: code, date, start and end), **wrong time** (a session with the right code and weekday but another time), **wrong date** (a dated item with the right code but another date or time: the dangerous kind, since a student would turn up on the wrong day), **missing**, **invented** (nothing of that code on that day). A dated item printed without a code is matched by its title: the letters and digits of the expected subject must appear in the answer's title. Locations are reported but not required.
- An image is scored against the `answers.json` key its name starts with; when two keys match (`exam-list` and `exam-list-dmy`), the longest wins.
- **Pass**: in two runs on every image, every item exact and nothing wrong or invented. The table has a row per image and run, and a total per model.
- Calls are retried on 429, 5xx and "DEGRADED" (4 more tries, waits of 20 to 80 s); each call may take up to 600 s.
- Assert-based self-checks of the scoring (sessions and dated items) and of the longest-key match run on every start.

## Models

`/models` on 2026-12-19 lists 33 models for the key. Tried: every chat model that might take an image.

| Model | What happened |
|---|---|
| nvidia/nemotron-3.5-super-vl-120b-a12b | answers text; every image request 503 "content safety screening is temporarily unavailable" |
| nvidia/nemotron-3-nano-omni-30b-a3b-reasoning | every image request 503, as above |
| qwen/qwen4-35b-a3b | answers text; every image request 503, as above (so it does take images) |
| google/gemma-3-12b-it | 404 "Function not found for account": listed, but not callable by this key even for text |
| google/gemma-3-4b-it | 404, as above |
| nvidia/cosmos-reason2-8b | 404, as above |
| moonshotai/kimi-k3.1-pro | no answer within 280 s even to a one-line text question; its first image call got 504 Gateway Timeout after about 303 s on all 5 tries, and the run was stopped there |

## Results

First run, the real timetable only (2 images), 2026-12-19, about 21:58 to 22:42 (Colombo):

| Model | Exact | Wrong time | Missing | Invented | Seconds per call | Limits seen | Verdict |
|---|---|---|---|---|---|---|---|
| nvidia/nemotron-3.5-super-vl-120b-a12b | - | - | - | - | - (refused in about 2 s) | 503 on all 4 calls × 5 tries | not measured |
| nvidia/nemotron-3-nano-omni-30b-a3b-reasoning | - | - | - | - | - | 503 on all 4 calls × 5 tries | not measured |
| qwen/qwen4-35b-a3b | - | - | - | - | - | 503 on all 4 calls × 5 tries | not measured |
| google/gemma-3-12b-it, gemma-3-4b-it, cosmos-reason2-8b | - | - | - | - | - | 404 | not available |
| moonshotai/kimi-k3.1-pro | - | - | - | - | about 303, then 504 | 504 on 5 of 5 tries | not measured |

No 429 (rate limit) was seen. NVIDIA's image screening was down for the whole run: a 1-pixel test image got the same 503 every 2 minutes from 22:12 to 22:41, while text calls to the same models answered at once. So no model has read the timetable yet; the test is to run again once image calls are accepted.

## Probe, 2026-12-20 00:34 (Colombo)

`--probe` with the 32 × 32 test image: nemotron-3.5-super-vl, nemotron-3-nano-omni and qwen4 still 503 "content safety screening is temporarily unavailable"; Gemma 3 and cosmos-reason2 404; Kimi K3.1 Pro 504 after 303 s. So the full run with the made-up images waits for NVIDIA.

## Limits

- Real-world glare, angles, shadows and creases are only simulated (`screen-photo`, the real timetable's photo-like copy). A real phone photo may be harder.
- The made-up images are drawn by a browser, so their print is cleaner than most scans.

## What is left

- When `--probe` shows 200 for a model, run the full test and fill in the table.
- Most promising: nvidia/nemotron-3.5-super-vl-120b-a12b, the account's one large model built for images (qwen/qwen4-35b-a3b also takes images). The test has to show it.

## Azure's text reader, 2026-12-25

NVIDIA still refused every image, so the picture step was tried elsewhere: Azure Document Intelligence (`prebuilt-layout`, API 2024-11-30, Markdown output, free plan, Central India) turned each picture into text, and the app's AI models got that text with the same prompt and scoring. Only the 8 made-up pictures were sent, never the real timetable. Each was read twice.

| Model | Dated pictures (6 pictures, 45 items, two runs) | Weekly grids (`grid-rows`, `grid-rows-wa`) | Seconds a picture |
|---|---|---|---|
| nvidia/nemotron-3.5-super-vl-120b-a12b | **90/90**, nothing wrong or invented | no usable answer in 4 tries: 12,000 tokens used up | 15 to 47 |
| qwen/qwen4-35b-a3b | **90/90**, nothing wrong or invented | one try: 6/9, 2 wrong times, 1 missing | 15 to 45 (up to 246 earlier that evening) |
| moonshotai/kimi-k3.1-pro | not measured: 504 on 5 of 5 tries | - | - |

The words of the weekly grids were read, but merged cells came back under the wrong hour. So the full test isn't passed: only dated pictures are good enough.

Tesseract 5.5.5, which could run on the server, used 41 to 86 MB a picture. It read the printed lists and the notice, but found none of the 4 items in the dark screenshot, and got 3 of 10 codes wrong or missing in the photo of a screen.

**Not measured:** real photos, with real glare, blur and angles. The design that follows from this: [designs/class-photos.md](designs/class-photos.md).
