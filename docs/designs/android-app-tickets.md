# Android app: the tickets

> **Status: approved by the product owner on 2026-12-23.** Tickets 1 to 9 are open under #75 as #191 to #199, in this order; **the issues are what counts from now on**. 10 to 16 are opened after version 1, once confirmed with the product owner. The spec is `docs/designs/android-app.md` (A1–A11); sign-in is ADR-0009.

| # | Ticket | Version | Blocked by |
|---|---|---|---|
| 1 | Sign in, see Home, tick Submitted (test build over USB) | 1 | nothing (approved; the Zoom work is only waiting for real classes, A2) |
| 2 | A reminder reaches the phone | 1 | 1; your Firebase project |
| 3 | Alerts on the phone, and no silent stop | 1 | 2 |
| 4 | Signed release and updates | 1 | 1; your key, Google account and GitHub environment |
| 5 | Deadlines list, and reading offline | 1 | 1 |
| 6 | Add, edit and delete an Assignment | 1 | 5 |
| 7 | Version 1: a week on the real phone, security review | 1 | 2–6 |
| 8 | Timetable day list, class details and Attendance | 2 | 7 |
| 9 | Activity, Possibly Missed and the Exam form | 2 | 7 |
| 10 | Month, Attendance, Courses | 3 | 8 |
| 11 | Read Notes and open files | 3 | 10 |
| 12 | Search and Ask | 3 | 9, 11 |
| 13 | Change one class | 4 | 8 |
| 14 | Reminder settings | 4 | 7 |
| 15 | Test: can the app edit a Note without losing anything? | 4 | 11 |
| 16 | Write Notes and add Attachments | 4 | 15, if it passes |

**Small (recommended in A1) is tickets 1 to 7**, then 8 and 9. If you choose Full, 8 and 9 come before 7. Tickets 10 to 16 are short on purpose: version 1 may change them, and they are confirmed with you before they start.

**True for every ticket, so not repeated below:**

- Each new screen has tests for loaded, empty, error, dark mode and 200% text, works with TalkBack, and has 48 dp touch targets.
- For each `/api/v1` route the app starts using, an example reply is added, and both test suites check it. After ticket 4 a recorded request is added too.
- An unknown field, status, section or kind is skipped or shown as text, never a crash.
- Dates are Asia/Colombo whatever the phone's time zone; the words are those of `GLOSSARY.md`.
- No secrets, real names, messages or ids in the repository: it is public. The one exception is Firebase's settings file, if A11 is a yes.

---

## 1. Sign in, see Home, tick Submitted (test build over USB)

**What to build:** the Student opens a test build on their own phone, signs in with their normal password, sees their real dashboard and ticks an Assignment Submitted. It proves sign-in (ADR-0009) and the build. It needs no Google account, signing key or Firebase.

The test build has its own name (ending in `.test`), so the final name isn't used on any phone before it is registered (ticket 4).

- [ ] Gate: the spec and ADR-0009 are approved, and the spec's *Changes to the approved documents* are made
- [ ] `android/` builds in its own CI workflow with pinned versions, Java 21 and SDK 37; it runs only when `android/` or the shared example files change, and has no secrets
- [ ] `android/` is in `.dockerignore`; `.gitignore` covers keystores, `local.properties` and build output
- [ ] Server integration tests, signing in the way the app does: a write with the cookie and our `Origin` works; a wrong or missing `Origin` is 403; an ended session is 401. **No change to `auth.ts` or the write check**
- [ ] A wrong password, too many tries (429) and no connection each get their own plain message. Password managers work. "Forgot password?" opens the website
- [ ] The session is encrypted with a Keystore key and kept in the no-backup folder; an unreadable one leads to Sign in, not a crash. All app data is left out of cloud backup and phone-to-phone transfer
- [ ] A test proves the session is never sent to another host
- [ ] Any 401 erases the session and shows Sign in; Sign out ends the session on the server too
- [ ] Home shows `GET /dashboard` in the Student's section order, with banners. The Submitted tick goes back with a message if the server doesn't agree
- [ ] Light and dark follow the phone; a test checks the Kotlin colours for contrast against the same pairs as the website
- [ ] **On the product owner's phone:** it signs in to the real site and shows the real dashboard; changing the password on the website signs the phone out

