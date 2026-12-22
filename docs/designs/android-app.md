# Android app: Course-manager on the phone

> **Status: Draft: waiting for the product owner's approval.** Ticket #75. Sign-in is in `docs/adr/0009-android-app-sign-in-with-tokens.md` (Proposed); the tickets are in `docs/designs/android-app-tickets.md` (not opened yet). No app or server code is written before approval.

## Why

The pain to remove is **missed Assignment deadlines**: the announcement was seen, then forgotten. Today the only reminder is an email. A phone notification with a **Mark submitted** button reaches the Student where they are, and the day's Deadlines and classes open in one tap.

So the app is first a **reminder app**, not a copy of the website. The website already works on a phone, so anything left out is still there in the browser.

## What you already decided (#75, 2026-11-25)

- A fully native Android app: Kotlin and Jetpack Compose, not the website in a wrapper.
- Installed as a signed APK, without the Play Store.
- A second front end to the same server and `/api/v1`. The website stays.
- Built last, after the Zoom recording work (#74).

## What is in each version

| Version | What it is for | What it has |
|---|---|---|
| **First** | Never forget a Deadline | **6 screens:** Sign in, Home, Deadlines, Timetable (day list), Activity, App settings. **4 sheets:** Deadline details, Assignment form, Exam form, class details. **Phone reminders** with Mark submitted. |
| **Second** | Look things up and ask | **8 screens:** Month, Attendance, Courses, Course (read only), a Course's Notes, Note (read only, opens Attachments), Search, Ask (the Assistant). |
| **Third** | Write | **2 screens:** Note editor, reminder settings. **4 sheets:** reschedule a class, extra class, Zoom link, new Note. Adding Attachments from the phone. |

**Stays on the website for good:**

- The setup wizard; adding and editing Semesters, Courses, weekly classes, Session Groups, Nicknames, Break Weeks and Holidays.
- Linking WhatsApp and its groups, the AI key and model, Google Drive and the recording switch.
- Email address, Calendar Feed, export, dashboard layout, defaults, password change and reset, deleting the account.
- The week grid. The website already hides it on phones.

These are done about once a Semester or less, and none of them reminds anyone of a Deadline.

All three versions together use 46 of the 89 operations in `/api/v1` today.

## How it works

```text
              ┌──────────── the server (unchanged: WhatsApp, AI, reminders, database) ────────────┐
 website ───► │ web app: /api/auth and /api/v1                    worker: every minute            │
              │      ▲            ▲                                 ├─ email reminder (as today)  │
              └──────│────────────│─────────────────────────────────└─ phone reminder (new) ──────┘
                     │ sign in,   │ asks for the title                        │ kind, id, time only
                     │ read, save │ of the Deadline                           ▼
              ┌──────┴────────────┴───────────────┐                  Google (Firebase
              │ Android app                       │ ◄─────────────── Cloud Messaging)
              │  session: encrypted on the phone  │
              │  last loaded screens: saved       │ ◄── new versions: GitHub Releases
              └───────────────────────────────────┘
```

- **The server stays the only source of truth.** The app holds no rules about what the AI may do, and no second database.
- **The code lives in this repository**, in `android/`, with its own CI job. It is not part of the server's Docker images.

## Decisions for you

Each has a recommendation. Approving the spec approves all of them unless you say otherwise. **A5, A8, A10 and A13 matter most.**

### What it does

| # | Question | Recommendation | What it costs or risks |
|---|---|---|---|
| A1 | How big is the first version? | **The 6 screens above.** More than reminders alone: the day list answers "what do I have tomorrow?", and Activity catches Possibly Missed messages, which can be real Deadlines. | More to build before the first full version. The first ticket still puts a working app on the phone early. |
| A2 | What about screens that stay on the website? | **A plain "Open the website" link** where the Student would look for them. | The browser has its own sign-in, so the first time you sign in there too. |
| A3 | How are classes and Courses changed on the phone? | **By asking the Assistant (second version)**, then native forms for one class only (third). The Assistant already makes these changes, with the server's checks and Undo. | Until the second version, you change a class on the website. |
| A4 | Notes on the phone? | **Read in the second version, write in the third**, and only if a small test passes first. The app must never save a Note holding something it can't show, or it would erase it. | Writing may be dropped. Android's formatted text input is new, and its guide says nothing about lists, links or code blocks, which our Notes have. |

### Sign-in and safety

| # | Question | Recommendation | What it costs or risks |
|---|---|---|---|
| A5 | How does the app sign in? **(ADR-0009; differs from #75)** | **The app gets its own session token and sends it the way the browser does.** #75 says "bearer tokens" and a change to the write check. Neither is needed, and switching bearer tokens on plainly would make the website less safe. | None for the website: its sign-in code and write check stay as they are. |
| A6 | How long does it stay signed in, and is there a fingerprint lock? | **30 days, extended by use, as on the website. No extra lock:** the phone's own lock protects it. | Anyone holding your unlocked phone can use the app. If the phone is lost, change the password on the website, or press **Sign out other devices** (a new button there). |
| A7 | What is kept on the phone? | **The session (encrypted), and the last loaded Home, Deadlines and Timetable.** Not kept: the password, WhatsApp message text and sender names, Zoom links, files, the Assistant chat. Left out of phone backups; erased on sign-out. | Offline, the Activity screen is empty and Home leaves out "Check these" and "Recent changes", because they quote messages. |

### Installing and updating

| # | Question | Recommendation | What it costs or risks |
|---|---|---|---|
| A8 | Google's new install rules | **Open Google's free "limited distribution" developer account and register the app before the first install.** From January 2027 Google starts checking apps from every source, country by country, over several months. An unregistered app then no longer installs or updates in the normal way. The free account covers up to 50 phones. | **Google gets your legal name and address** (no ID document, no fee). It also needs 2-step verification. If you'd rather not: a one-time setting on the phone with a 24-hour wait, or installing by USB cable, which stays allowed. |
| A9 | Which Android versions? | **Android 13 and newer if your phone has it; otherwise exactly your phone's version.** There is one phone, so older versions are work for nobody. | A friend with an older phone couldn't install it later without extra work. |
| A10 | Where is the app signed, and who keeps the key? | **On GitHub, in a separate protected job that waits for your press of Approve.** You make the key once and keep two offline copies with its password. | The key sits in GitHub's secrets. If it leaked, someone could make a fake update, but you would still have to install it by hand. If you lose it, you uninstall and install again; no data is lost, because everything is on the server. |
| A11 | How do new versions arrive? | **GitHub Releases, and a line in the app: "Version 5 is available".** Tapping it opens the download. | A few taps for each update. Installing by itself would need the powerful "install apps" permission. The APK is public, like this repository; without your password it shows nothing. |
| A12 | How do we stop a server change from breaking the app on your phone? | **A written and tested rule: `/api/v1` only gains things, it never loses, renames or newly requires them.** A breaking change goes to `/api/v2`. The app skips anything it doesn't know. | Old fields stay longer in the server code. It has gone wrong once already: #136 made a field required inside v1. |

### Reminders on the phone

| # | Question | Recommendation | What it costs or risks |
|---|---|---|---|
| A13 | How does a reminder reach the phone? | **The server sends it through Firebase, Google's free notification service, in addition to the email.** Only the server knows about a Deadline that a group message added or moved while the app was closed. | You need a free Firebase project (no payment card). Notifications can be late or lost on phones that stop background apps, so **the email always stays**. |
| A14 | What does Google see? | **Only the kind, an internal id and the due time, never a title, Course or message.** The app then asks our server for the title. | Without a connection at that moment, it shows the title it has saved, or "A Deadline is due in 4 hours". |
| A15 | Which emails also go to the phone? | **Final Reminder, second reminder, and alerts that need action** (such as "WhatsApp logged the app out"). Same times, quiet hours and on/off choices as the emails. **Not** the Daily Digest or each Auto Change. | The same reminder arrives twice, on purpose. Too many notifications would teach you to ignore them. |

### How it is built

| # | Question | Recommendation | What it costs or risks |
|---|---|---|---|
| A16 | Look | **Our own colours, font and icons on Android's standard parts**, light and dark. Not the wallpaper colours. Touch targets are 48, not the website's 44, because Android asks for it. | None. |
| A17 | Libraries | **Seven, all standard:** Compose with Material 3, its activity, navigation and view-model add-ons, OkHttp (network), Kotlin serialization (JSON), Firebase Messaging. | Versions need updating about once a year, and Google changes its rules often. |
| A18 | Where is it developed? | **Android's command-line tools on the laptop, your phone on a USB cable, full builds in CI.** No Android Studio or emulator: the laptop's memory is under Google's 16 GB minimum. | Something must be installed on the laptop, which needs your yes. |
| A19 | Later website features: also in the app? | **Not unless they help a Deadline or are used weekly on a phone.** | The two will differ. Building everything twice is the real running cost of this app. |

## Screens (first version)

The bottom bar has Home, Deadlines, Timetable and Activity. App settings opens from the top bar. In the second version Courses, Search and Notes join under More, as on the website.

| Screen | What the Student does there |
|---|---|
| **Sign in** | Email and password; password managers work. "Forgot password?" opens the website. |
| **Home** | The dashboard in the Student's own section order: Overdue first, today's classes, Due soon, Check these, Recent changes. Ticks Submitted, marks Attendance, presses Undo, adds an Assignment or Exam. Shows the same banners: Resume works in the app, Re-link opens the website. |
| **Deadlines** | Assignments or Exams, filtered by To do/Submitted and Course, grouped as on the website (Overdue, This week, Later, Date TBA, Earlier). |
| **Timetable** | One day at a time: classes, the Holiday or Break Week by name, and what is due. |
| **Activity** | All, Changes or Needs attention. Undo a change; turn a Possibly Missed message into an Assignment or Exam, or dismiss it. Unknown Courses and Undo batch open the website until the second version. |
| **App settings** | Phone notifications on or off, System/Light/Dark, app version, Open the website, Sign out. |

- **Deadline details** (a sheet): status, Edit, Delete after a confirmation. If the AI changed the item meanwhile, the form reloads and says so, as on the website.
- **Class details** (a sheet): mark Attendance, open Zoom, open the Recording.
- **Dates are always Asia/Colombo**, whatever the phone's time zone; 12 or 24-hour time follows Settings.
- **Accessibility:** every screen works with TalkBack, in dark mode, and with text at 200%. Status is never shown by colour alone.

## Sign-in

1. The Student signs in with the same email and password. Better Auth makes a separate session for the phone.
2. The app encrypts that session with a key held in Android Keystore, which can't be copied off the phone, and stores it in a folder Android never backs up.
3. Every request carries the session as a cookie, and the website's address as `Origin`. So the server's rule "every write needs our Origin" has no exception.
4. **On any 401 the app erases the session and everything saved, then shows Sign in.** This covers a password change or reset, Sign out other devices, and deleting the account. Text typed in an open form stays on the screen until the Student has signed in again.
5. The session is only ever sent to our own server. Files come from Azure through a 5-minute link, fetched by a second connection that doesn't hold the session.

Checked on 2026-12-23 against the installed Better Auth (1.7.27, in memory): this way of signing in, changing the password and signing out works, and a write without the Origin is refused. It has not been tried from a phone; the first ticket does that.

## Notifications

```text
┌──────────────────────────────────────────┐
│ Course-manager                     12:30 │
│ Lab 4 report is due at 16:30             │
│ CS2010 · in 4 hours                      │
│ [ Mark submitted ]                       │
└──────────────────────────────────────────┘
```

- The worker decides who is reminded and when, with **the same rules as the email**: lead time, second reminder, quiet hours, moved Deadlines, nothing once Submitted. Phone and email are sent separately, so one failing doesn't stop the other.
- Each reminder goes to the phone once per Deadline and due time. It is dropped if it can't be delivered before the due time.
- **Mark submitted** asks for the phone to be unlocked, then saves. The notification says "Submitted" only after the server agrees; otherwise "Couldn't save. Open the app."
- On a locked screen the title is hidden: "A Deadline is due in 4 hours".
- **Home shows a warning when notifications are off for the app**, so the Student never relies on a reminder that can't come. New apps start with notifications off on Android 13 and newer, so the app asks after the first sign-in and says why.
- Alerts open the website's page that fixes them.
- If the worker or the server stops, both email and phone go quiet. The healthchecks.io emails remain the safety net.

## Offline

- Home, Deadlines and Timetable open from the last saved copy, with **"Offline. Last updated 14:05"** at the top. An old due date must never look current.
- Changes are switched off while offline. Nothing is queued: a Submitted tick that never reached the server would be worse than none.
- The copy is a private file per screen, not a database. Lists that quote WhatsApp messages, and Zoom links, are removed before saving (A7).

## Updates

- Every release has a number, a signed APK and its SHA-256 on GitHub Releases.
- When opened, at most once a day, the app asks GitHub for the newest release and shows the line on Home. If GitHub doesn't answer, nothing happens.
- Because of A12, an old app keeps working against a newer server. No "you must update" screen is planned.

## What the server needs

| Change | For | Version |
|---|---|---|
| Integration tests only: cookie with the right, wrong and missing Origin; revoked session | Sign-in (A5) | First |
| Recorded requests from each released app, replayed in the integration tests | A12 | First |
| **Sign out other devices** button in Settings → Account (the endpoint exists in Better Auth) | A6 | First |
| `phone` table: Student, session, Firebase address of the phone. Deleted with the session, so a signed-out phone gets nothing | A13 | First |
| `phone_message` table: which reminder or alert went to which phone, with the same once-only rule as `email_log` | A13 | First |
| `PUT` and `DELETE /api/v1/phone`: save or remove the phone's Firebase address. `withStudent()` must also pass the session's id | A13 | First |
| The worker sends to Firebase: one HTTPS call, signed with Node's own crypto, no new package. A phone Firebase no longer knows is removed | A13 | First |
| `text` on each Activity Log event, written by the server, so an old app can show new kinds of event | Activity | First |
| `GET /api/v1/courses/:id/class-sessions` | Course screen | Second |

Both tables are new, so the migration is expand-only. Neither is in Export: they hold no study data. Deleting the account erases them. The Firebase key is one more secret in the root-only `.env`, passed to the worker only; while it is missing, phone reminders are off and everything else works.

**One gap in the documents:** `docs/designs/course-manager.md` (§7) says `GET /courses/:id` returns the Course's classes, Assignments and Exams. The code returns only the Course. The route above fills that gap.

## Testing

- **The same cases for both apps.** Overdue, the Deadline groups, "Due today" wording and the Attendance rules exist in TypeScript and must be written again in Kotlin. Their test cases move to shared files that both test suites read, so they can't drift apart.
- **The same example replies.** One saved reply per route the app uses: the server's tests check that it still sends them, the app's tests check that it can read them, including an unknown field, an unknown status and an unknown kind.
- **Kotlin tests:** those rules, colour contrast in both schemes, session storage, 401, "the session never reaches another host".
- **Screen tests:** one suite per screen: loaded, empty, error, offline, dark, 200% text. They run in CI without an emulator (Robolectric).
- **Server tests:** the list above, plus phone reminders: once only, moved Deadline, quiet hours, signed-out phone, email down, Firebase down.
- **On the real phone, before the first version counts as done:** a week of normal use, with every phone reminder compared with its email, including after a night untouched and after a restart. Only the phone can show whether its maker holds notifications back.

## What you have to do yourself

Nothing here is needed to approve the plan. Items 1 to 4 are needed for the first ticket, 5 for the reminders ticket.

1. **Tell us the phone's maker, model and Android version** (Settings → About phone), and whether it has the Play Store.
2. **Make the signing key** with one command we will give you, and store two offline copies with the password, next to the existing encryption-key copies.
3. **Open the free Android developer account** (A8) with a Google account that has 2-step verification, and register the app's package name with the key from step 2. The name can't be changed later, and must be one Android has never seen.
4. **Create the protected `android-release` environment on GitHub**, with yourself as reviewer, and put the key and password in it. Say yes to installing Android's command-line tools on the laptop.
5. **Create a free Firebase project**, separate from the Google Drive one, and put its key in the server's `.env`. The key gets one role that can only use Cloud Messaging.
6. **For each release:** press Approve on GitHub, then install the APK on the phone.

## Changes to the approved documents

These lines rule out what this plan needs. They are **proposed here and not edited yet**; they change once the spec is approved.

| Document | Today | Proposed |
|---|---|---|
| CONTEXT.md, *Out of scope for v1* | lists "push notifications (the Daily Digest is the reminder)" and "installing the app on a phone (PWA)" | Remove the first. Change the second to "an installable web app (PWA)". |
| CONTEXT.md, *Milestones* | ends at M5 | Add "**M6**: the Android app (`docs/designs/android-app.md`), a second front end; the website stays." |
| CONTEXT.md, *Daily Digest* | reminders are emails | Add "With the Android app signed in, the Final Reminder, the second reminder and alerts that need action also arrive as a phone notification. The email is always sent." |
| CONTEXT.md, *Security and data* | nothing about a phone | Add "The Android app keeps its session encrypted and saves the last loaded Home, Deadlines and Timetable, never WhatsApp text. Notifications pass through Google with no title or Course in them." |
| CONTEXT.md, *Problem* | "puts them in one web app" | "puts them in one place" |
| GLOSSARY.md, *Final Reminder* | "The email a Student receives 4 hours before a Deadline." | "The email, and with the Android app the phone notification, a Student receives before a Deadline (4 hours by default)." |
| `course-manager.md`, *Non-Goals* | "Email is the only reminder channel." | Point to this document. |
| ADR-0001, ADR-0005 | "browser only"; "Push notifications / an installable PWA: out of scope for v1" | A line pointing to ADR-0009 and this document. |
| `design-system.md` §2.3, §3 | 44 px touch targets | Add "48 dp in the Android app". |

## Risks

| Risk | What limits it | What remains |
|---|---|---|
| The Student trusts a phone reminder that never comes | Email always sent; a warning on Home when notifications are off; a week's test on the real phone | The phone's maker may still hold one back |
| Google's install rules change again (they already changed during 2026) | Registered from the start; a USB cable always works | Some extra steps one day |
| The same rules written twice drift apart | Shared test cases and example replies | A rule nobody wrote a case for |
| A server change breaks the installed app | A12, tested in CI | A mistake the recorded requests don't cover |
| A lost, unlocked phone | Sign out other devices, or a password change, cuts it off at its next request; no WhatsApp text is saved | What was on the screen or saved until then |
| The signing key or Firebase key leaks | Protected environment with your approval; the Firebase key can only use Cloud Messaging | Fake notifications until the key is replaced |

## What could not be confirmed

- **Your phone:** its Android version, and how strictly it stops background apps. This decides A9 and how far to trust notifications.
- **When Google's rules reach Sri Lanka.** Google says only "over several months" from January 2027.
- **Whether the free account can be opened from Sri Lanka.** Google says it is "available for everyone", but gives no country list for this type of account, and no age rule was found.
- **Whether a registered app installs from a GitHub download without an extra step.** The first ticket finds out.
- **How long Firebase keeps today's message format.** Google recommends a new one, which is still a preview without an end date for the old one. The sending code stays in one small function, and this is checked again when that ticket starts.
- **How much memory sending adds to the worker.** Measured in that ticket.

## Not included

iPhone; tablets and watches; home screen widgets; changing things offline; the Play Store; a second Student; a phone copy of the Daily Digest; reading WhatsApp on the phone itself (the server does that); links in emails opening the app.

## Sources

Checked on 2026-12-23 unless noted.

- **Install rules:** [Google's 2027 plan](https://developer.android.com/blog/posts/android-developer-verification-2027) · [free account](https://developer.android.com/developer-verification/guides/limited-distribution) · [registering phones](https://support.google.com/android-developer-console/answer/17131204) · [questions and answers](https://developer.android.com/developer-verification/guides/faq)
- **Notifications:** [priority and Doze](https://firebase.google.com/docs/cloud-messaging/android-message-priority) · [what is encrypted](https://firebase.google.com/docs/cloud-messaging/encryption) · [the new format, preview](https://firebase.google.com/docs/cloud-messaging/send/v2-api) · [price](https://firebase.google.com/pricing) · [roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product)
- **Safety on the phone:** [Keystore](https://developer.android.com/privacy-and-security/keystore) · [backups](https://developer.android.com/identity/data/autobackup) · [the deprecated encrypted-preferences library](https://developer.android.com/jetpack/androidx/releases/security)
- **Signing:** [app signing](https://developer.android.com/studio/publish/app-signing) · [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- **Building:** [formatted text input](https://developer.android.com/develop/ui/compose/text/rich-text-input) · [Android Studio's minimum](https://developer.android.com/studio/install) and [notification permission](https://developer.android.com/develop/ui/views/notifications/notification-permission) (both read on 2026-12-22)
- **Newest stable versions, from the package registries:** Kotlin 2.5.0, Android Gradle Plugin 9.5.3, Gradle 9.9.4, Compose BOM 2026.12.00, navigation-compose 2.10.2, activity-compose 1.13.1, lifecycle-viewmodel-compose 2.11.1, OkHttp 5.5.1, kotlinx-serialization-json 1.13.0, firebase-messaging 26.0.3, Robolectric 4.18.1
