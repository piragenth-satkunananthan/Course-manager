# Course-manager for Android

The phone app: [`docs/designs/android-app.md`](../docs/designs/android-app.md), sign-in in [ADR-0009](../docs/adr/0009-android-app-sign-in-with-tokens.md).

## Build and test

Needs Java 21 and the Android SDK (`platforms;android-37.0`, `build-tools;37.0.0`, `platform-tools`).

```bash
export JAVA_HOME=~/Android/jdk-21 ANDROID_HOME=~/Android/Sdk
./gradlew testDebugUnitTest lintDebug      # everything CI checks, without a phone or an emulator
./gradlew installDebug                     # the test build, on a phone connected by USB
./gradlew assembleRelease                  # the release build, unsigned
./gradlew --stop                           # frees the memory
```

`LOOKS=/some/folder ./gradlew testDebugUnitTest --rerun` also saves a picture of each screen there: light, dark and 200% text.

The test build is `dev.piragenth.coursemanager.test`. Only a release from GitHub is ever installed under the final name.

## Release

[`docs/runbooks/android-release.md`](../docs/runbooks/android-release.md). `.github/workflows/android-release.yml` is started by hand on `main`, builds the APK, waits for the product owner, then signs and publishes it with the scripts in `release/`. **Agents never approve a release.**

- **`versionCode`** in `app/build.gradle.kts` is the whole version. The first release is 1. Raise it by hand for each later one, on a line of its own: the scripts read it.
- **`RECORD=1 ./gradlew testDebugUnitTest --tests '*RecordedRequestsTest' --rerun`** writes everything the app sends to `tests/app-requests/<versionCode>.json`. Do it after a new `versionCode`, and after any change to a request. CI sends the requests of every version to the server again, so an old app keeps working. The file of a released version is never changed.

## Where things are

| Folder | What |
|---|---|
| `api/` | `ApiClient`: the only code that talks to the server. `get`, `post`, `put`, `patch` and `delete` for `/api/v1`, `link` for a file's address, `stream` for an answer in pieces, signing in and out |
| `session/` | `Sessions`: whether the Student is signed in. `SessionStore`: the encrypted file |
| `reminders/` | `PhoneReminders`: whether the server may send this phone reminders. `ReminderNotifications`: shows one from its encrypted message, without calling the server. `ReminderService`: what Firebase calls |
| `updates/` | `Updates`: asks GitHub at most once a day whether there is a newer version. Off in the test build |
| `ui/notes/edit/` | Writing a Note. `NoteTree` changes the Note's own JSON, only where the Student types. `NoteEditor` gives each paragraph a field of its own. `NoteSaver` saves by itself, as `src/lib/autosave.ts` does. Unsaved text is never written to the phone |
| `files/` | `StoredFiles` fetches an Attachment or a Class File: `ApiClient.link` asks our server where it is, and a connection without the session gets it. `OpenedFiles` keeps it in the cache until sign-out, at most 100 MB. `Uploader` adds files to a Note: it asks our server for a place, puts the file there without the session, and lets the server check it. `OpenFile` starts the phone's viewer |
| `ui/` | `App`: Sign in or the signed-in screens, and their routes. `Links`: which screen a link of the website opens. `StudentViewModel`: what they all show, and every change. One folder per screen |
| `ui/settings/` | App settings, and `ReminderTimes`: the website's reminder settings, read on their own and in memory only. A save sends only what was chosen |
| `ui/timetable/` | The day and month. `ClassDraft`: the open form for one class. `ClassChanges`: sends a cancel, a move, an extra class or a Zoom link; after an answer that got lost it looks before it sends again |
| `ui/ask/` | `Chat`: the chat with the Assistant, in memory only. A question is sent once; when the connection drops, it looks for the answer at `/assistant/chat` instead of asking again |
| `ui/search/` | `Search`: the words and what was found, in memory only |
| `ui/activity/` | `ActivityLog`: the Activity Log's pages. In memory only: nothing of it is ever written to the phone or a log |
| `ui/theme/` | `Colour`: the website's colours. `AppTheme`: Material's parts in them |

- **A new screen** gets a route and a `composable` in `ui/App.kt`, a view model that takes `ApiClient`, and its states in `EveryLookTest`. One that shows what `StudentViewModel` loads, and needs a request of its own, adds it to `Wanted` there: then refresh, offline and retry work as everywhere.
- **A new API call** is `api.get<Reply>("/path")`. A 401 erases the session and shows Sign in by itself.
- **The server's address** is in `app/build.gradle.kts` and nowhere else.
- **Firebase's settings** are in `app/google-services.json`, for both app names. They are public by design and hold no key of the server's. The build reads them into `BuildConfig`, without Google's plugin. Nothing reaches Google before the Student has agreed to reminders.
- **Versions** are pinned in `gradle/libs.versions.toml`. Icons are [Lucide](https://lucide.dev) (ISC licence).