---

## 2. A reminder reaches the phone

**What to build:** a Final Reminder arrives on the phone even when the app is closed, with Mark submitted. The email stays exactly as it is. Spec: *Phone reminders*, *What the server needs*, A3, A4, A11.

Includes a migration that only adds tables, and a new secret in the server's `.env` (a named production step).

- [ ] At the start, Firebase's new message format is checked again; it is used only if it is no longer a preview
- [ ] The migration adds `phone` and `phone_message`. Each reminder is claimed once per phone, kind, Deadline and due time. If a retry does send a second copy, it replaces the first on the phone without a sound
- [ ] The worker sends the Final Reminder and the second reminder by the same rules as the emails: lead time, quiet hours, moved Deadline, nothing once Submitted (integration tests with a fake Firebase and an injected clock). Messages are high priority, so they reach a sleeping phone, and expire at the due time
- [ ] **The notification is shown at once from what the message holds, with no network call first.** Test: with our server unreachable, the title still appears
- [ ] A Deadline that a group message added while the app was closed is reminded with its title
- [ ] **What Google gets has no readable title, Course, place or id** (a test reads the whole request). Nothing of it is logged but ids. The phone's message key is made in the app, sent only to our server, and stored encrypted on both sides
- [ ] A message that can't be decrypted shows "You have a reminder. Open the app."
- [ ] **An Assignment** shows its due time and Mark submitted, which opens the app; "Submitted" shows only after the server agrees. **An Exam** shows its time and place and has no button. Tapping either opens the item
- [ ] The notification is marked private, with a public version that has no title or Course (test). The real lock screen is checked on the phone
- [ ] Email and phone are independent: with Resend down the phone still gets it, and with Firebase down the email still goes. A failed send is tried again until the due time
- [ ] After the first sign-in the app explains why, then asks to allow notifications; App settings has the switch
- [ ] The app gives the server its address and key after every sign-in, whenever Firebase gives a new address, and each time it opens. Test: change the password, sign in again, and the next reminder arrives
- [ ] Without the Firebase key the worker runs as today
- [ ] On the Samsung phone the app is put on "Never sleeping apps", and the app's own setup screen or the runbook says where that is
- [ ] After deploy: a real reminder reaches the product owner's phone while it is locked and untouched; the worker's memory before and after is recorded

---

## 3. Alerts on the phone, and no silent stop

**What to build:** alerts that need action reach the phone too, and the Student always learns when phone reminders have stopped.

