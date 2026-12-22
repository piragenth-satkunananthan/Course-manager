# Android app: the tickets

> **Status: Draft: waiting for the product owner's approval.** These are the tickets as they would be opened under #75, in build order. **None is opened yet, and no code is written before approval.** The spec is `docs/designs/android-app.md` (A1–A19); sign-in is ADR-0009.

| # | Ticket | Version | Blocked by |
|---|---|---|---|
| 1 | Sign in and see Home, from a signed APK on the phone | First | approval; your steps 1–4 |
| 2 | "Sign out other devices" on the website | First | approval |
| 3 | Deadlines: mark Submitted, add, edit, delete | First | 1 |
| 4 | Phone reminders | First | 1, 3; your step 5 |
| 5 | Timetable day list, class details and Attendance | First | 1 |
| 6 | Activity: Undo and Possibly Missed | First | 3 |
| 7 | Offline copy and the "new version" line | First | 4, 5 |
| 8 | First version: check on the real phone, security review, docs | First | 2–7 |
| 9 | Month, Attendance, Courses | Second | 8 |
| 10 | Read Notes and open files | Second | 9 |
| 11 | Search and Ask | Second | 9, 10 |
| 12 | Change one class, and reminder settings | Third | 11 |
| 13 | Test: can the app edit a Note without losing anything? | Third | 10 |
| 14 | Write Notes and add Attachments | Third | 13, if it passes |

After ticket 1, tickets 3 and 5 can run in parallel; ticket 2 can run at any time. Tickets 9 to 14 are written in less detail on purpose: what the first version teaches may change them, and they are confirmed with you before they start.

**True for every ticket, so not repeated below:**

- Each new screen has tests for loaded, empty, error, dark mode and 200% text, works with TalkBack, and has 48 dp touch targets.
- For each `/api/v1` route the app starts using, an example reply and a recorded request are added, and both test suites check them (A12).
- Dates are Asia/Colombo whatever the phone's time zone; the words are those of `GLOSSARY.md`.
- Unit and screen tests run in CI. Nothing in `android/` ends up in the server's images.
- No secrets, real names, messages or ids in the repository: it is public.

---

## 1. Sign in and see Home, from a signed APK on the phone

### What to build

The thin slice through everything: **the Student installs a signed APK on their own phone, signs in with their normal password, and sees their real dashboard.** It proves sign-in (ADR-0009), one real screen, the build, the signing and Google's install rules, before anything else is built on them.

Home is read-only here: Overdue, today's classes, Due soon, Exams with no date, Check these and Recent changes, in the Student's own order, with the banners. No buttons on the rows yet.

Spec: *Sign-in*, *Screens*, *Updates*, A5–A12, A16–A18.

**Needs the product owner** (spec, *What you have to do yourself*, 1–4): the phone's model and Android version; the free developer account; the package name and signing key registered; the `android-release` environment; a yes to the command-line tools on the laptop.

**If Google's account isn't ready or can't be opened from Sri Lanka:** the ticket goes on with a test build under a different package name, installed by USB cable. The final name is not used on any phone before it is registered, because the free account only accepts names Android has never seen.

### Acceptance criteria

