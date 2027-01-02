# Settings design: more control for the Student

> **Status: approved by the product owner on 2026-11-26 (U44–U47).** Built before M2.

The Student asked for a Settings page they can customise as much as possible: notification times, the AI key and model, and a way to see whether the AI is working. Today Settings has three sections (Semesters, WhatsApp with the Auto Changes switch, Account), and the digest time, digest range, reminder lead time and the AI key are fixed.

Every new setting starts at **today's behaviour**, so nothing changes until the Student changes it. Times are Asia/Colombo.

## Layout

One page with a section list (a side list on desktop, a jump list at the top on phones):

1. Notifications (new)
2. AI (new)
3. Email and alerts (new)
4. Dashboard (new)
5. Defaults (new)
6. Semesters (existing)
7. WhatsApp (existing)
8. Account (existing)

Later sections, as built: after Notifications comes Weekly review (#269); after WhatsApp come Calendar Feed (#60), Online classes (#126), Appearance (#43) and Your data (#61), then Account.

Each section saves on its own with a Save button (U7 conflict rule) and shows "Saved" on success. Notifications, Defaults and Dashboard also have "Reset to default". Until it is saved, "Not saved yet" stands beside the button, and a link to another page or closing the tab asks first (#242). The browser's own Back button inside the app can't be asked about.

## Settings

| Section | Setting | Choices | Default (today) |
|---|---|---|---|
| Notifications | Daily Digest | On / off, and a send time 05:00–11:00 in 30-minute steps | On, 07:00 |
| Notifications | Digest covers | the next 1–7 days | 2 days |
| Notifications | Final Reminder | 1 h, 2 h, 4 h, 8 h, 1 day before | 4 h |
| Notifications | Second reminder | off, or 1 day / 2 days / 1 week before | off |
| Notifications | Quiet hours | off, or a start and end time | off |
| AI | Status | read-only: working / delayed / stopped, last success, messages waiting, the last error; a "Test AI now" button | – |
| AI | API key | paste a new NVIDIA NIM key; shown only as `••••last4` | the server's key |
| AI | Model | a list of the models the key can use | `nvidia/nemotron-3.5-super-vl-120b-a12b` (the server's `NIM_MODEL`) |
| Email and alerts | Send emails to | an email address, confirmed by a link sent to it | the login email |
| Email and alerts | Alerts | on/off per kind: WhatsApp disconnected, AI failing, too many changes in one batch, an online class not recorded or Google Drive almost full (#129) | all on |
| Online classes | Smoothness (#232) | Standard (15 frames a second) / Smooth (25) | Standard |
| Online classes | Picture quality (#232) | Small file / Standard / High (x264 CRF 28 / 23 / 18); the resolution stays the same | Standard |
| Online classes | Name in Zoom (#236) | 1–40 characters | the account's name |
| Defaults | Default due time | when a message gives a due date but no time | 23:59 |
| Defaults | Week starts on | Monday / Sunday | Monday |
| Defaults | Time format | 24-hour (14:00) / 12-hour (2:00 pm) | 24-hour |
| Dashboard | Due soon covers | the next 3–30 days | 14 days |
| Dashboard | Sections | show/hide and order: Overdue, Today and tomorrow (#247), Due soon, TBA Exams, Check these, Recent changes | all shown, today's order |

## Rules

- **Quiet hours:** no email or phone reminder is sent inside them. A Final Reminder that would fall inside is sent just before quiet hours start; the digest time can't be set inside them. Alerts that need action now (WhatsApp logged out, AI key refused, a reminder that couldn't be sent) are still sent: missing them is how deadlines are missed.
- **Too late to come before quiet hours:** a reminder whose time has already passed (a Deadline added at night, quiet hours turned on later, a missed tick) is sent at once, even inside quiet hours: a Deadline that close is urgent (product owner, 2026-11-26). A digest that hasn't gone out by the time quiet hours begin isn't sent that day.
- **Second reminder:** it must come before the Final Reminder (a longer lead time). the same email as the Final Reminder ("Due in 1 day: …"), each logged once per Deadline and due time, as today.
- **Alerts that can't be turned off:** the healthchecks.io emails (worker or backup stopped) come from outside the app, and "a reminder couldn't be sent", "Google Drive disconnected" (#126) and the recorder VM not starting or not shutting down (#129: it costs money) and "your phone no longer gets reminders" (#193) stay on. The Settings page says so for the reminder alert.
- **Alerts in quiet hours (as built):** "too many changes in one batch" (`ai_overflow`) and "the AI has been failing for over an hour" (`ai_outage`), an online class that wasn't recorded (`recording_failed`) and Google Drive almost full (`drive_almost_full`, #129) wait and are emailed when quiet hours end; every other alert is emailed at once. The phone follows the same rule (#193). The email "your phone no longer gets reminders" waits too, and isn't sent if the phone is back by then.
- **Email address:** the new address is used only after its confirmation link is opened; until then, emails go to the old one. Sign-in still uses the login email.
- **Default due time:** applies to new Assignments only (from the AI and the Add form); existing ones keep their times. It is filled in when such an Assignment is created with no time; the AI prompt is unchanged, so no eval runs (product owner, 2026-11-26). "None" keeps the original meaning: no time stored, counted as 23:59.
- **Week starts on and time format:** display only: the week grid, the month view, the Deadlines lists' "This week", and times in the app and in emails. Date pickers are the browser's own and follow it. Data is unchanged.
- **Recording settings (#232):** one choice for every Course, saved at once, used from the next class given to the recorder. The recorder takes only these values and records anything else as Standard. The chat can't change them.
- **Name in Zoom (#236):** the name the recorder joins with, exactly as typed; until then the account's own. "(recorder)" is no longer added (product owner, 2026-12-27; it was D7 of spec #124), so the settings and the question before a Course is recorded say that Zoom doesn't show the class that it is recording. 1–40 characters in any script. Refused: invisible characters, and the phrases the recorder tells Zoom's screens apart by, because its own name is on those screens (a test compares the list with `recorder/lib.sh`). The recorder gets it with the class, up to 15 minutes before the start, and keeps it for that class; the settings say so. The chat can't change it.
- **Dashboard sections:** Overdue can be moved but not hidden (it's how missed deadlines show).

### The AI key and model (security; needs ADR-0007)

ADR-0002 keeps secrets in a root-only file on the VM. Letting the Student change the key in the app means:

- The key is stored in the database **encrypted with the existing data key** (the one that encrypts WhatsApp keys, kept off the database). It is never sent back to the browser, logged or exported.
- Saving a key first calls NIM's model list with it; a refused key isn't saved.
- The worker checks for a new key or model each minute and switches without a restart; the server file's key stays as the fallback, and "Use the server's key" removes the saved one.
- **Model:** the list comes from NIM. Changing the model shows a warning that the AI test set has only been passed on the pinned model, and runs "Test AI now" on the new one; the previous model is one tap away ("Switch back"). The model and prompt version are recorded on each AI batch, as today.

### "Test AI now"

Sends one short request to NIM with the current key and model and shows the result in seconds ("Working: answered in 0.8 s" or the error in plain words). It changes nothing and is rate-limited to once every 10 seconds.

## Data

One migration (expand-only): settings columns on the existing per-Student settings row (where `auto_changes_paused` lives), plus `nim_api_key_enc`, `nim_model`, `nim_model_previous` (for "Switch back"), `notify_email`, `notify_email_pending` with its confirmation token, and the dashboard layout as a small JSON array. The second reminder needs one more email-log kind.

## Changes to approved requirements

These need the product owner's OK (this document's approval) and become decisions U44 and on: the digest time, digest range, reminder lead time and default due time become settings (CONTEXT.md and design §8 say 07:00, 2 days, 4 h and 23:59); quiet hours delay or bring forward emails; the AI key can live in the database (ADR-0002 → ADR-0007).

## Tickets (build order)

1. **Settings layout and Notifications:** the section list; digest on/off, time and range; Final Reminder lead time; second reminder; quiet hours. Migration. Scheduler reads the settings.
2. **AI status and "Test AI now".**
3. **AI key and model in Settings:** ADR-0007; encrypted key; model list; switch-back.
4. **Email and alerts:** a confirmed email address; alert kinds on/off.
5. **Defaults:** default due time (filled in on create; no prompt change), week start, time format.
6. **Dashboard:** Due soon range; section show/hide and order.

Each ticket: unit tests for the rules, integration tests for the API and scheduler, e2e at phone and desktop sizes.