- [ ] The worker sends alerts from the `activity_event` rows of kind `alert`, whoever raised them, once per phone and event. Test: "Google Drive disconnected" raised by the **web app** reaches the phone
- [ ] Alerts the Student turned off aren't sent, and those that wait for the end of quiet hours wait here too. Alerts from before the phone signed in aren't sent. An alert raised again every minute while Resend is down reaches the phone at most once
- [ ] **When phone reminders stop, one email says so**, through the existing alert code: "Your phone no longer gets reminders. Open the app and sign in." Tests: the session expired after 30 days; a password change; an address Google dropped; Firebase refusing our key; Firebase failing until the due time. Not after Sign out or switching reminders off
- [ ] A phone without a valid session gets nothing
- [ ] Home warns when reminders are switched off, when Android blocks them (with a button to the phone's setting), and when the server has no address for this phone

---

## 4. Signed release and updates

**What to build:** the Student installs the signed APK from GitHub Releases, and the app says when there is a newer one. Spec: A6, A7 and *What you have to do yourself*, step 3.

If Google's account can't be opened from Sri Lanka, the product owner chooses one of the other two ways in A6.

- [ ] Before the first install under the final name: the name and key are registered, and Google's console lists the product owner's phone as authorised
- [ ] The release workflow has two jobs. One builds and tests with no secrets. The other starts only by hand on `main`, waits for approval in the `android-release` environment, signs the finished APK and publishes it with its SHA-256. The environment's settings are checked against the spec
- [ ] At most once a day the app asks GitHub for the newest release and shows "Version N is available" on Home, which opens the download. No answer from GitHub changes nothing
- [ ] The rule "`/api/v1` only gains things" is in `course-manager.md` §7, and CI replays the requests recorded from each released app
- [ ] `docs/runbooks/android-release.md`: making and keeping the key; releasing, **with the rule that agents never approve**; installing, with the browser's "allow app installs" switch; removing the test build first, so reminders don't come twice; a new or reset phone; a lost key, with what couldn't be confirmed
- [ ] **On the phone:** the APK from GitHub installs and signs in; a second release installs over it and the Student stays signed in. What Google's rules asked for on the way is written in the runbook

---

## 5. Deadlines list, and reading offline

**What to build:** all Assignments and Exams in the website's groups, and Home and Deadlines that still open on a bus with no signal.

- [ ] Deadlines shows Assignments or Exams, filtered by To do/Submitted and by Course, in the website's groups. A tap opens the details; unticking Submitted returns the earlier status
- [ ] Overdue, the groups and the "Due today/tomorrow" wording are tested in Kotlin and TypeScript **from the same case files**, week start and midnight in Colombo included
- [ ] Home and Deadlines open from the last saved copy with "Offline. Last updated 14:05" always visible. Overdue and "Due today" come from the current time. Every change is switched off with a reason; nothing is queued
- [ ] **Only the listed fields are saved.** Test: made-up replies with a marker in every other text field (message text, sender names, links, descriptions) are loaded, and no saved file contains it
- [ ] Sign out and any 401 erase the copy; a copy from an older app version that can't be read is dropped, not a crash

---

## 6. Add, edit and delete an Assignment

- [ ] Adding, editing and deleting (after a confirmation) work, with the same field messages as the website, "time not announced" included
- [ ] When the item changed meanwhile (409), the form reloads with the latest values and says so
- [ ] A 401 or lost connection while the form is open doesn't lose what was typed
- [ ] On the phone: an Assignment added in the app shows on the website, and the other way round

---

## 7. Version 1: a week on the real phone, security review

**What to build:** the proof that version 1 does its job, before anything more is built.

- [ ] **A week of normal use with at least 10 phone reminders**, made up with test Assignments if needed, each compared with its email. At least one comes after a night untouched, one after a restart and one after a day without opening the app
- [ ] **Pass: all of them arrive within 10 minutes of their time (G2).** If not, the reason is written down, Home says phone reminders aren't reliable on this phone, and the product owner decides what comes next
- [ ] It is recorded whether a reminder was swiped away and forgotten. "Remind me later" is proposed only if so
- [ ] A security review of the app and the server changes: storage on the phone, the session, the message key, what goes to Google, the release workflow. Anything serious is fixed first
- [ ] Every screen is gone through on the phone with TalkBack and at 200% text
- [ ] The documents changed in ticket 1 are checked against what was built
- [ ] The product owner decides whether version 2 goes ahead as planned

---

## 8. Timetable day list, class details and Attendance

**What to build:** "What do I have tomorrow, and where?"

- [ ] Timetable moves by day, with Today; it shows classes with their changes (cancelled, moved, extra), the Holiday or Break Week by name, and what is due, all from `GET /calendar`. Moving across a month's edge works
- [ ] Present, Absent and Excused can be marked, changed and cleared on a class that has started, on Home and in the class details; a moved class keeps its mark. The rules share their test cases with the website
- [ ] Zoom opens in the Zoom app or browser; a Recording opens in Drive or the browser
- [ ] An Attendance warning on Home shows the rate next to the minimum
- [ ] Timetable opens offline too, saving only the listed fields

---

## 9. Activity, Possibly Missed and the Exam form

**What to build:** the Student catches a Deadline the AI wasn't sure about, and undoes a wrong change, from the phone.

- [ ] Exams can be added, edited and deleted, TBA dates included, by the rules of ticket 6
- [ ] Activity shows All, Changes or Needs attention, and loads older pages
- [ ] Undo works on an Auto Change on Home and Activity; when it isn't allowed, the reason is shown
- [ ] A Possibly Missed message opens the Assignment or Exam form filled in from it, or is dismissed; adding from it resolves it
- [ ] The server writes each event's sentence as an optional `text`; the website uses it too and reads the same as before
- [ ] Unknown Course and Undo batch have an "Open the website" link. Nothing from Activity is saved on the phone (test)

---

## 10. Month, Attendance, Courses

- [ ] Month shows a dot per class and a mark per Deadline; each day reads as one full sentence in TalkBack and fits a 360 dp wide phone at 48 dp
- [ ] Attendance shows each Course's rate next to its minimum; "Mark all shown as Present" works
- [ ] New route `GET /api/v1/courses/:id/class-sessions`, limited to the signed-in Student (integration test); `course-manager.md` §7 is corrected
- [ ] Course shows its details, weekly classes, Deadlines and Notes; "Edit on the website" opens that Course

---

## 11. Read Notes and open files

- [ ] Every kind of block and text style a Note can hold is shown; an unknown one shows its plain text. There is no way to edit
- [ ] An Attachment or Class File opens in the phone's own viewer. It is fetched through the 5-minute link by a connection without the session, and kept only in the app's cache
- [ ] A missing file, a full phone and no viewer for that type each get a plain message

---

## 12. Search and Ask

- [ ] A search result, or a link in an answer, opens the right screen in the app; one the app doesn't have opens the website
- [ ] Ask shows what it is doing, then the answer; Undo, and Apply and Cancel, work on its cards; the "Sent to NVIDIA's AI" notice is shown. The chat is not saved on the phone
- [ ] If the connection drops while it answers, the app loads what the server has instead of asking again, so nothing is done twice
- [ ] Unknown Course (Nickname of…, Ignore) and Undo batch work in Activity

---

## 13. Change one class

- [ ] One class can be cancelled, rescheduled or restored, an extra class added, and a Zoom link set for one class or every week; each shows the same on the website
- [ ] A conflict (409) reloads and says so; a link that isn't Zoom's is refused with the website's message

---

## 14. Reminder settings

- [ ] The Daily Digest time, reminder lead times and quiet hours can be changed; the page says they hold for both email and phone

---

## 15. Test: can the app edit a Note without losing anything?

A throwaway test, not a screen. Android's formatted text input is new, and its guide doesn't mention lists, links or code blocks.

**Done on 2026-12-24: it passes on the laptop, so ticket 16 stays.** The result is in the spec, "Writing Notes: the test". The phone's own keyboard is not tested yet; ticket 16 starts with that.

- [x] Made-up Notes with every block type and style, lists inside lists included, are loaded into an editor and written back. **Pass: the result is identical when nothing was typed, and only the typed part differs otherwise**
- [x] It says which Compose version is needed, and whether that version is stable
- [x] The result and a recommendation are in the spec. If it fails, writing Notes stays on the website and ticket 16 is dropped

---

## 16. Write Notes and add Attachments

Built the way ticket 15 tested: a field for each paragraph, with the Note's data as the only truth.

- [x] **First, 15 minutes on the real phone with the editor from `spikes/android-note/`:** (2026-12-25: the product owner reported no problems) type with suggestions on, swipe, dictate, press Enter and Backspace in a list in a list and at the last visible line, and undo. **If Backspace at the start of a line or typing straight after Enter can't be made reliable there, stop and ask:** writing Notes then stays on the website
- [ ] The tests of ticket 15 pass against the app's own editor, on a phone-sized screen
- [ ] Buttons for bold, italic, headings, lists, links and code change only the selected text or its block. They were not part of the test, so they get the same before-and-after check
- [ ] Undo is the editor's own, never a text field's. The product owner decides whether Redo, a line break inside a paragraph and links from typed addresses are wanted
- [ ] Turning the phone while writing loses nothing. Typing in Sinhala and Tamil works
- [ ] Autosave and "This Note was changed on another device" (Keep mine, Load the other version) work as on the website
- [ ] A Note holding something the app can't show, or with a shape the website's editor would never make, opens read-only, with "Edit on the website"
- [ ] A file up to 20 MB is added with the phone's own file picker, without a storage permission; a too big or wrong file is refused with the website's message
- [ ] Typed text survives a lost connection, a 401 and the app being closed by the phone
- [ ] Added on 2026-12-25 with the product owner's yes: a Note can be made from a Course's page, and deleted after a question