- [ ] Gate: the spec and ADR-0009 are approved
- [ ] `android/` builds in CI with pinned versions, in its own workflow that runs only when `android/` or the shared example files change; pull requests get no secrets
- [ ] The release workflow has two jobs: one builds and tests with no secrets; the other starts only by hand on `main`, waits for the product owner's approval, signs the finished APK and publishes it on GitHub Releases with its SHA-256
- [ ] Server integration tests, signing in the way the app does: a write with the cookie and our `Origin` works; a wrong or missing `Origin` is 403; an ended session is 401. **No change to `auth.ts` or `with-student.ts`**
- [ ] Sign in works with a password manager. A wrong password, too many tries (429) and no connection each get their own plain message. "Forgot password?" opens the website
- [ ] The session is encrypted with a Keystore key and kept in the no-backup folder; an unreadable one leads to Sign in, not a crash. All app data is left out of cloud backup and phone-to-phone transfer
- [ ] A test proves the session is never sent to another host
- [ ] Home shows `GET /dashboard` in the Student's section order, with banners; an unknown section, status or field is skipped without a crash
- [ ] Any 401 erases the session and shows Sign in; Sign out ends the session on the server too
- [ ] The app follows the phone's light or dark mode; a test checks the contrast of the Kotlin colours against the same pairs as the website
- [ ] The written rule "`/api/v1` only gains things" is in `course-manager.md` §7, and CI replays the app's recorded requests
- [ ] `docs/runbooks/android-release.md`: making the key, keeping it, releasing, installing, and what to do if the key is lost
- [ ] **On the product owner's phone:** the APK from GitHub Releases installs, signs in to the real site and shows the real dashboard; changing the password on the website signs the phone out. What Google's rules asked for on the way is written in the runbook
- [ ] A second release installs over the first and the Student stays signed in

### Blocked by

