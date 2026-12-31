# Releasing the Android app

For the product owner and for agents (#194, A6 and A7 in [`docs/designs/android-app.md`](../designs/android-app.md)). A release is one signed APK on GitHub Releases, under a tag such as `android-5`. The app itself says on Home when there is a newer one.

**Agents never approve a release, by any tool. Only the product owner does.**

**Never paste the key or its password into a chat, an issue or a log.** No agent needs to see them.

## 1. The key

The signing key is one file, `release.p12`, and a password. Android installs an update only if it is signed with the same key as the app on the phone.

- **Made with:** *(the product owner writes the `keytool` command here, `-validity` included, without the password)*
- **SHA-256 of its certificate:** `9E:83:2B:CB:27:D0:BE:91:DD:05:14:E0:A0:6D:4A:3F:20:3A:ED:AD:05:08:D3:E5:00:9E:DF:26:C3:FC:D5:9A` (read from the key by the product owner on 2026-12-30; public, because every signed APK carries it)
- **Valid until:** 10 May 2054 (read from version 1's APK). It is a 4096-bit RSA key. Android recommends at least 25 years.
- **Two offline copies**, each with the password beside it.

Check both copies before the first install, while a new key still costs almost nothing. In your own terminal, once for each copy, without a pipe (with one, `keytool` may show the password as you type it):

```bash
~/Android/jdk-21/bin/keytool -list -v -alias course-manager -keystore <the copy>/release.p12
```

Each must open, show the same `SHA256:` as Google's console, and be valid long enough. If one doesn't, stop.

The SHA-256 is also in `.github/workflows/android-release.yml` as `CERT_SHA256`. Until the real one is there, signing fails on purpose. If Google's console wants the certificate as a file:

```bash
~/Android/jdk-21/bin/keytool -exportcert -rfc -alias course-manager -keystore <the copy>/release.p12 -file ~/course-manager.pem
```

## 2. The two GitHub settings

### The `android-release` environment

It holds the key and its password, and gives them only to a run on `main` that the product owner has approved.

| Setting | Value |
|---|---|
| Required reviewers | the product owner, no one else |
| Prevent self-review | off: theirs is the only account, so it would lock them out |
| Administrators may bypass the rules | **off** |
| Wait timer | 0 |
| Branches | `main` only |
| Secrets | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` |

Look at it first. The first command must print `false true false piragenth-satkunananthan`, the second `branch main`:

```bash
gh api repos/piragenth-satkunananthan/Course-manager/environments/android-release --jq '[.can_admins_bypass, .deployment_branch_policy.custom_branch_policies, (.protection_rules[] | select(.type == "required_reviewers") | .prevent_self_review, (.reviewers[] | .reviewer.login))] | map(tostring) | join(" ")'
gh api repos/piragenth-satkunananthan/Course-manager/environments/android-release/deployment-branch-policies --jq '[.branch_policies[] | .type + " " + .name] | join(", ")'
```

If it is gone (404), make it again **before** the workflow runs: GitHub makes a missing environment by itself, without any rules.

```bash
gh api user --jq '{wait_timer: 0, prevent_self_review: false, can_admins_bypass: false, reviewers: [{type: "User", id: .id}], deployment_branch_policy: {protected_branches: false, custom_branch_policies: true}}' | gh api -X PUT repos/piragenth-satkunananthan/Course-manager/environments/android-release --input -
gh api -X POST repos/piragenth-satkunananthan/Course-manager/environments/android-release/deployment-branch-policies -f name=main -f type=branch
```

GitHub's documentation doesn't list `can_admins_bypass` for the first call, so look at it again afterwards. If it says `true`: Settings → Environments → android-release → untick **Allow administrators to bypass configured protection rules**.

### Release immutability

Settings → scroll down to **Releases** → **Enable release immutability**, or the first command. The second must then print `true` (GitHub answers 404 while it is off).

```bash
gh api -X PUT repos/piragenth-satkunananthan/Course-manager/immutable-releases
gh api repos/piragenth-satkunananthan/Course-manager/immutable-releases --jq .enabled
```

**Switch it on before version 1.** It doesn't cover releases made earlier. From then on nobody can swap a published APK or move its tag, and the tag's name can't be used again, even after the release is deleted.

### The two secrets

The product owner sets them in their own terminal, not through an agent:

```bash
base64 -w0 <the key's folder>/release.p12 | gh secret set ANDROID_KEYSTORE_BASE64 --env android-release --repo piragenth-satkunananthan/Course-manager
gh secret set ANDROID_KEYSTORE_PASSWORD --env android-release --repo piragenth-satkunananthan/Course-manager
```

The second asks **Paste your secret:** and doesn't show it. Never add `--body` or put `echo` in front: both leave the password in the shell's history. A wrong password or file does no harm: signing stops, nothing is published, and you run the command again.

To see that both are there, and that the repository itself has no `ANDROID_` secret:

```bash
gh secret list --env android-release --repo piragenth-satkunananthan/Course-manager
gh secret list --repo piragenth-satkunananthan/Course-manager
```

### What this guarantees, and what it doesn't

- **It does:** only a run on `main` that names `android-release` gets the key, and only after an approval from the product owner's account. A pull request or another branch can't get it. A published APK can't be swapped.
- **It doesn't** prove that a person pressed Approve. A program signed in to that account can approve too. That is why agents never do.
- **It doesn't** limit what an approved run does. **A changed script could give the key away, and it would look like any other release.** That is why you look at two pages first (part 3).
- The workflow checks the environment's settings at every run. That finds mistakes. It doesn't stop someone who can change the settings.

## 3. Release

1. **For the very first release, leave the version at 1:** it is already recorded. For every later one, raise `versionCode` in `android/app/build.gradle.kts`, record what the app sends (`RECORD=1`, see `android/README.md`), and merge. If the change needs something new from the server, wait until the server has it.
2. Cancel any run of **Android release** that still waits. Then Actions → **Android release** → **Run workflow** on `main`. An agent may do both.
3. The agent sends the product owner **the link to that one run**, and names every change to `.github/workflows/` and `android/release/` since the last release, or says there was none.
4. If something in `android/` or `.github/workflows/` is merged while a run waits, whoever merges it cancels that run and starts a new one. The old one would refuse to publish.
5. **The product owner checks three things before approving:**
   - The run is called **Android release**, and you expected it. Reject any other workflow that asks for `android-release`.
   - Its page shows the right version and last change.
   - Two history pages show nothing newer than the last release that you weren't told about: [the workflows](https://github.com/piragenth-satkunananthan/Course-manager/commits/main/.github/workflows) and [the release scripts](https://github.com/piragenth-satkunananthan/Course-manager/commits/main/android/release). For version 1, have both folders explained to you once.
6. All right? Open the run → **Review deployments** → tick `android-release` → **Approve and deploy**. Otherwise **Reject**.
7. **Install only when the whole run is green.** If it says `immutable=false`, don't install: switch release immutability on, raise `versionCode` and release again.

## 4. First install

The test build stays on the phone until the new app is known to install. Write down every question and warning for part 8.

1. Turn Auto Blocker off: Settings → **Security and privacy** → **Auto Blocker**.
2. In the phone's browser open <https://github.com/piragenth-satkunananthan/Course-manager/releases/latest>. It must show the version whose run was green (part 3, step 7). Download the APK and open it. Allow the browser to install apps when asked.
3. Open the new app only as far as its Sign in screen. If the install is refused, stop: the test build still works and still gets reminders.
4. In **Course-manager (test)**: **⋮** → App settings → **Sign out**, then remove it. With both signed in, every reminder comes twice. If you remove it without signing out, one email comes later that says this phone no longer gets reminders.
5. Sign in to the new app, allow reminders, and add it to **Never sleeping apps** (the path is in [`android-test-build.md`](android-test-build.md), part 4).
6. Take the browser's permission to install apps away again, and turn Auto Blocker on.

## 5. Update

Tap **Download** on Home and open the file. You stay signed in. The app asks GitHub at most once a day, so the line can come a day after the release.

Samsung says that such an app can't be updated while Auto Blocker is on, so turn it off for this too, then on again. The browser needs its permission again as well.

## 6. A new or reset phone

Add it in Google's Android Developer Console, under Devices. The link lasts 7 days, and 50 phones is the limit. If the phone says "Android device required", install Google's app **Android Developer Verifier** from the Play Store; that helped on 2026-12-23.

Google's page doesn't say whether a reset phone must be added again. Look at the list, and add it if the install is refused.

## 7. A lost or leaked key

Nothing on the server is lost. **Not tried yet:**

1. Make a new key, with two offline copies.
2. Google says that one name can have several keys: Package names → the app → Upload APK. The APK needs their snippet in `assets/adi-registration.properties` and is signed with the new key.
3. Change both secrets (part 2), and `CERT_SHA256` in the workflow.
4. If the key leaked, also remove the old one at Google if the console allows it. A new key alone doesn't stop the old one.
5. Release. Android doesn't install it over the old app, so sign out, remove the app, install and sign in.

## 8. What Google asked for on the way

**Version 1, installed on 31 December 2026** on a Galaxy A06 with Android 16:

- The phone showed one warning and offered to scan the app. The product owner continued without scanning, and the app installed. The warning's exact words weren't written down.
- The new app signed in, and the server had its address for reminders at once.
- The test build was removed without signing out first, so the server still had its address. The next reminder sent there finds out, and one email may say that a phone no longer gets reminders (part 4, step 4).

## 9. Only Android releases in this repository

The app asks GitHub for the newest release of all. A release of another kind would hide ours.
