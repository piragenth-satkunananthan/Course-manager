# Trying the Android app's test build on your phone

For the product owner (#191, #195). It takes about 10 minutes. The test build uses the real site and your real account, so a tick in it is a real tick. On the phone it is called **Course-manager (test)** and has an id of its own, so it never gets in the way of the real app later.

You need the phone (Android 13 or newer), a USB cable that carries data, and the laptop that has the project.

## 1. Let the laptop install on the phone (once)

On a Samsung phone:

1. Settings → **About phone** → **Software information** → tap **Build number** seven times, and enter your PIN. The same page shows the Android version: it must be 13 or newer.
2. Settings → **Developer options** (at the very end) → turn on **USB debugging**. If it is grey, first turn off Settings → **Security and privacy** → **Auto Blocker**.
3. Connect the cable. The phone asks **Allow USB debugging?** Tap **Allow**, without "Always allow from this computer".

## 2. Build and install

On the laptop, in the project's folder:

```bash
export JAVA_HOME=$HOME/Android/jdk-21 ANDROID_HOME=$HOME/Android/Sdk
cd android
./gradlew assembleDebug
$ANDROID_HOME/platform-tools/adb devices      # shows one line that ends in "device"
$ANDROID_HOME/platform-tools/adb install -r app/build/outputs/apk/debug/app-debug.apk
```

"unauthorized" in the list means the question on the phone is still waiting. If the phone warns about an app from an unknown developer, that is this app: choose to install it.

## 3. What to check

| | Do this | It should |
|---|---|---|
| 1 | Open the app and type a wrong password | say "Email or password is incorrect" |
| 2 | Sign in with your real password; try your password manager too | show Home |
| 3 | Compare Home with the website's dashboard | have the same sections, in the same order, with the same Deadlines |
| 4 | Tick an Assignment Submitted, then look at the website | be ticked there too. Tap again to take it back |
| 5 | Tap **+**, add an Assignment without a time, then look at the website | be on the website too, as "time not announced" (or with your default due time) |
| 6 | Add one on the website, refresh the app, tap it, then **Edit** and change its title | show the new title on the website |
| 7 | Tap both, then **Delete** | ask first, then be gone from both |
| 8 | Turn on airplane mode and tick one | go back, and say that nothing was changed |
| 9 | Still in airplane mode, close the app, open it, and look at Deadlines too | show both, with "Offline. Last updated …" and the ticks off |
| 10 | Turn airplane mode off and tap **Try again** | work as before |
| 11 | Turn on the phone's dark mode, then its largest text | stay easy to read, with nothing cut off |
| 12 | Close the app, restart the phone, open the app | still be signed in |
| 13 | Change your password on the website, then refresh Home | show "You were signed out. Sign in again." |
| 14 | Sign in again, then App settings → **Sign out** | show Sign in |

Write down what is wrong or unclear, with a screenshot if you can. Your screenshots show your real Courses and messages: don't put them in a GitHub issue, because the repository is public.

## 4. Afterwards

- **Turn USB debugging off**, and Auto Blocker on again. A test build is open to inspection: with USB debugging on, someone with your unlocked phone and a cable could copy your session out of it.
- Remove the test build when you no longer need it. Signing out first ends its session on the server.
- Lost the phone? Change your password on the website. That signs every device out.