- Approval of the spec and ADR-0009
- The Zoom recording work (#124), which #75 puts first
- The product owner's steps 1–4

---

## 2. "Sign out other devices" on the website

### What to build

One button in Settings → Account that ends every other session, so a lost phone can be cut off without changing the password (A6). Better Auth already has the endpoint, and it needs no recent sign-in; only the button is missing.

### Acceptance criteria

- [ ] Settings → Account has **Sign out other devices**, with a confirmation that says what will happen
- [ ] After it, every other session gets 401 on its next request and this one stays signed in (integration test)
- [ ] A failure shows a plain message, and nothing is claimed that didn't happen
- [ ] End-to-end test at phone and desktop sizes

### Blocked by

- Approval of the spec

---

## 3. Deadlines: mark Submitted, add, edit, delete

### What to build

**The Student ticks off an Assignment, or adds one, on the phone.** The Deadlines screen, the Deadline details sheet and the Assignment and Exam forms, opened from Home too.

### Acceptance criteria

- [ ] Deadlines shows Assignments or Exams, filtered by To do/Submitted and by Course, in the website's groups: Overdue, This week, Later, Date TBA, Earlier
- [ ] Overdue, the groups and the "Due today/tomorrow" wording are tested in Kotlin and TypeScript **from the same case files**, week start and midnight in Colombo included
- [ ] The Submitted tick, on Home and Deadlines, goes back with a message if the server doesn't agree; unticking returns the earlier status, as on the website
- [ ] Adding, editing and deleting (after a confirmation) work for Assignments and Exams, with the same field messages as the website, TBA dates and "time not announced" included
- [ ] When the item changed meanwhile (409), the form reloads with the latest values and says so
- [ ] A 401 or lost connection while a form is open doesn't lose what was typed
- [ ] On the phone: a Deadline added in the app shows on the website, and the other way round

### Blocked by

- Ticket 1

---

## 4. Phone reminders

### What to build

**A Final Reminder arrives on the phone, with Mark submitted, even when the app is closed.** The email stays exactly as it is.

Spec: *Notifications*, *What the server needs*, A13–A15. Includes an expand-only migration, a new secret in the server's `.env` (a named production step), and the product owner's step 5.

### Acceptance criteria

- [ ] At the start of the ticket, Firebase's new message format is checked again; it is used only if it is no longer a preview
- [ ] The migration adds `phone` (deleted with its session) and `phone_message` (once per phone, kind, Deadline and due time)
- [ ] After the first sign-in the app explains why, then asks to allow notifications; the switch in App settings turns them on and off
- [ ] **Home warns when notifications are off for the app**, with a button to the phone's setting
- [ ] The worker sends the Final Reminder, the second reminder and the alerts that need action, by the same rules as the emails: lead time, quiet hours, moved Deadline, nothing once Submitted (integration tests with a fake Firebase and an injected clock)
- [ ] Email and phone are independent: with Resend down the phone still gets it, and with Firebase down the email still goes. A failed send is tried again until the due time and never sent twice
- [ ] A signed-out or expired session gets no notifications; a phone Firebase no longer knows is removed
- [ ] What is sent to Google holds only the kind, an internal id and the due time (a test reads the whole request). Nothing of it is logged but ids
- [ ] The notification shows the title and Course from our server, else "A Deadline is due in 4 hours" (ticket 7 adds the saved copy in between). On a locked screen the title is hidden
- [ ] **A Deadline that a group message added while the app was closed is reminded with its title**
- [ ] Mark submitted needs an unlocked phone and says "Submitted" only after the server agrees
- [ ] Without the Firebase key the worker runs as today, with phone reminders off
- [ ] After deploy (with approval): a real reminder reaches the product owner's phone while it is locked and untouched; the worker's memory before and after is recorded

### Blocked by

- Tickets 1 and 3
- The product owner's step 5

---

## 5. Timetable day list, class details and Attendance

### What to build

**"What do I have tomorrow, and where?"** The Timetable screen for one day at a time, and the class details sheet, opened from Home too: mark Attendance, open Zoom, open the Recording.

### Acceptance criteria

- [ ] Timetable moves by day, with Today; it shows classes with their changes (cancelled, moved, extra), the Holiday or Break Week by name, and what is due that day, all from `GET /calendar`
- [ ] Moving across a month's edge works, and the next day's classes are right for a phone set to another time zone
- [ ] Present, Absent and Excused can be marked, changed and cleared on a class that has started, on Home and in the sheet; a moved class keeps its mark. The rules share their test cases with the website
- [ ] Zoom opens in the Zoom app or browser; Recording opens in Drive or the browser
- [ ] An Attendance warning on Home shows the rate next to the minimum, as on the website

### Blocked by

- Ticket 1

---

## 6. Activity: Undo and Possibly Missed

### What to build

**The Student catches a Deadline the AI wasn't sure about, and undoes a wrong change, from the phone.**

The sentences of Activity Log events live in the website's page today. They move to the server, which sends them as an optional `text`, so an older app can show new kinds of event.

### Acceptance criteria

- [ ] Activity shows All, Changes or Needs attention, and loads older pages
- [ ] Undo works on an Auto Change on Home and Activity; when it isn't allowed, the reason is shown
- [ ] A Possibly Missed message opens the Assignment or Exam form filled in from it, or is dismissed; adding from it resolves it, as on the website
- [ ] The server writes each event's sentence; the website uses it too and reads the same as before
- [ ] An item or event kind the app doesn't know shows its text, or is skipped, never crashes
- [ ] Unknown Course and Undo batch have an "Open the website" link
- [ ] WhatsApp message text is never written to the phone's storage (test)

### Blocked by

- Ticket 3

---

## 7. Offline copy and the "new version" line

### What to build

**The app opens with something useful on a bus with no signal, and says when there is a new version.**

### Acceptance criteria

- [ ] Home, Deadlines and Timetable open from the last saved copy when there is no connection, with "Offline. Last updated 14:05" always visible
- [ ] While offline every change is switched off with a reason; nothing is queued
- [ ] Overdue and "Due today" are worked out from the current time, not from when the copy was saved
- [ ] Before saving, lists that quote messages and Zoom links are removed (test on the saved files)
- [ ] A reminder that can't reach our server takes its title from the saved copy
- [ ] Sign out and any 401 erase the copy; a copy from an older app version that can't be read is dropped, not a crash
- [ ] At most once a day the app asks GitHub for the newest release and shows "Version N is available" on Home, which opens the download; no answer from GitHub changes nothing

### Blocked by

- Tickets 4 and 5

---

## 8. First version: check on the real phone, security review, docs

### What to build

The proof that the first version does its job, before anything more is built.

### Acceptance criteria

- [ ] **A week of normal use on the product owner's phone:** every phone reminder is compared with its email and counted: on time, late or missing. It includes a night untouched, a restart and a day without opening the app. If any is missing, the reason and what was done about it are written down
- [ ] A security review of the app and the server changes: storage on the phone, the session, what goes to Google, the release workflow. Anything serious is fixed first
- [ ] Every screen is gone through with TalkBack, and at 200% text, on the phone
- [ ] An update is installed over the running version without losing the sign-in
- [ ] The changes listed in the spec's *Changes to the approved documents* are made; the spec says what was built differently
- [ ] The product owner decides whether the second version goes ahead as planned

### Blocked by

- Tickets 2 to 7

---

## 9. Month, Attendance, Courses

**What to build:** Month with a sheet for each day; Attendance with "can miss N more" and catching up on unmarked classes; Courses and a read-only Course with its weekly classes. The bottom bar gains More.

- [ ] Month shows a dot per class and a mark per Deadline; each day reads as one full sentence in TalkBack and fits a 360 dp wide phone at 48 dp
- [ ] Attendance shows each Course's rate next to its minimum; "Mark all shown as Present" works
- [ ] New route `GET /api/v1/courses/:id/class-sessions`, limited to the signed-in Student (integration test); `course-manager.md` §7 is corrected
- [ ] Course shows its details, weekly classes, Deadlines and Notes; "Edit on the website" opens that Course

**Blocked by:** ticket 8

---

## 10. Read Notes and open files

**What to build:** a Course's Notes, a Note as it looks on the website, its Attachments, and Class Files from Activity.

- [ ] Every kind of block and text style a Note can hold is shown; an unknown one shows its plain text. There is no way to edit
- [ ] An Attachment or Class File opens in the phone's own viewer. It is fetched through the 5-minute link by the connection without the session, and kept only in the app's cache
- [ ] A missing file, a full phone and no viewer for that type each get a plain message

**Blocked by:** ticket 9

---

## 11. Search and Ask

**What to build:** Search over Courses, Assignments, Exams and Notes; and the Assistant, full screen.

- [ ] A result, or a link in an answer, opens the right screen in the app; one the app doesn't have opens the website
- [ ] Ask shows what it is doing, then the answer; Undo, and Apply and Cancel, work on its cards; the "Sent to NVIDIA's AI" notice is shown
- [ ] If the connection drops while it answers, the app loads what the server has instead of asking again, so nothing is done twice
- [ ] The chat is not saved on the phone
- [ ] Unknown Course (Nickname of…, Ignore) and Undo batch work in Activity

**Blocked by:** tickets 9 and 10

---

## 12. Change one class, and reminder settings

**What to build:** cancel, reschedule or restore one class, add an extra class, set or remove a Zoom link; and a page for the Daily Digest time, reminder lead times and quiet hours.

- [ ] Each change shows the same on the website; a conflict (409) reloads and says so
- [ ] A Zoom link can be set for one class or for every week, and a link that isn't Zoom's is refused with the website's message
- [ ] Reminder settings hold for both email and phone, and the page says so

**Blocked by:** ticket 11

---

## 13. Test: can the app edit a Note without losing anything?

**What to build:** a throwaway test, not a screen. Android's formatted text input is new, and its guide doesn't mention lists, links or code blocks.

- [ ] Made-up Notes with every block type and style, lists inside lists included, are loaded into an editor and written back. **Pass: the result is identical when nothing was typed, and only the typed part differs otherwise**
- [ ] It says which Compose version is needed, and whether that version is stable
- [ ] The result and a recommendation are in the spec. If it fails, writing Notes stays on the website and ticket 14 is dropped

**Blocked by:** ticket 10

---

## 14. Write Notes and add Attachments

**What to build:** a new Note, the Note editor with autosave, and adding a file from the phone.

- [ ] Autosave and "This Note was changed on another device" (Keep mine, Load the other version) work as on the website
- [ ] A Note holding something the app can't show opens read-only, with "Edit on the website"
- [ ] A file up to 20 MB is added with the phone's own file picker, without a storage permission; a too big or wrong file is refused with the website's message
- [ ] Typed text survives a lost connection, a 401 and the app being closed by the phone

**Blocked by:** ticket 13, if it passes
