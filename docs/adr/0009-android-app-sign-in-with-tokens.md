# The Android app signs in with its own session token, sent the way a browser sends it

**Status:** Proposed. Waiting for the product owner's approval, with the spec in `docs/designs/android-app.md` (A8, A9). Ticket #75.

The Android app is a second front end to the same server and `/api/v1`. Today only browsers sign in: Better Auth keeps the session token in an HTTP-only cookie, and every write must carry our own address in the `Origin` header, which stops other websites from acting in the Student's name. #75 assumed the app would need bearer tokens (`Authorization: Bearer …`) and a change to that write check. Neither turned out to be needed.

## Decision

- **The app signs in through the same route as the website** (`POST /api/auth/sign-in/email`) and gets **its own session**, a row of its own, with the same 30 days extended by use and the same sign-in limits.
- **It sends that session token as the `Cookie` header, and our address as `Origin`.** The server's sign-in code and write check don't change. Better Auth's own guide for its mobile plugin (Expo) sends the session the same way.
- **On the phone the token is encrypted with an AES-256-GCM key in Android Keystore**, which can't be copied off the phone, and stored in the app's no-backup folder. If it can't be decrypted, it is deleted and the Student signs in again. The password is never stored.
- **The app stores the cookies the server sends, without knowing their names, and ignores their expiry date.** Only a 401 means signed out.
- **On any 401 the app erases the token and all saved data and shows Sign in.** So everything that ends a session on the server also cuts off the phone: a password change, a password reset and deleting the account. **If the phone is lost, changing the password on the website signs it out**, as it already does for every other device.
- **The token goes only to our own server over HTTPS.** Files are fetched from Azure by a separate connection that has no access to it. Certificates are not pinned: Caddy renews them automatically, and a pinned one would cut the app off.
- **No fingerprint or PIN in the app.** The phone's own lock protects it, and a key tied to a fingerprint couldn't be used to decrypt a reminder in the background.

## Checked

With the installed Better Auth (1.7.27) in memory, on 2026-12-23:

| Request | No plugin (today) | `bearer()` | `bearer({ requireSignature: true })` |
|---|---|---|---|
| Change password or sign out, cookie and our `Origin` | works | works | works |
| Sign out, cookie and no `Origin` | refused (403) | refused (403) | refused (403) |
| The old session after a password change | signed out | signed out | signed out |
| The token that sign-in returns in its body, used as a bearer token | refused | **signed in** | refused |
| A usable token in a response header that page scripts can read | no | **yes** | **yes** |
| A valid cookie with a made-up bearer token | signed in by the cookie | signed in by the cookie | signed in by the cookie |

Not checked: our own `/api/v1` routes, Caddy, and a real phone. The first ticket does that.

## Considered options

- **Better Auth's bearer plugin, as #75 says:** rejected. It works, but switching it on also changes the website: a usable 30-day token appears in replies that page scripts can read, which the HTTP-only cookie prevents today. Making it safe takes three guards: signed tokens only, removing that header from browser replies, and skipping the `Origin` check only for requests that carry a bearer token **and no cookie**. More code and more to review, for no gain to the Student.
- **Dropping the `Origin` check for the app, by its user agent or a special header:** rejected. It makes an exception in the one rule that protects the website's writes.
- **A long-lived API key for the phone, like the recorder's token (ADR-0008):** rejected. It would need its own table, expiry and sign-out, all of which a session already has.
- **Signing in through the browser and handing the session to the app:** rejected. More steps for the Student and a new hand-over to protect. It makes sense for signing in with another company's account, which we don't have.
- **`EncryptedSharedPreferences` for storing the token:** rejected. Google has deprecated the whole library in favour of using Android Keystore directly.
- **A "Sign out other devices" button on the website:** left out. A password change already does it, and losing a phone is a good reason to change the password.

## Consequences

- Sending `Origin` from the app opens nothing new. The check protects a browser from other websites; a program outside a browser could always send any header, and still needs a valid session.
- The app depends on Better Auth accepting its cookie from a program that isn't a browser. If an upgrade changes the cookie, the worst case is signing in again. An integration test signs in the way the app does, so CI notices.
- A session taken from an unlocked or hacked phone gives full access until it is ended. Keystore stops the key being copied, not misuse on the phone itself. The remedy is a password change.
- A password change on the website also signs the phone out, and it gets no phone reminders until the Student signs in again. The email reminders continue, and one email says the phone has stopped.
- Bearer tokens can still be added later, with the three guards above, if something that can't send a cookie ever needs the API.
