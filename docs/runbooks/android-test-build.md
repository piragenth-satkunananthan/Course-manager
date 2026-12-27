# Trying the Android app's test build on your phone

For the product owner (#191, #192, #193, #195, #198, #199, #208, #209, #210, #211, #212). It takes about 10 minutes, part 5 needs a day with classes, part 6 needs changes the AI made, and part 4 needs a phone that is left alone for a while. The test build uses the real site and your real account, so a tick in it is a real tick. On the phone it is called **Course-manager (test)** and has an id of its own, so it can be installed beside the real app. **Once the real app is on the phone, tap Not now when the test build asks about reminders, or every reminder comes twice. When you have finished, sign out in it and remove it.**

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
| 2 | Sign in with your real password; try your password manager too | show Home, and ask about reminders (part 4) |
| 3 | Compare Home with the website's dashboard | have the same sections, in the same order, with the same Deadlines |
| 4 | Tick an Assignment Submitted, then look at the website | be ticked there too. Tap again to take it back |
| 5 | Tap **+**, then **Add Assignment**, and add one without a time, then look at the website | be on the website too, as "time not announced" (or with your default due time) |
| 6 | Add one on the website, refresh the app, tap it, then **Edit** and change its title | show the new title on the website |
| 7 | Tap both, then **Delete** | ask first, then be gone from both |
| 8 | Turn on airplane mode and tick one | go back, and say that nothing was changed |
| 9 | Still in airplane mode, close the app, open it, and look at Deadlines too | show both, with "Offline. Last updated …" and the ticks off |
| 10 | Turn airplane mode off and tap **Try again** | work as before |
| 11 | Turn on the phone's dark mode, then its largest text | stay easy to read, with nothing cut off |
| 12 | Close the app, restart the phone, open the app | still be signed in |
| 13 | Change your password on the website, then refresh Home | show "You were signed out. Sign in again." |
| 14 | Sign in again, then **⋮** → App settings → **Sign out** | show Sign in |

Write down what is wrong or unclear, with a screenshot if you can. Your screenshots show your real Courses and messages: don't put them in a GitHub issue, because the repository is public.

## 4. Phone reminders

Once the real app is on the phone, do this part only for a ticket that changes reminders. Turn **Phone reminders** off in the real app's App settings (under **⋮**) first, and on again afterwards.

These work once the server has its Firebase key. A test build from before #193 shows an alert only as "You have a reminder. Open the app.", so install the new one over it (part 2). You stay signed in.

**Set up the phone (once):**

1. Open the app and sign in if you are signed out. It asks **Get reminders on this phone?** Tap **Continue**, then allow notifications.
2. Put the app on Samsung's list of **Never sleeping apps**. Otherwise the phone may put it to sleep after a few days, and reminders stop: Settings → **Battery and device care** → **Battery** → **Background usage limits** → **Never sleeping apps** → **+** → **Course-manager (test)** → **Add**. This path is from Samsung's general help and isn't confirmed for the Galaxy A06. If it differs, search Settings for "Background usage limits", and write the real path here.
3. After the phone restarts, unlock it once. Until then no reminder can be shown.

**Then check:**

| | Do this | It should |
|---|---|---|
| 15 | Add a test Assignment that is due a little more than 4 hours from now (or your own lead time), lock the phone and leave it | show the reminder within 10 minutes of its time. The email comes too |
| 16 | Turn off "Show sensitive content" for the lock screen, and look at the reminder there | say only "An Assignment is due …", with no title or Course. If nothing shows there, that is fine: it isn't needed on the lock screen |
| 17 | Tap **Mark submitted** on it | ask to unlock, open the app and say it is submitted. The website agrees, and the reminder is gone |
| 18 | Tap another reminder | open that item |
| 19 | Wait for an Exam's reminder | show its time and place, with no button |
| 20 | Change your password on the website, sign in again on the phone and tap **Continue** | get the next reminder |
| 21 | **⋮** → App settings → turn **Phone reminders** off, then on | get no reminders while it is off, and the next one after it is on |
| 22 | Turn **Phone reminders** off again and look at Home | say "Phone reminders are off. Reminders come only by email." **Turn on** makes that go away |
| 23 | Block the app's notifications in the phone's settings, then open the app | say on Home that Android blocks them. **Open the phone's settings** opens the right page, and once they are allowed the sentence is gone |
| 24 | Wait for the next alert, for example "Google Drive disconnected" (the email comes too). Don't break anything for it | show what is wrong, what to do and when it was found. A tap opens the page of the website that fixes it |

Delete the test items afterwards.

## 5. Timetable and Attendance

Marks are real too: take back the ones you only made to test. If you have no online class yet, leave 31 and 32 for the first real one.

| | Do this | It should |
|---|---|---|
| 25 | Open **Timetable** and tap the arrows; go past the end of the month | show each day with the same classes, places and Deadlines as the website's day view. **Today** comes back to today |
| 26 | Look at a day with a cancelled or moved class, a Holiday or a Break Week | say so, with the Holiday's or Break Week's name. A moved class is only on its new day |
| 27 | On Home, mark a class that has started, then look at the website | have the same mark there |
| 28 | Tap another mark, then tap that one again | change it, then clear it. The website agrees |
| 29 | Look at a class that hasn't started, and at a cancelled one | have no buttons for marking |
| 30 | If Home shows an Attendance warning, compare it with the website | show the same rate, next to the minimum |
| 31 | Tap an online class, then **Open Zoom** | open the Zoom app, or the browser if Zoom isn't installed |
| 32 | Tap a class that was recorded, then **Open the Recording** | open it in Google Drive, or in the browser |
| 33 | Turn on airplane mode, close the app, open it and look at Timetable | show today, tomorrow and the rest of the month with "Offline. Last updated …", and no marks or links. A day it hasn't saved says "Connect to see this day." |
| 34 | Turn on the phone's largest text and look at Timetable | stay easy to read, with the four names at the bottom each on one line. They grow less than the rest, so that all four fit |

## 6. Activity and Exams

An Undo here is real: use it on a change that really is wrong, or on one the AI made from a test message of your own. 38 to 41 need a message the AI wasn't sure about: if there is none, leave them for the first real one.

| | Do this | It should |
|---|---|---|
| 35 | Tap **+**, then **Add Exam**, and add one without a date, then look at the website | be on the website too, and under "Exams with date TBA" on Home |
| 36 | Tap it, then **Edit**, and give it a date and a time. Afterwards **Delete** it | move to its day on Timetable, then be gone from the app and the website |
| 37 | Open **Activity** and compare it with the website's, with **All**, **Changes** and **Needs attention**. Tap **Show older** at the end | have the same entries in the same order, in the same words |
| 38 | On "This might be a deadline", tap **Add Assignment**, then close the form | have the group's Course and the message filled in. The entry is still there |
| 39 | Do it again, add a title and a date, and save | be in Deadlines, and gone from Activity, there and on the website |
| 40 | Dismiss another one | be gone from both |
| 41 | Open **Add Assignment** from one on the phone, dismiss that one on the website, then save on the phone | say it was already added or dismissed, and keep what you typed. Close the form |
| 42 | Tap **Undo** on a change, on Home or in Activity | say "Undone", and show the earlier value on every screen and on the website |
| 43 | Look at a change you edited yourself afterwards | have **Undo** off, with the reason under it |
| 44 | Tap a link that ends in "on the website", undo or resolve it there, and come back | open the website's Activity page. The app shows what you did without a refresh |
| 45 | Turn on airplane mode in Activity, refresh, then close the app and open it | first keep the list, with every button off, then say that the Activity Log isn't kept on this phone |

## 7. Month, Attendance and Courses

| | Do this | It should |
|---|---|---|
| 46 | **Timetable** → **Month**, and compare it with the website's month | have the same classes and Deadlines on each day. Only Deadlines of archived Courses are missing here |
| 47 | Tap a few days near the edges of the screen, and go back each time | open the day you tapped, then return to the month |
| 48 | Turn on TalkBack and swipe through one week | say one sentence for each day, with its classes and Deadlines |
| 49 | **⋮** → **Attendance**, next to the website's page | show the same rate, minimum and "You can miss" for each Course |
| 50 | Mark a class under **To mark**, then change it under **All** | leave To mark. The website agrees each time |
| 51 | Only if you really attended them: choose one Course and tap **Mark all shown as Present** | ask first, with the number, then say how many were marked. Marks you already had stay |
| 52 | Turn on airplane mode in Attendance and refresh | say it is offline, with the marks and the button off |
| 53 | **⋮** → **Courses**, open one, then **Edit on the website** | show its details, weekly classes, Deadlines and Notes, then open that Course in the browser |
| 54 | Open **Archived** and a Course in it | show it, with nothing to tick |
| 55 | Close the app in airplane mode, open it, and look at Month, Attendance and Courses | show the saved month. The other two ask you to connect |
| 56 | Turn on the phone's largest text and dark mode, and look at all of them | stay easy to read, with nothing cut off |

## 8. Notes and files

| | Do this | It should |
|---|---|---|
| 57 | **⋮** → **Courses**, open one, then a Note with headings, lists, bold, links and code | look like the website's, with nothing missing. There is nowhere to type |
| 58 | Tap a link in it | open the page in the browser |
| 59 | Add a line to that Note on the laptop, then refresh it on the phone | show the new line |
| 60 | Open a PDF, a Word file and a photo under **Attachments**. Write down which app opened each | open each under its real name. If no app on this phone opens Word files, it says so |
| 61 | Press Back in the viewer | be at the same place in the Note |
| 62 | Open a PDF of more than 10 MB on mobile data and watch it. Do it again with another one, and go Back while it counts | count up, then open. Going Back stops it |
| 63 | Start a big one, go to the home screen, wait and come back | open it when you are back |
| 64 | If Activity shows a Class File, tap **Open file** | open it |
| 65 | Delete a test Attachment on the website, then tap it on the phone without refreshing | say it isn't there any more |
| 66 | The phone's Settings → Apps → Course-manager (test) → Storage → **Clear cache**, then open the same PDF | fetch and open it again. You are still signed in |
| 67 | Turn on airplane mode, close the app, open it and look for a Note | say that you need a connection |
| 68 | Turn on the phone's largest text and dark mode, and look at the Note with lists | stay easy to read, with no text squeezed out |
| 69 | Sign out, then look at the app's Storage again | show almost no cache |

A full phone isn't tried by hand: the tests cover it.

## 9. Search and Ask

| | Do this | It should |
|---|---|---|
| 70 | **⋮** → **Search**, type part of a Course's name, then a word from inside a Note | show results by kind while you type, with the words in bold |
| 71 | Tap one result of each kind, and go Back each time | open the Course, the Note, and the details of the Assignment or Exam. Back shows the results again |
| 72 | **⋮** → **Ask**. Tap "What's due this week?" | say what it is doing, then answer. Check the answer against Deadlines |
| 73 | Tap a link under the answer | open it in the app |
| 74 | Ask it to add an Assignment called "Test" for tomorrow, look at Deadlines, then tap **Undo** in the chat | add it, then take it away again |
| 75 | Ask it to delete an Assignment you made for this, and tap **Cancel**. Ask again and tap **Apply** | change nothing the first time, and delete it the second |
| 76 | Ask something and turn on airplane mode at once. Wait 10 seconds, turn it off | say that there is no connection, then show the answer. The question is in the chat once |
| 77 | Ask something and go to the home screen. Come back after a minute | show the answer |
| 78 | Close the app completely and open **Ask** again; then do the same in airplane mode | show the same chat; without a connection it says that the chat isn't kept on the phone |
| 79 | Open the chat on the website | be the same chat |
| 80 | If Activity shows an Unknown Course: **Nickname of…** or **Ignore** | do that, and say how many changes were made |
| 81 | If Activity shows **Undo batch** or **Undo all**, tap it, read the question and tap **Cancel** | change nothing |

## 10. Changing one class

These change your real timetable and your real Zoom links. Use a class that is weeks ahead, and put each one back.

| | Do this | It should |
|---|---|---|
| 82 | In Timetable tap a class that is weeks ahead, then **Cancel this class** | say that it is cancelled, and show Cancelled. The website shows the same |
| 83 | Tap it again, then **Restore class** | be as before on both |
| 84 | Tap it, **Reschedule** to another day with another place, then look at both days on the website | be only on the new day, with "Moved from …" |
| 85 | **Change new time**, then **Restore usual time** | follow each time, on the website too |
| 86 | At the end of a day's list tap **Add extra class**, fill it in and save. Then tap it and **Remove extra session** | be on the website, then gone from both |
| 87 | Open **Reschedule** on the phone; meanwhile cancel the same class on the website; save on the phone | say that the class already has a change, show Cancelled, and change nothing until you save again |
| 88 | Restore that class. Tap a class without a link, **Add link**, and paste `https://example.com/j/1234567890` | say "Paste a Zoom meeting link, like …" |
| 89 | Add the made-up link `https://zoom.us/j/1234567890` for that class only, look at the website, then **Remove link** | be on that one day only, then gone. Never leave a made-up link on a real class: the recorder would try to join it |
| 90 | While a real online class is being recorded, **Change link** for that class only | say that the recorder already has this class |
| 91 | With a form open and something typed, turn on airplane mode and save. Turn it off and save again | keep what you typed, then save it. The class is there once |
| 92 | Go through one form with TalkBack, and with the largest text | read each field with its message, with nothing cut off |

## 11. Reminder settings

These settings are real: they change your emails too. Write down what you have now, and put it back at the end.

| | Do this | It should |
|---|---|---|
| 93 | Open **⋮** → **App settings** → **Reminder settings** beside the website's Settings → Notifications | show the same Daily Digest, Final Reminder, Second reminder and quiet hours. "Digest covers" is only on the website |
| 94 | Change the Final Reminder and the second reminder, save, then reload the website | say "Saved", and the website has the same |
| 95 | Set quiet hours from 22:00 to 06:00 and save | be the same on the website |
| 96 | With the digest at 07:00, set quiet hours from 06:00 to 08:00 and save | say "The digest can't be sent during quiet hours". The website still has the old ones |
| 97 | Leave the page open, change "Digest covers" and the digest's time on the website, and come back to the app | show the new digest time. Save another setting: "Digest covers" on the website stays as you set it |
| 98 | Choose something, turn on airplane mode without leaving the page, and save | say that there was no answer. Turn airplane mode off and save again: "Saved" |
| 99 | Choose something and go back without saving | ask first |
| 100 | Set the Final Reminder to 1 hour before, and add a test Assignment that is due a little more than 1 hour from now, outside quiet hours | bring the email and the phone reminder, both within 10 minutes of their time |
| 101 | Turn on the largest text and look at the page | stay easy to read, with nothing cut off |

## 12. Adding Attachments

On a Note made for this, with files that may be deleted.

| # | Do this | It should |
|---|---|---|
| 102 | Open the Note, tap "Add Attachment" | open the phone's own file picker, without asking for a permission |
| 103 | Choose a PDF and a photo together | show each with its progress, one after the other, and then list both |
| 104 | Open the same Note on the website | show both, and open them |
| 105 | Add a file from Google Drive in the picker | work as with a file on the phone |
| 106 | Add a file bigger than 20 MB, or a ZIP if the picker lets you choose one | say why it can't be added |
| 107 | Add a file of about 15 MB, and turn on airplane mode while it is on its way | say that it couldn't be added. Turn airplane mode off and tap "Retry": it is listed once |
| 108 | Go back while a file is on its way | ask first |
| 109 | Delete one with ⋮ | ask first, and then it is gone on the website too |

## 13. Writing a Note

On a Note made for this.

| # | Do this | It should |
|---|---|---|
| 110 | Open the Note and tap the pencil. Type a few lines fast, with Enter between them | put every letter where it belongs, and say "Saved" with the time about 2 seconds after the last one |
| 111 | Press Backspace at the start of a line, also in a list in a list | join it with the line above, or take it out of the inner list |
| 112 | Select words and try each button above the keyboard, then Undo until it is grey | change only those words or that line, and end with the Note as it was |
| 113 | Open the same Note on the website | show the same text and styles, and stay unchanged there |
| 114 | Change the Note on the website while the writing page is open on the phone, then type on the phone | say that it was changed on another device. Try "Keep mine" once and "Load the other version" once |
| 115 | Turn on airplane mode, type, and go back | say that the changes aren't on the server yet. Keep editing, turn airplane mode off: "Saved" |
| 116 | Type something, turn the phone, and leave the app for a minute | still show all of it |
| 117 | Type in Tamil or Sinhala, with suggestions, and by swiping or speaking if you use that | write the right words |
| 118 | On a Course's page, tap "Add Note", type a title and add it | open the new Note, ready to be written. It is on the website too |
| 119 | In that Note, go back once and choose ⋮, "Delete Note" | ask first, and then show the Course without it. It is gone on the website too |
| 120 | In Activity, find a "Possibly missed" item that says "From a photo", and tap "Open photo" | show the photo. It needs a Class Group with photos switched on |

## 14. Recording settings

| # | Do this | It should |
|---|---|---|
| 121 | Open **⋮** → **App settings** → **Recording settings** beside the website's Settings → Online classes | show the same Smoothness and Picture quality |
| 122 | Change one of them, then reload the website | say "Saved", and the website has the same. The next recording uses it |
| 123 | Type another **Name in Zoom** and tap **Save name** | say "Saved" and "The recorder joins each class as “…”". The keyboard doesn't cover the field, and the website has the same name |

## 15. Afterwards

- **Turn USB debugging off**, and Auto Blocker on again. A test build is open to inspection: with USB debugging on, someone with your unlocked phone and a cable could copy your session out of it.
- Remove the test build when you no longer need it. Signing out first ends its session on the server.
- Lost the phone? Change your password on the website. That signs every device out.
