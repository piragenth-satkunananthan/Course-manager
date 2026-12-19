# Class photo test (#139)

Can an image-reading model on the NVIDIA account read a timetable photo or scan well enough to set up a Semester's classes?

Script: `node --env-file=.env --import tsx scripts/photo-eval.ts` ([scripts/photo-eval.ts](../scripts/photo-eval.ts)).

## What was tested

One department timetable with 12 weekly sessions, in two forms: a clean scan (PNG) and a phone-like photo of it (JPEG). The images and their right answers stay on the laptop in `$AI_EVAL_DIR/photos` and are never committed: this repository is public.

## Method

- The right answers (course code, weekday, start, end and location of each session) were written by hand in `answers.json` before any model ran.
- Each image goes to each model as a `data:` URL on NVIDIA's OpenAI-compatible `/chat/completions`, temperature 0, with a prompt asking for JSON: the course code as printed without spaces, weekday (1 = Monday), start and end in 24-hour time, location. Consecutive 1-hour slots of one course are merged; afternoon times like 1.30 mean 13:30.
- Each answer is scored against the right answers: **exact** (code, weekday, start and end right), **wrong time** (right code and weekday, wrong time), **missing**, **invented** (no session with that code on that weekday). Locations are reported but not required.
- **Pass**: in two runs on every image, every session exact and none invented.
- Calls are retried on 429, 5xx and "DEGRADED" (4 more tries, waits of 20 to 80 s); each call may take up to 600 s.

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
| moonshotai/kimi-k3.1-pro | no answer within 280 s even to a one-line text question; every image call ended in 504 Gateway Timeout after about 303 s |

## Results

Run of 2026-12-19, about 21:58 to 22:42 (Colombo):

| Model | Exact | Wrong time | Missing | Invented | Seconds per call | Limits seen | Verdict |
|---|---|---|---|---|---|---|---|
| nvidia/nemotron-3.5-super-vl-120b-a12b | - | - | - | - | - (refused in about 2 s) | 503 on all 4 calls × 5 tries | not measured |
| nvidia/nemotron-3-nano-omni-30b-a3b-reasoning | - | - | - | - | - | 503 on all 4 calls × 5 tries | not measured |
| qwen/qwen4-35b-a3b | - | - | - | - | - | 503 on all 4 calls × 5 tries | not measured |
| google/gemma-3-12b-it, gemma-3-4b-it, cosmos-reason2-8b | - | - | - | - | - | 404 | not available |
| moonshotai/kimi-k3.1-pro | - | - | - | - | about 303, then 504 | 504 on 5 of 5 tries | not measured |

No 429 (rate limit) was seen. NVIDIA's image screening was down for the whole run: a 1-pixel test image got the same 503 every 2 minutes from 22:12 to 22:41, while text calls to the same models answered at once. So no model has read the timetable yet; the test is to run again once image calls are accepted.

## What is left

- Run the script again when NVIDIA accepts images, and fill in the table.
- Even with a pass here, #139 needs about 15 real timetable photos or scans from the product owner, each with its right answers written by hand first, before it can pass.
- Most promising: nvidia/nemotron-3.5-super-vl-120b-a12b, the account's one large model built for images (qwen/qwen4-35b-a3b also takes images). The test has to show it.
