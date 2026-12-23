# Phone reminders

The worker sends the Final Reminder, the second reminder (#192) and alerts (#193) to the Student's phone through Firebase Cloud Messaging, in addition to the email. It needs one secret, `FIREBASE_SERVICE_ACCOUNT` in `/opt/course-manager/.env`. Without it everything else runs as before.

**Never paste the key into a chat, an issue or a log.** No agent needs to see it.

## Make the key

In the Google Cloud console, in the Firebase project of the Android app:

1. Check that **Firebase Cloud Messaging API** is enabled.
2. IAM → Service accounts → Create: a **new** account just for this, not the "Firebase Admin SDK" one.
3. Give it exactly one role, **Firebase Cloud Messaging API Admin**. "Firebase Cloud Messaging Admin", without "API", can't send.
4. Keys → Add key → JSON. Keep Google Analytics off.

## Put it on the server

Copy the file with `scp <file>.json <vm>:key.json`. On the server:

```bash
sudo sed -i '/^FIREBASE_SERVICE_ACCOUNT=/d' /opt/course-manager/.env
sudo sh -c 'printf "\nFIREBASE_SERVICE_ACCOUNT=%s\n" "$(base64 -w0 key.json)" >> /opt/course-manager/.env'
shred -u key.json
cd /opt/course-manager && sudo docker compose up -d worker
```

Delete the copy on the laptop too. The restart reconnects WhatsApp by itself, as at every deploy. To replace a key, do the same with the new file, then delete the old key at Google.

## Check

- `sudo docker compose logs --since 5m worker | grep -i "phone reminder"`: nothing. "phone reminders are off: FIREBASE_SERVICE_ACCOUNT can't be read" means the line is broken: put it in again.
- Once the app is signed in and allowed to notify, the phone is known (this prints no address):

  ```bash
  sudo docker compose exec -T postgres psql -U app -d course_manager -c "select count(*) from phone where session_id is not null and address_gone_at is null"
  ```
- What was sent, by ids and codes only:

  ```bash
  sudo docker compose exec -T postgres psql -U app -d course_manager -c "select created_at, kind, status, attempts, error from phone_message order by created_at desc limit 10"
  ```

| `error` | What it means | What to do |
|---|---|---|
| `gone: …` | Firebase dropped the phone's address | Open the app once |
| `key_refused: … invalid_grant` | The key was deleted or disabled | Make a new one |
| `key_refused: … PERMISSION_DENIED` | The role is missing, or the API isn't enabled | Steps 1 and 3 above |
| `failed: clock` | The server's clock is wrong | `timedatectl` |
| `failed: …` | Firebase or the network is down | Nothing: it is tried each minute until the Deadline (an alert: until it is a day old) |

## The email "your phone no longer gets reminders"

It comes once each time phone reminders stop, not after Sign out or switching them off. There are two, with the same subject:

| The email says | What happened | What to do |
|---|---|---|
| Only "Open the app and sign in" | The phone was signed out (a password change, or 30 days without the app), or Firebase dropped its address. Also once after removing the app without signing out | Open the app and sign in |
| Also "check FIREBASE_SERVICE_ACCOUNT" | Google refused our key twice, the key can't be read, or a Final Reminder failed until its Deadline | Look up the `error` in the table above. It isn't sent again until a message has reached the phone and they stop once more |

Which of the two, and when:

```bash
sudo docker compose exec -T postgres psql -U app -d course_manager -c "select created_at, payload->>'cause' as cause from activity_event where payload->>'cause' like 'phone%' order by created_at desc limit 5"
```

## Take it off

```bash
sudo sed -i '/^FIREBASE_SERVICE_ACCOUNT=/d' /opt/course-manager/.env
cd /opt/course-manager && sudo docker compose up -d worker
```

Phone reminders stop, with no email about it; the other emails and everything else go on. Make no copy of `.env` for this: an old copy holds every other secret, and would bring back an older version of the worker.

**If the key leaked, first delete it at Google** (IAM → Service accounts → the account → Keys). Taking the line off the server doesn't make a leaked key useless.

## After restoring a backup

Open the app once on the phone. The restored list of phones may hold an old address, and opening the app gives the right one again. A reminder that is still due may come a second time.
