# Android app: Course-manager on the phone

> **Status: approved by the product owner on 2026-12-23, with A1–A11 as recommended.** Ticket #75. Sign-in is in `docs/adr/0009-android-app-sign-in-with-tokens.md`; the tickets are in `docs/designs/android-app-tickets.md` (1 to 9 opened as #191–#199).

## Why

The pain to remove is **missed Assignment deadlines**: the announcement was seen, then forgotten. Today the only reminder is an email. The app adds a **phone reminder** with a **Mark submitted** button, and shows the day's Deadlines in one tap.

So it is first a **reminder app**, not a copy of the website. The website already works on a phone, so anything left out is still there in the browser.

**Already decided (#75, 2026-11-25):** a fully native Android app (Kotlin, Jetpack Compose); installed as a signed APK, without the Play Store; a second front end to the same server and `/api/v1`, and the website stays; built last, after the Zoom recording work (#74).

## The phone

A **Samsung Galaxy A06 on Android 16**, with the Play Store (the product owner, 2026-12-23; first noted as a Galaxy A05). **The oldest Android version we build for is 13** (`minSdk` 33).

**Samsung puts apps that aren't opened to sleep, and their notifications then come late.** Ticket 2 adds the app to "Never sleeping apps" (Settings → Battery → Background usage limits; the names vary) as a step on the phone, and the week's test (ticket 7) shows whether that is enough.

## Decisions

The product owner approved every recommendation below on 2026-12-23.

### What it does

| # | Question | Recommendation | What it costs or risks |
|---|---|---|---|
| A1 | How big is the first version? | **Small** (see the comparison below), with Timetable and Activity straight after it has passed a week's test. Your goal is reminders, and this puts them on your phone soonest. | Until then you mark Attendance, press Undo and handle Possibly Missed messages on the website. |
| A2 | When may it start? You put the app after the Zoom work (#124), and four of its tickets are still open. The last ones need a real online class and a week on the live site. | **Start once the Zoom tickets are only waiting for real classes**, not when the last one is closed. | Both may need your attention in the same weeks. |
| A3 | How does a reminder reach the phone? | **Our server sends it through Firebase, Google's free notification service, as well as the email.** The text is encrypted first, with a key only our server and your phone have. The phone can't do this alone: only the server knows about a Deadline that a group message added while the app was closed. | You make a free Firebase project (no payment card). Google sees that your phone got a message and when, not what it says. A phone can still hold a reminder back, so **the email always stays**. |
| A4 | Which reminders go to the phone? | **The Final Reminder, the second reminder, and alerts that need action** (such as "WhatsApp logged the app out"), with the same times and settings as the emails. Not the Daily Digest or each Auto Change. **Also turn on the second reminder, 1 day before**, in the website's Settings → Notifications. It exists already and is off unless you turned it on. | Each reminder comes twice, by phone and email. Without the second one the phone speaks only 4 hours before, which is too late to start a lab report. |
| A5 | Notes on the phone? | **Later: read them in version 3, write them in version 4**, and write only if a small test passes (it did, see "Writing Notes: the test"). The app must never damage a Note holding something it can't show. | Writing may be dropped. |

**The two choices for A1:**

| | Small (recommended) | Full |
|---|---|---|
| Screens | Sign in, Home, Deadlines, App settings | The same, plus Timetable (one day at a time) and Activity |
| You can | get phone reminders, tick Submitted, add and edit Assignments, see today's classes and Exams, read the last saved copy offline | also see tomorrow's classes, mark Attendance, press Undo, handle Possibly Missed messages, add Exams |
| Tickets | **7** | **9** |

The "10–12 weeks" in #75 was for copying every screen of the website. Neither choice does that.

### Safety and Google

| # | Question | Recommendation | What it costs or risks |
|---|---|---|---|
| A6 | How will your phone accept an app from outside the Play Store? | **Google's free developer account** (comparison below). It keeps your phone's protection on for every other app, and updates need no laptop and no warning screen. | Google gets your legal name and address. |
| A7 | Where is the app signed? Android only accepts an update signed with the same key. | **On GitHub, in a protected job that waits for you to press Approve.** You make the key once and keep two offline copies with its password. | **Any program signed in to your GitHub account could also approve**, and the tools on this laptop are. So the working rule is that agents never approve a release. *The alternative:* sign on the laptop with the key on a USB stick. Safer against that, but more work for every release. |
| A8 | How long do you stay signed in? | **30 days, extended each time you use it, as on the website.** No extra fingerprint: the phone's own lock protects it. **If you lose the phone, change your password on the website; that signs the phone out.** | Anyone holding your unlocked phone can use the app. |
| A9 | What is saved on the phone? | **Your sign-in (encrypted), and the title, Course, time, place and status of your Deadlines and today's classes**, to read offline. Never WhatsApp text, sender names, Zoom links or your password. It is left out of phone backups and erased when you sign out. | Offline, "Check these", "Recent changes" and descriptions are missing. |
| A10 | May we install software on the laptop? | **Yes: Java 21 and Android's command-line tools.** Your phone connects by USB cable, and the full builds run on GitHub. No Android Studio: the laptop has slightly less memory than it asks for. | Some disk space. |
| A11 | Firebase gives a settings file with your project's name and numbers. May it be in our public repository? | **Yes.** Google says it isn't secret, and anyone could read the same values out of the published APK. The real key stays only on the server. | It is an exception to our "no ids in the repository" rule. If you say no, GitHub builds with a made-up file and adds the real one when signing. |

**The three ways for A6.** From January 2027 Google extends its checks worldwide: first in seven app stores, then over several months to every source, including direct installs like ours. An app it doesn't know will then not install or update in the normal way.

| | Free account (recommended) | A setting on the phone | USB cable |
|---|---|---|---|
| Google learns | Your legal name and address, through a payments profile. No ID document, no fee. | Nothing new | Nothing |
| You do once | Open the account (2-step sign-in needed), register the app's name and key, add your phone with a QR code and a typed code | Turn on "Allow apps from unverified developers", restart, wait 24 hours, confirm, and choose to keep it on | Turn on USB debugging |
| At every update | Download and install | The same, plus "Install anyway" on a warning | Connect the phone to the laptop |
| Drawback | Google knows who you are and can change its rules | Any unknown app can then be installed after one warning | No updates away from the laptop |

Choose before the first install under the app's final name: the free account accepts only names Android has never seen, so changing your mind later may need a new name.

## How we will build it (no decision needed)

- **Sign-in:** the same email and password. #75 expected a change to the website's security; it isn't needed. Details in ADR-0009.
- **Android version:** 13 and newer. There is one phone, so older versions are work for nobody. Built for Android 17 (`compileSdk` and `targetSdk` 37), with Java 21. Exact versions are pinned when the first ticket starts.
- **Screens that stay on the website** get a plain "Open the website" link. The browser has its own sign-in.
- **Updates:** GitHub Releases, and a line on Home: "Version 5 is available". Tapping it opens the download. The APK is public, like this repository; without your password it shows nothing.
- **An older app must keep working:** `/api/v1` may gain things, but never lose, rename or newly require them. A breaking change goes to `/api/v2`. The app skips what it doesn't know. This is tested, because it has gone wrong once (#136).
- **Look:** our own colours, font and icons on Android's standard parts, light and dark. Touch targets are 48 dp, as Android asks.
- **Libraries:** Compose with Material 3, its activity, navigation and view-model add-ons, OkHttp, Kotlin serialization, Firebase Messaging and Google's small Tasks library that goes with it. Nothing else.
- **Code:** in this repository, in `android/`, with its own CI job, outside the server's Docker images.
- **Later website features** come to the app only if they help a Deadline or are used weekly on a phone.

## What is in each version

| Version | What it is for | What it has |
|---|---|---|
| **1** | Never forget a Deadline | **4 screens:** Sign in, Home, Deadlines, App settings. **2 sheets:** Deadline details, Assignment form. **Phone reminders.** |
| **2** | See the day, catch mistakes | **2 screens:** Timetable (day list), Activity. **2 sheets:** class details, Exam form. |
| **3** | Look things up and ask | **8 screens:** Month, Attendance, Courses, Course (read only), a Course's Notes, Note (read only, opens Attachments), Search, Ask (the Assistant, which can also change classes and Courses). |
| **4** | Write | **3 screens:** Note editor, reminder settings, recording settings (added with #232 and #236). **4 sheets:** reschedule a class, extra class, Zoom link, new Note. Adding Attachments. |

**Stays on the website for good:** the setup wizard; adding and editing Semesters, Courses, weekly classes, Session Groups, Nicknames, Break Weeks and Holidays; linking WhatsApp and Google Drive; the AI key and model; every other setting; export, passwords and deleting the account; the week grid, which the website already hides on phones.

## How it works

```text
              ┌───────── the same server, with phone reminders added ─────────┐
 website ───► │ web app: /api/auth and /api/v1     worker: every minute       │
              │          ▲                           ├─ email (as today)      │
              └──────────│───────────────────────────└─ phone reminder (new) ┘
                         │ sign in, read, save                  │ encrypted text
              ┌──────────┴───────────────────────┐              ▼
              │ Android app                      │ ◄── Google (Firebase
              │  sign-in: encrypted on the phone │     Cloud Messaging)
              │  last loaded screens: saved      │ ◄── new versions: GitHub Releases
              └──────────────────────────────────┘
```

The server stays the only source of truth. The app has no second database and no rules about what the AI may do.

## Screens (version 1)

The bottom bar has Home and Deadlines; Timetable and Activity join it in version 2. App settings opens from the top bar. From version 3, Ask, Search, Courses, Attendance and App settings are under **⋮** there: a fifth name doesn't fit in the bottom bar of a small phone.

| Screen | What the Student does there |
|---|---|
| **Sign in** | Email and password; password managers work. "Forgot password?" opens the website. |
| **Home** | The dashboard in the Student's own section order. Ticks Submitted, adds an Assignment. Today's classes, Check these and Recent changes are read only until version 2, with a link to the website. Same banners: Resume works in the app, Re-link opens the website. |
| **Deadlines** | Assignments or Exams, filtered by To do/Submitted and Course, grouped as on the website (Overdue, This week, Later, Date TBA, Earlier). |
| **App settings** | Phone reminders on or off, System/Light/Dark, app version, Open the website, Sign out. |

- **Deadline details** (a sheet): the status; Edit and Delete for an Assignment; "Open the website" to edit an Exam.
- **Assignment form** (over the whole screen, so a swipe can't lose what was typed; Close asks first): the website's fields. The server checks them, so the messages are the website's. If the item changed meanwhile, the form reloads and says so. What was typed is kept in memory only. A save that got no answer is looked up before it is sent again, so nothing is added twice.
- **Dates are always Asia/Colombo**, whatever the phone's time zone; 12 or 24-hour time follows Settings.
- **Accessibility:** every screen works with TalkBack, in dark mode, and with text at 200%. Status is never shown by colour alone.

## Phone reminders

```text
┌──────────────────────────────────────────┐    ┌──────────────────────────────────────────┐
│ Course-manager                           │    │ Course-manager                           │
│ Lab 4 report                             │    │ CA test                                  │
│ CS2010 · due Fri 20 Nov, 16:30           │    │ CS2010 · Fri 20 Nov, 09:00 · Hall 2      │
│ [ Mark submitted ]                       │    │                                          │
└──────────────────────────────────────────┘    └──────────────────────────────────────────┘
        an Assignment                                     an Exam: no button
```

- **Shown at once, from the message itself.** Google advises putting the content in the message and not calling a server first, because that can delay or lose a notification. So the server encrypts the title, Course, time and place, and the phone decrypts and shows them. If it ever can't, it shows "You have a reminder. Open the app."
- **Who is reminded and when is decided by the worker, with the same rules as the email:** lead time, second reminder, quiet hours, moved Deadlines, nothing once Submitted. Phone and email are sent separately, so one failing doesn't stop the other.
- A message is dropped if it can't be delivered before the due time. A newer reminder for the same Deadline replaces the older one on the phone.
- **Mark submitted** opens the app (Android asks to unlock the phone), which saves and shows the result. Tapping the reminder opens the item. Alerts open the website's page that fixes them.
- **Lock screen:** the app marks the details as private and gives a version without them ("An Assignment is due Fri 20 Nov, 16:30"). Whether the lock screen hides them follows the phone's own "Show sensitive content" setting.
- A swiped reminder doesn't come back. The email, and Due soon and Overdue on Home, are what remain. A "Remind me later" button is added only if the Student asks for it.

**It must not go quiet unnoticed:**

- Home warns when phone reminders are off, when Android blocks them, or when the server doesn't have this phone's address. Android 13 and newer starts with notifications off, so the app asks after the first sign-in and says why.
- Each time the app opens it gives the server its current address again. This repairs a new sign-in, a changed address and an earlier failure.
- **When phone reminders stop for any reason other than the Student signing out or switching them off, one email says so:** "Your phone no longer gets reminders. Open the app and sign in." This covers a password change, 30 days without using the app, an address Google dropped, and Firebase refusing our key or failing until the due time.
- If the worker or server stops, both email and phone go quiet. The healthchecks.io emails remain the safety net.

## Sign-in

The full design is in ADR-0009. What the Student notices: the same email and password; the phone is a separate sign-in from the website; and when the server ends it (a password change, for example), the app erases everything saved and shows Sign in. Text typed in an open form stays until the Student has signed in again.

## Offline

- Home and Deadlines (and Timetable, in version 2) open from the last saved copy, with **"Offline. Last updated 14:05"** at the top. Overdue and "Due today" are worked out from the current time.
- Changes are switched off while offline. Nothing is queued: a Submitted tick that never reached the server would be worse than none.
- **Only a fixed list of fields is saved** (A9), so a field added to the server later is left out by itself. Descriptions, Exam topics, `onlineLink`, `onlineLinkFrom`, `highlightedChanges` and `recentAutoChanges` are not on it: they can hold message text, sender names or Zoom links.

## Writing Notes: the test (ticket 15)

**Can the app edit a Note without losing anything? Yes, so ticket 16 stays. It starts with 15 minutes on the real phone.** Tested on 2026-12-24 on a laptop, with made-up Notes only, in `spikes/android-note/`.

- **How it works:** each paragraph, heading, list item and code block is a text field of its own. The Note's data is changed only where the Student types, and a Note is never rebuilt from the fields.
- **Result:** with nothing typed, a Note stays identical. Otherwise only the typed part differs, also for Enter, Backspace, pasted lines and Undo in lists in lists. In 1,180 of 1,184 comparisons the Note came out exactly as in the website's editor; in the other 4 a Backspace keeps every word but puts the line somewhere else.
- **The next letter lands in the right paragraph** after Enter, Backspace, paste and Undo, on a phone-sized screen too, at its last line and far off it. The first version got this wrong; it is corrected and tested.
- **One formatted text field for the whole Note doesn't work:** it loses link addresses, empty headings and code languages, and its Undo loses the styles.
- **Compose version:** Foundation 1.12.1, the one the app already has. It is a stable release, and no new library is needed.

**What the Student will notice:**

- **Text can't be selected across two paragraphs**, so copying or deleting several at once is done on the website.
- Unless ticket 16 adds them: no Redo, no line break inside a paragraph, and a typed web address doesn't become a link.
- A Note with a shape the website's editor would never make opens read-only.

**Not proven:**

- **How the phone's own keyboard behaves:** suggestions, swipe, dictation, and Backspace at the start of a line, which relies on an invisible character in each field.
- TalkBack, and speed on the phone with a long Note.
- **Not built or tried:** the buttons for bold, headings, lists, links and code; Delete at the end of a line; turning the phone while writing; autosave; typing in Sinhala or Tamil.

## What the server needs

| Change | Version |
|---|---|
| Integration tests: signing in the way the app does; right, wrong and missing Origin; ended session | 1 |
| `phone` table: Student, session, Firebase address, and the key for that phone's messages (encrypted with the server's data key, like stored message text). It outlives its session just long enough to send the "no longer gets reminders" email | 1 |
| `phone_message` table, for the once-only rule. A reminder: once per phone, kind, Deadline and due time. An alert: once per phone and `activity_event` | 1 |
| `PUT` and `DELETE /api/v1/phone`. `withStudent()` must also pass the session's id | 1 |
| The worker sends to Firebase: one HTTPS call, signed with Node's own crypto, no new package | 1 |
| The worker also sends the alerts to the phone, by reading the alert rows in `activity_event`. The web app raises some of them (a disconnected Google Drive), so sending beside the email would miss those | 1 |
| Requests recorded from each released app, replayed in the integration tests | 1 |
| `text` on each Activity Log event, written by the server, so an old app can show new kinds of event | 2 |
| An optional `possiblyMissedId` when adding an Assignment or Exam: it resolves the message in the same request, so a lost answer can't lead to adding it twice (#199) | 2 |
| `GET /api/v1/courses/:id/class-sessions`. `course-manager.md` §7 says `GET /courses/:id` returns the classes, but the code doesn't | 3 |

Both tables are new, so the change is safe to deploy and to undo. They aren't in Export, and deleting the account erases them. The Firebase key is one more secret in the root-only `.env`, given only to the worker. Without it, phone reminders are off and everything else works.

## Testing

- **The same cases for both apps.** Overdue, the Deadline groups and "Due today" exist in TypeScript and are written again in Kotlin. Both read their test cases from the same files.
- **The same example replies.** One per route the app uses: the server's tests check that it still sends them, the app's tests that it can read them, unknown fields and kinds included.
- **Screens** are tested in CI without an emulator (Robolectric): loaded, empty, error, offline, dark, 200% text.
- **On your phone, before version 1 counts as done:** a week with at least 10 reminders (test Assignments make up the number). **All must arrive within 10 minutes of their time**, the rule the emails already have (G2). At least one comes after a night untouched, one after a restart and one after a day without opening the app. If this fails, Home says phone reminders aren't reliable on this phone, and you decide what comes next. **Skipped by the product owner on 2026-12-31:** reminders arrived with the test app on 2026-12-23, and are taken as working. Arrival on time was not measured with the released app.

## What you have to do yourself

1. ~~Your phone, and a yes to the laptop software (A10).~~ Done on 2026-12-23.
2. **Before the reminders ticket:** create a free Firebase project, separate from the Google Drive one. Add the Android app to it under the two names we give you (test and final) and send us the settings file. Put the server's key in the server's `.env`; it gets one role, which can only use Cloud Messaging.
3. **Before the signed release:**
   - **Make the signing key** with one command we give you. Keep two offline copies with the password.
   - **Open the free Google account** (A6). Register the app's final name with the key; the name can't be changed later. **Then add your phone:** scan the QR code in Google's console with it, confirm that you trust the developer, and type the code the phone shows into the console.
   - **Create the `android-release` environment on GitHub:** reviewer you, "Prevent self-review" **off** (you are the only account, so it would lock you out), administrator bypass **off**, branch `main` only. The key and password go only in there.
   - **Switch on release immutability on GitHub** (Settings → Releases), before version 1: then nobody can swap a published APK.
4. **For each release:** press Approve on GitHub, then download and install the APK. The first time, allow your browser to install apps; you can switch that off afterwards.

## Changes to the approved documents

Made on 2026-12-23, with the approval.

| Document | Before | Now |
|---|---|---|
| CONTEXT.md, *Problem* | "puts them in one web app" | "puts them in one place" |
| CONTEXT.md, *Daily Digest* | reminders are emails | Add "With the Android app signed in, the Final Reminder, the second reminder and alerts that need action also reach the phone. The email is always sent." |
| CONTEXT.md, *Security and data* | nothing about a phone | Add "The Android app keeps its session encrypted and saves only what is needed to read Deadlines and classes offline, never WhatsApp text. Phone reminders pass through Google encrypted." |
| CONTEXT.md, *Milestones* | ends at M5 | Add "**M6**: the Android app (`docs/designs/android-app.md`), a second front end; the website stays." |
| CONTEXT.md, *Out of scope for v1* | "push notifications (the Daily Digest is the reminder)", "installing the app on a phone (PWA)" | Remove the first. Change the second to "an installable web app (PWA)". |
| GLOSSARY.md | *Final Reminder*: "The email a Student receives 4 hours before a Deadline." | "The email a Student receives before a Deadline (4 hours by default)." Add **Phone reminder**: "A Final Reminder, second reminder or alert shown on the phone by the Android app, in addition to the email." _Avoid_: push, notification |
| `course-manager.md`, G2 and *Non-Goals* | "brought back in time, by email"; "Email is the only reminder channel." | Point to this document. |
| `settings.md`, *Quiet hours* | "no email is sent inside them" | "no email or phone reminder is sent inside them" |
| `design-system.md` §2.3, §3 | 44 px touch targets | Add "48 dp in the Android app". |
| ADR-0001 | the external services; "browser only" | Point to ADR-0005 (Firebase) and ADR-0009 (sign-in). |
| ADR-0005 | "Push notifications / an installable PWA: out of scope for v1." | Add an amendment: "**Phone reminders through Firebase, in addition to email (#75).** Google sees that a message was sent and when; the text is encrypted by our server for that phone. Alarms set by the phone itself were rejected: they miss a Deadline that a group message adds or moves while the app is closed." |
| CLAUDE.md, *Working agreement* | nothing about releases | Add "Agents never approve an Android release." |

## Risks

| Risk | What limits it | What remains |
|---|---|---|
| You trust a phone reminder that never comes | Email always sent; the warnings and the email above | The phone's maker may still hold one back |
| Google's install rules change again (they did during 2026) | Registered from the start; a USB cable always works | Some extra steps one day |
| The same rules written twice drift apart, or a server change breaks the installed app | Shared test cases, example replies and recorded requests, all in CI | A case nobody wrote |
| A lost, unlocked phone | A password change cuts it off at its next request; no WhatsApp text is saved | What was on the screen or saved until then |
| The signing key leaks | The protected job (A7); a fake update would still have to be installed by hand | A new key; Google allows several for one name |
| **You lose the signing key** | Two offline copies. Your data is safe on the server | A new key has to be added in Google's console, or the app gets a new name; then you uninstall and install again |
| The Firebase key leaks | It can only use Cloud Messaging. Without the phone's own key, a fake message shows only "You have a reminder" | False alarms until the key is replaced |

## What could not be confirmed

- **How strictly your phone stops background apps.** Only the week's test could show it, and it was skipped (see *Testing*).
- **When Google's rules reach Sri Lanka**, and whether the free account can be opened from there. Google says "available for everyone", with no list of countries and no age rule that we found.
- **Whether a reset phone must be added again**, and whether a registered app installs from GitHub with no extra step.
- **How long Firebase keeps today's message format.** Android's documentation already calls it deprecated; we found no end date. The new one is still a preview, and the server can switch to it before the app does. **Checked again on 2026-12-23, when the ticket started:** Google's page for the new format (`android_v2`) still says "This feature is a preview release", so we use today's: `message.android`, data only.
- **What Firebase calls an address (found on 2026-12-23, not in the approved text).** Its "registration tokens" are now deprecated. The phone's "Firebase address" is the Firebase installation id (FID), sent as `message.fid`; the app gets it with `register()` and `onRegistered`.
- **How much memory sending adds to the worker.** Measured in that ticket.

## Not included

iPhone; tablets and watches; home screen widgets; changing things offline; the Play Store; a second Student; the Daily Digest on the phone; reading WhatsApp on the phone itself; links in emails opening the app; a list of signed-in devices.

## Sources

Checked on 2026-12-23.

- **Install rules:** [Google's 2027 plan](https://developer.android.com/blog/posts/android-developer-verification-2027) · [free account](https://developer.android.com/developer-verification/guides/limited-distribution) · [adding a phone](https://support.google.com/android-developer-console/answer/17131204) · [registering a name](https://support.google.com/android-developer-console/answer/16640821) · [adding a key](https://support.google.com/android-developer-console/answer/16641418) · [the phone setting](https://support.google.com/android/answer/17588095) · [questions and answers](https://developer.android.com/developer-verification/guides/faq) · [allowing a browser to install](https://developer.android.com/studio/publish)
- **Phone reminders:** [show it at once](https://firebase.google.com/docs/cloud-messaging/android-message-priority) · [encrypting the text](https://firebase.google.com/docs/cloud-messaging/encryption) · [the new format, preview](https://firebase.google.com/docs/cloud-messaging/send/v2-api) · [the old one is deprecated](https://developer.android.com/training/monitoring-device-state/doze-standby) · [when the address changes](https://firebase.google.com/docs/cloud-messaging/manage-tokens) · [installation ids instead of tokens](https://firebase.google.com/docs/cloud-messaging/migrate/tokens-to-fids) · [the settings file](https://firebase.google.com/docs/android/setup) · [lock screen](https://developer.android.com/develop/ui/views/notifications/build-notification) · [permission](https://developer.android.com/develop/ui/views/notifications/notification-permission) · [price](https://firebase.google.com/pricing)
- **Safety on the phone:** [Keystore](https://developer.android.com/privacy-and-security/keystore) · [backups](https://developer.android.com/identity/data/autobackup)
- **Signing:** [app signing](https://developer.android.com/studio/publish/app-signing) · [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) · [approving through the API](https://docs.github.com/en/rest/actions/workflow-runs)
- **Building:** [Java for Robolectric](https://robolectric.org/compatibility_table/) · [Android Gradle Plugin 9.5](https://developer.android.com/build/releases/agp-9-5-0-release-notes) · [Android Studio's minimum](https://developer.android.com/studio/install) · [formatted text input](https://developer.android.com/develop/ui/compose/text/rich-text-input) · [Compose Foundation versions](https://developer.android.com/jetpack/androidx/releases/compose-foundation)
