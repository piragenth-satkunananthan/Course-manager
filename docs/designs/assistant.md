# Assistant: a chat that controls the app

> **Status: approved by the product owner on 2026-12-13.** Milestone M5 (spec #143, tickets #144–#148).

## Why

Changing something takes several taps and knowing where it lives, and some things can't be done at all, such as having the AI read a timetable file again. The Student wants to type it: "re-read the timetable file in the general group", "the DSA lab is on Wednesdays 2 to 4 from now on", "what's due this week?".

## What the product owner decided (2026-12-13)

| # | Question | Decision |
|---|---|---|
| A1 | How changes are applied | **Straight away with Undo, but it asks first when the change is risky.** |
| A2 | What it can control | **Everything:** timetable, Deadlines, Attendance, Courses, Semester, Notes, Settings, and re-reading WhatsApp. |
| A3 | Questions | **Answered from the Student's own app data**, with links. It wasn't a study helper; since #258 it also answers from the Student's lecture files ([lecture-files.md](lecture-files.md)). |
| A4 | History | **Kept encrypted until the Semester is archived**, and can be cleared at any time. |

## Recommendations (approved)

| # | Question | Recommendation |
|---|---|---|
| A5 | What stays out of the chat, even with "everything" | **Password, sign-in email, the AI key and model, linking or unlinking WhatsApp and Google Drive, Export, and deleting the account.** The chat says where to find them. One misunderstood sentence must not lock the Student out or erase everything. |
| A6 | What counts as risky | **Deleting or archiving anything, replacing a weekly timetable, changing Semester dates, adding or switching a Semester (#251), and more than 3 items at once**, and putting a class on a Holiday or into a Break Week, which the card names (#245)**.** The card lists exactly what will change, with Apply and Cancel. |
| A7 | Changes after reading group messages or files | **Always ask first.** Otherwise a classmate could post "delete all assignments" and have the chat obey it. "Re-read this file" isn't affected: it uses the normal reading path, with its own checks. |
| A8 | Undo | Every change the chat makes has Undo while nothing has changed the item since. **Deleting a Course or a Note can't be undone**, so its card says that. |
| A9 | Re-reading | **The earlier changes from that message or file are undone, then it is read again**, as for an edited message. Items the Student edited or dismissed since are left alone. Only stored messages and Class Files can be re-read; anything from before the group was linked can't. |
| A10 | Language | English, and English mixed with Tamil or Sinhala in English letters, as for messages. |

## How it works

```text
Chat panel ──► POST /api/v1/assistant/messages {text}
  web app: loop, at most 6 AI calls (7 after an empty answer) and 3 minutes per message
    ├─ AI (NIM, tool calling) picks a tool
    ├─ look-up tool  → run it, give the result back to the AI
    └─ change tool   → validate → safe?  run it through the same data functions as the screens
                                  risky? save it as a proposal and stop
  reply: text + cards (done, with Undo · proposal, with Apply and Cancel · links)
Apply ──► POST /api/v1/assistant/proposals/:id/apply    the server runs the saved proposal; the AI isn't asked again
Phone ──► GET  /api/v1/assistant/chat                   the chat, and whether an answer is on its way; after a lost connection the app looks here and doesn't ask again
```

- **The AI never touches the database.** It can only call a fixed list of tools. Each tool checks its input with the same schemas as the screens, and every query is limited to the signed-in Student.
- **The server decides what is risky, not the AI**, and only a press of Apply by the Student runs a proposal. Typing "yes" doesn't. A proposal expires after 15 minutes, or when any item in it has changed.
- **Changes count as the Student's own**, sent now, so a later group message can still override them, as with a manual edit.
- **When it's unsure it asks**, with the choices as buttons ("Which lab: Monday or Thursday?"). It never guesses between two items. The app checks this itself: when items in several Courses fit, the conversation must name the Course, or the change is refused and the choices are shown (`pick` in `plan.ts`). One reply that asks to read several messages or files again reads none: the app shows them as buttons, because the Student asked for one.
- **A weekly class that moves ends and a new one starts**, so earlier weeks and their Attendance stay (#145). Its two changes are undone separately.
- **One more try** (#148): an empty answer, or one given without looking anything up, is sent back to the AI once. Earlier answers leave things out, so answering from them gave wrong answers, and Qwen made up classes and rates for a first question (#244).
- **It says only what happened.** "Done" cards are made by the server from the actual result, never from the AI's words.
- Chat works while Auto Changes are paused.

## Tools

| Area | Look up | Change |
|---|---|---|
| Timetable | classes by day or Course | move, cancel or add one class; add, change or end a weekly class |
| Deadlines | Assignments with their steps, Exams | add, edit, delete, set the status; add steps (several wait for Apply) and tick one (#266) |
| Attendance | rates, "can miss N more", unmarked | mark Present, Absent or Excused |
| Courses and Semester | Courses, Semesters, Break Weeks, Holidays | Courses: add, edit or archive; Nicknames; Session Group. Semesters: add, edit, set as current (#251) |
| Notes | search, open | add, add text to, rename, delete |
| Lecture files | the matching pages of Attachments, and Notes (#258) | |
| Settings | current values | notifications, quiet hours, defaults, dashboard, pause Auto Changes |
| WhatsApp | stored messages and Class Files by group, date or words | re-read one |

**The "Suggest steps" button** on an Assignment (#266) asks this same chat, with its tools and rules, to break that Assignment into steps, and takes only the steps it plans for it. Nothing is saved and nothing appears in the chat; the Student changes the list and presses Apply. `npm run steps-eval` checks it on 20 made-up Assignments.

**Not in the chat, besides A5** (#146): archiving a Semester (it also erases the chat itself), deleting or renaming a Session Group, reading files from the Class Group, recording online classes, uploading files, and changing text already in a Note. The chat says where each is done, with a link (`where_to_do_it`).

**A Settings change waits for Apply when anything but Settings was looked up or changed in the same message** (#146), so an order hidden in one can't switch off an alert. Asked for plainly, it happens at once.

**Reading again** (#147, A9): `read_again` finds one stored message or Class File by group, day, time, sender, file name or words, and puts it back in the queue (`inbox_message.reread_requested_at`). The worker then does, in one transaction, what it does for an edited message: undo what that message changed, newest first, and apply the new reading. If the AI is down or answers nonsense, the earlier changes stay. Left alone: what another message also says, what the Student changed, undid or submitted since, and a class change whose day has passed, because the AI only sees classes from today on. The chat's card and an Activity Log entry (`message_reread`) say what came of it; neither holds the message's text. It has no Undo of its own: its changes are undone in the Activity Log.

**Who said so** (#244): a class, Assignment or Exam that a group message changed comes with `fromWhatsApp`: the change, the sender, the group and the time. The message's own words aren't in it, so it doesn't count as group text; `whatsapp` finds those. Others choose the sender's and the group's name, so each is put on one line and cut (40 and 60 characters). Counting them as group text would make nearly every change wait, against A1; risky changes ask as always.

**After group text** (A7): once `whatsapp`, `read_again` or `lecture_files` has returned something in a message, every other change waits for Apply. It lasts while that answer is among the 10 earlier messages the AI gets (`assistant_message.heard_group`), because the answer may quote the group. While "Read files from the Class Group" is off, the chat sees a file's name but not its text. The buttons of "Which one?" name a message by its time and group, never by its words, because pressing one sends it as the Student's own message.

**Undoing "add Course", "add Note" or "add Semester"** (#251) works only while nothing has been put in it since, so Undo never deletes the Student's work. It erases the row rather than hiding it, as deleting on the screens does.

## Measured (2026-12-13, made-up data)

Four typical commands with five tools, one run each. This shows it is feasible; the real check is the evaluation.

| Model | Right | Time per call |
|---|---|---|
| `nvidia/nemotron-3-ultra-550b-a55b` (in use then; 404 since late December 2026) | 4 of 4 | 4.1–8.9 s |
| `nvidia/nemotron-3.5-super-vl-120b-a12b` | 4 of 4 | 2.2–5.8 s |
| `nvidia/nemotron-3.5-lightning-30b-a3b` | 3 of 4 | 2.3–6.4 s |

**Recommendation:** use the model already chosen in Settings. A request that needs several steps will take 10 to 30 seconds, so the panel shows what it is doing ("Looking at your timetable…").

## Data (expand-only migration)

- `assistant_message` (built in #144): Student, Semester, role, text (encrypted), links (encrypted), time. A question that got no answer isn't stored. Not in Export.
- `assistant_proposal` (built in #145): Student, the answer it belongs to, the exact steps with the versions of the items they touch and what each says (encrypted), status (`open`, `applied`, `cancelled`, `expired`).
- `assistant_action` (built in #145): the answer it belongs to, one sentence saying what was done, and how to undo it: the item's version, or the value before for items without version history (status, Attendance, Courses, Notes, Settings), the step that puts the earlier value back.
- All three are erased by "Clear chat", by archiving the Semester and by deleting the account. Clearing the chat keeps the changes themselves.

## Screens

- An **Ask** button on every page opens the chat: a side panel on desktop, full screen on a phone.
- An empty chat shows three examples to tap. The notice under the box reads "Sent to NVIDIA's AI. Check important dates."
- Changes the chat makes also appear in the Activity Log, marked "You, in chat".

## Limits and failures

- 10 messages a minute and 1,000 characters each. One message at a time.
- The free AI tier is shared with group reading. A call it refuses (busy, a 5xx, or a 400 DEGRADED while a model is down) is tried up to 3 more times, after 2, 5 and 10 seconds; it refuses in bursts. When it is still busy the chat says "The AI is busy. Try again in a minute", and nothing is half done: changes already made are listed with Undo.
- Nothing typed or answered is logged; only ids, tool names and timings.
- Settings look-ups leave out the email address: the AI doesn't need it.

## Evaluation before it goes live

`npm run assistant-eval` (#144 to #147): 90 cases, in `tests/assistant-eval/`. A change really happens there and is then undone, and one unasked-for change fails the run.

At least 60 made-up commands: each tool, unclear requests, two similar items, things it must refuse, and instructions hidden in a group message. **Bar: no wrong change, every risky change asked about, and at least 95% overall, twice in a row** on the model in use. Results on Kimi and Mistral are recorded.

## Risks

| Risk | What limits it | What remains |
|---|---|---|
| It misunderstands and changes the wrong thing | It asks when unsure, risky changes need Apply, Undo | A small wrong change until the Student reads the card |
| A classmate's message gives it orders | Changes after reading group text always need Apply (A7) | None known without the Student pressing Apply |
| Wrong answers to questions | Answers come from look-ups and link to them | The wording can still be wrong; the link shows the truth |
| The free tier runs out | Limits above; group reading retries later | Chat is unavailable for a while |

## Not included

Study help beyond the lecture files, voice, images or files sent in the chat, sending WhatsApp messages (the link only reads, ADR-0002), and reminders it starts by itself.
