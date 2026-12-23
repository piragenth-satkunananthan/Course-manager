# Zoom recorder test run (#125)

The second test before building the recorder (#124). It settles what the #74 spike did by hand: the two clicks, telling the meeting's states apart, and the size, CPU and memory of a real recording on a Standard_B2s.

Changed by the product owner on 2026-12-20: the test runs on a Zoom meeting **the product owner hosts from their own account** (so no class agreement is needed), on a **temporary Standard_B2s VM** created when the meeting is ready and deleted straight after.

The kit is in `spikes/zoom/`:

| File | What it does |
|---|---|
| `vm.sh` | `create`, `ssh`, `tunnel`, `myip`, `credits`, `fetch`, `delete` the test VM (resource group `cm-zoom-test`, or `ZOOM_TEST_RG`; same region as `course-manager-vm`). |
| `setup.sh` | On the VM: installs Docker, adds the admin user to the `docker` group, builds the recorder image, starts the `zoomrec` container. `vm.sh create` runs it. |
| `Dockerfile` | `linuxserver/webtop:ubuntu-xfce-14282511-ls17`, Zoom 7.2.5.6661 (checksum-pinned), ffmpeg, xdotool, wmctrl, ImageMagick, Tesseract, PulseAudio tools. 1280×720 desktop. |
| `zoomus.conf` | Zoom's join settings (see [Zoom's settings](#zooms-settings)). |
| `join.sh` | Turns the meeting link into a `zoommtg://` link with the display name and opens it in Zoom. Never prints the link or passcode. |
| `watch-state.sh` | Every 2 s: Zoom's windows, OCR of the screen, the state; a screenshot and a `states.log` line on each change. Presses the preview's Join and "Join with Computer Audio" when they appear. |
| `measure.sh` | Records the desktop and Zoom's sound (1280×720, 15 fps, H.264 + AAC) and logs CPU (busy and steal apart), memory (container and the VM's `MemAvailable`) and disk every 5 s. |

**Cost:** Standard_B2s is about **$0.05/hour** while it runs (#124), plus its disk while it exists. The test takes about 2 hours, so about $0.10–0.20. `vm.sh create` sets an Azure auto-shutdown 4 hours later as a safety net, straight after the VM is made. If that fails, it deletes the group again and stops. Auto-shutdown only stops the VM, so `vm.sh delete` must still run. Auto-shutdown needs the `Microsoft.DevTestLab` resource provider, which was not registered on the subscription, so `vm.sh create` registers it first. Registering it costs nothing.

Nothing in this kit touches the production VM or its resource group. `vm.sh` reads `course-manager-vm`'s region. It uses `ZOOM_TEST_RG`, not `RG`, because the production runbook exports `RG=course-manager-rg`, and it refuses `course-manager-rg`. `create` only makes a new group, tagged `purpose=zoom-test-125`. `delete` refuses any group without that tag.

## Before the day

**Product owner**, in the Zoom web portal (Settings → Meetings):

1. Schedule a meeting from your own account. Turn **Waiting room** off for now, and turn **Allow participants to join before host** off, so the recorder sees "host hasn't started". With the waiting room on, joining before the host usually lands in the waiting room instead, so the waiting room is turned on in the meeting (step 6).
2. Turn **Allow removed participants to rejoin** on, so the recorder can come back after step 10. If it stays off, the rejoin is refused. That is still a useful screenshot, but the second "meeting ended" check then needs a new meeting.
3. Have about an hour of slides ready to share, and talk over them (speech is needed for the playback check).

**Operator**, on the laptop: `az login`, then `az account show -o table` shows the Azure for Students subscription.

## On the day

Each step gives the operator's commands, then what the product owner does. `rec` stands for `docker exec -u abc zoomrec` on the VM. It has no `-t`, so Ctrl-C stops only the `docker exec` on the VM, not the script in the container. Scripts are stopped with `rec pkill …`, as in steps 9 and 13.

Don't use `sudo` for `rec`. Sudo writes the whole command line to the VM's auth journal, and for `join.sh` that includes the passcode. `setup.sh` adds `cmadmin` to the `docker` group, so new `vm.sh ssh` sessions need no sudo. If `docker` says "permission denied", open a new `vm.sh ssh`.

If SSH stops connecting (for example the laptop's network changed), run `spikes/zoom/vm.sh myip` on the laptop.

| # | Operator | Product owner | Expected state (`watch-state.sh`) |
|---|---|---|---|
| 1 | `spikes/zoom/vm.sh create` (about 10–15 min: VM, then the image build) | Share the meeting link privately. **Don't start the meeting yet.** | |
| 2 | Terminal 2: `spikes/zoom/vm.sh tunnel`, then open https://localhost:3001 to watch the desktop (self-signed certificate) | | |
| 3 | Terminal 3: `spikes/zoom/vm.sh ssh`, then on the VM: `alias rec='docker exec -u abc zoomrec'` and `rec watch-state.sh`. Leave it running. | | `no_zoom_window` |
| 4 | Terminal 4: `spikes/zoom/vm.sh ssh`, then `alias rec='docker exec -u abc zoomrec'`, `read -rs LINK` (paste the link and press Enter; it isn't shown or kept in history), and `rec join.sh "$LINK" "<your name> (recorder)"` | Don't start the meeting yet. | `host_not_started` (perhaps after `video_preview`) |
| 5 | | Start the meeting. The waiting room is off, so the recorder comes straight in. | `audio_prompt` (if the setting didn't skip it), then `in_meeting` |
| 6 | | In the meeting, turn the waiting room on (Security → Enable Waiting Room). | `in_meeting` |
| 7 | Laptop: `spikes/zoom/vm.sh credits` (CPU credits before the hour). Then Terminal 4: `rec measure.sh 60` | Share slides and talk for the hour. | `in_meeting` |
| 8 | Laptop, when `measure.sh` has printed its summary: `spikes/zoom/vm.sh credits 70` (the hour, minute by minute) | | |
| 9 | Only to stop early: Terminal 5: `spikes/zoom/vm.sh ssh`, the alias, then `rec pkill -INT -f measure.sh`. `measure.sh` in Terminal 4 finishes the file and prints the summary. | | |
| 10 | | Remove the recorder (Participants → More → Remove). | `removed_by_host` |
| 11 | Terminal 4: `rec join.sh "$LINK" "<your name> (recorder)"` | Admit it from the waiting room. | `waiting_room`, then `in_meeting` |
| 12 | | End the meeting for all. | `ended_by_host` |
| 13 | Stop `watch-state.sh`: in Terminal 4, `rec pkill -f watch-state.sh`. On the laptop: `spikes/zoom/vm.sh fetch` | | |
| 14 | Play `spikes/zoom/out/rec/<time>.mp4` locally (for example `mpv`). Check that the slides are readable and the speech is clear, at the start, middle and end. | | |
| 15 | `spikes/zoom/vm.sh delete`. It prints `resource group cm-zoom-test exists: false`. | | |

`spikes/zoom/out/` is git-ignored. It holds the recording, the screenshots and the VM's throwaway SSH key, and none of these is committed. Only the names and numbers go into the results below.

**What to watch for:**

- Where a state's text differs from what `watch-state.sh` expects, the state shows as `unknown`. Each `unknown` still has a screenshot. Note the real text in the results, and correct `classify()` in `watch-state.sh` for the build tickets.
- `watch-state.sh` runs Tesseract every 2 s, and that CPU is part of what `measure.sh` measures. The real recorder (#127) will check the screen in a similar way, so the numbers stay honest.
- Locally, Zoom's home window (the loading spinner before sign-in) used about 7 CPU cores, because the desktop has no GPU and draws in software. If CPU sits at 100% before the meeting is joined, this is the cause.
- The link is on the VM only, in the `docker exec` command line while `join.sh` runs and in Zoom's own logs. If `rec` was ever run with `sudo`, it is also in the VM's auth journal. Deleting the VM removes all of them.
- Standard_B2s is burstable (see [CPU credits](#cpu-credits)). The image build and Zoom's home window run the CPU hard before the hour. They probably spend the VM's starting credits, so the hour may run throttled. The two `vm.sh credits` readings and the `steal_pct` column show whether it did.

## Zoom's settings

#125 asks Zoom's own settings to skip the video preview and join computer audio, with mic and camera off. Zoom has no documented settings file for Linux: Zoom's own guide to preconfigured settings covers Windows and macOS only. Zoom 7.2.5 for Linux reads and keeps `~/.config/zoomus.conf` (`[General]` keys). `zoomus.conf` here uses Zoom's policy names, which are all present in the Linux app's binary:

| Key | Zoom setting | Where the name comes from |
|---|---|---|
| `AutoJoinVoIP=1` | Automatically join audio by computer when joining a meeting | Zoom's Windows mass-deployment option `AutoJoinVoIP`; in `/opt/zoom/zoom` |
| `MuteVoIPWhenJoinMeeting=1` | Mute my microphone when joining a meeting | Zoom policy name in `/opt/zoom/zoom` |
| `TurnOffVideoCameraOnJoin=1` | Turn off my video when joining a meeting | Zoom policy name in `/opt/zoom/zoom` |
| `AlwaysShowVideoPreviewDialog=0` | Always show video preview dialog when joining | Zoom's Windows policy `AlwaysShowVideoPreviewDialog`; in `/opt/zoom/zoom` |

What has been checked: Zoom starts with this file and keeps all four keys when it rewrites the file. Whether Zoom acts on them can only be seen when joining a real meeting, which is the test's first result.

If a screen still appears, `watch-state.sh` presses it without fixed screen positions:

- **Video preview:** it finds the window named "Zoom Meeting" with `xdotool search --name` and presses Return. This is how the spike joined.
- **"Join with Computer Audio":** it finds those words with Tesseract on a screenshot and clicks the middle of where they are.

The camera stays off either way, because the VM has no camera. The microphone is not silent: the desktop's only audio source is the monitor of what Zoom itself plays. If the recorder joins unmuted, the product owner mutes it from Participants and notes this in the results.

## Results

Run on 2026-12-20, 05:12–05:33 UTC, on the product owner's own meeting (a personal meeting room, which had its waiting room on). The recording ran 12.9 minutes, not an hour: the product owner chose a short run, so the hour-long questions below are worked out from the 13 minutes. Screenshot names are those in `spikes/zoom/out/rec/shots/` and `states.log` (not committed).

The VM was made in indiasouthcentral with `NO_AUTOSHUTDOWN=1`. Azure's auto-shutdown (DevTestLab) isn't offered there. Standard_B2s was refused for capacity in centralindia, koreacentral, eastasia and uaenorth, the other regions the subscription allows. `vm.sh` now takes `ZOOM_TEST_LOCATION` and `NO_AUTOSHUTDOWN` for this.

### Settings and clicks (criterion 1)

| Screen | Skipped by `zoomus.conf`? | If not: pressed by `watch-state.sh`? | Screenshot |
|---|---|---|---|
| Video preview | Yes: no preview appeared. Zoom's "Join a meeting" form (meeting number and name filled in) showed for 3 s and went on by itself; `watch-state.sh` named it `video_preview` because of its "Turn off my video" box. | Not needed | `051617Z-video_preview` |
| Join with Computer Audio | **No.** The dialog ("Choose one of the audio conference options") appeared, with "Automatically join audio by computer" shown ticked. | **No.** OCR read the button as "join with computer audi", so the rule didn't match. Pressed by hand with an OCR-found click; rules now fixed (below). | `051732Z-zoom_home` |
| Mic muted and camera off on joining | The VM has no microphone or camera, so both are off whatever the settings say. Zoom shows "Zoom cannot detect your microphone"; the mic and camera icons show warnings. | Not needed | `051623Z-waiting_room` |

### States (criterion 2)

| State | Detected as | Text Zoom showed (if different) | Screenshot |
|---|---|---|---|
| Host hasn't started | Not seen: the host was already in the meeting both times | | |
| Waiting room | `waiting_room`, both times (correct) | "Host has joined. We've let them know you're here." | `051623Z`, `053212Z` |
| In the meeting | **Missed**: `zoom_home` / `unknown` | Window titled "Meeting", not "Zoom Meeting"; the toolbar (Leave, Mute) was below the 720 px screen; "Sign in" in the title bar matched `zoom_home` | `052251Z-unknown` |
| Removed by the host | `removed_by_host` (correct) | Window titled "Leave meeting" | `053110Z` |
| Meeting ended by the host | Not seen: the host ended the meeting while the recorder was still in the waiting room, and Zoom went straight back to its home screen with no message | | `053301Z-zoom_home` |

One false state: at 05:23 `watch-state.sh` showed `waiting_room` while in the meeting, because the host's **shared screen** had the words "waiting room" on it. OCR reads the whole screen, shared content included. #127 must read only Zoom's own parts of the screen, or rely on window titles.

Fixed in `watch-state.sh` for #127: the audio prompt is matched by its window title or "join with computer", and pressed at "join with"; in the meeting is matched by a window titled "Meeting". `--self-check` now checks these against the test's real OCR text, and fails if the old meeting rule is put back.

### Recording (criteria 3 and 4)

| Measure | Value |
|---|---|
| Length recorded | 771 s (12.9 min) |
| File size, MB per hour | 63 (13.5 MB); the shared screen was a browser that changed little. Moving video will be larger. |
| Format (from `measure.sh`): codec, size, fps | H.264 1280×720 15 fps; AAC 48 kHz |
| CPU, whole VM: average / peak | 98% / 100% |
| CPU, container: average / peak | 98% / 100% |
| Memory: container peak / Zoom processes peak | 1293 MB / 899 MB |
| Memory, whole VM: in use at peak (MemTotal − lowest MemAvailable) | 1556 MB of 3906 MB |
| CPU steal: average / peak | 0% / 0% |
| CPU credits remaining: before / after the hour (`vm.sh credits`) | Not read. The session restarted before the end, and the VM was deleted with its metrics. Before recording, Azure showed 0.51–0.52 credits consumed a minute. |
| CPU credits consumed during the hour | Not read; from the formula, 1.2 × (98 − 20) ≈ 94 an hour |
| Frames: duplicated / dropped | 0 / 0 of 11564 |
| Disk used after the hour | 8.9 GB used, 20 GB free |
| Playback: slides readable (start, middle, end) | Large text yes; small text (a list of moves) hard to read. Zoom's participant strip takes the top of the window, so the shared screen fills about ¾ of the 720 px. |
| Playback: speech clear (start, middle, end) | Sound present all through at a normal level (mean −28 dB a minute), silent only after the recorder was removed. Not yet listened to. |

### Verdict

| Question | Answer |
|---|---|
| Is Standard_B2s enough? (no lasting 100% CPU, no growing dropped-frame count, whole-VM memory in use under 3.5 GB) | **Memory and frames: yes. CPU: no.** It sat at 98–100% for the whole recording, the lasting 100% this test rules out. The recording was still clean because credits had not run out. |
| Did credits run out during the hour? (credits remaining reached 0, steal rose) If so, the CPU and dropped-frame numbers after that point show a throttled VM. | Not in 13 minutes (steal 0%). At 98%, a new VM's 60 credits last about 37 minutes. |
| Credits a class hour costs: 1.2 × (average whole-VM CPU % − 20), or the measured "consumed" | About 94 |
| Does that fit the production VM's day? (credits banked while it idles, below) | **Not as ADR-0008 plans it.** The recorder is started for the day and deallocated after the last class, and Microsoft says a B-series VM "might lose credits" when it is started, stopped or restarted. A recorder that starts the day with about 60 credits is held to 20% CPU after about 37 minutes of a class. |
| If not, the size chosen and why | For the product owner: (a) a non-burstable 2-core size (e.g. D2as_v5, offered in indiasouthcentral), billed only while it runs; or (b) lower the load (fewer fps, the participant strip hidden) and test again on B2s. |
| Changes needed in the spec (#124) | The size (above); hide Zoom's participant strip so slides use the whole frame; detect states from Zoom's window titles and its own UI, not the shared screen. |

### Second test: Zoom's shared screen only (D11 changed)

After the first run the product owner found the recording too blurry and wanted only the Zoom part, so D11 (#124) changed on 2026-12-20, and they approved a second ~10-minute run on a non-burstable VM. The kit now:

- runs a 1920×1080 desktop (Dockerfile);
- makes Zoom's "Meeting" window full screen, finds the shared screen's area on a screenshot (`share-area.sh`: the largest bright region on Zoom's near-black background; the whole screen if that is under a quarter of it), and records only that area, without the pointer, at CRF 23 (`measure.sh`);
- makes the VM a `Standard_D2as_v4` by default (`ZOOM_TEST_SIZE`). The Students subscription allows no D-v5 cores, and up to 4 cores of D-v4 or F-v2.

The area is found once, when `measure.sh` starts, so the product owner shares their screen first. #127 has to follow layout changes.

| Measure | Value |
|---|---|
| VM size | Standard_D2as_v4 (2 vCPU, 8 GB), 2026-12-23 |
| Area recorded (from `measure.sh`) | 1432×806: only the shared screen, without Zoom's buttons or the participant strip |
| File size, MB per hour | 14.8 MB for 10 minutes, 89 MB per hour (a coding tutorial, so little movement) |
| CPU, whole VM: average / peak | 99% / 100%, steal 0%. 98% / 98% in a 2-minute run without `watch-state.sh`: Zoom alone takes nearly all of both cores, as it draws in software |
| Memory, whole VM: in use at peak | 1.8 GB of 8 GB |
| Frames: duplicated / dropped | 0 / 0 of 9,000 |
| Playback: slides readable, small text included | Readable in still frames, small terminal text included. Sound recorded (peak -4.5 dB). Smoothness of movement and the sound's quality: for the product owner to judge |
| Verdict: size for ADR-0008 | **Standard_D4as_v4.** ADR-0008 chooses it if this run still holds the CPU at 100%, and it does. Nothing was lost with 2 cores, but there is no room left, and dropped frames only show that ffmpeg kept up, not that Zoom drew every frame. #130's week of measuring shows whether 2 cores would do (`ops/recorder-vm.sh resize`) |

What Zoom 7.2.5 showed, and what it changed in the recorder:

- **The audio dialog wasn't pressed.** At its real size, OCR didn't read the white-on-blue "Join with Computer Audio". The recorder would have stayed at the dialog and lost the class. It now reads the screen at twice the size, and presses the button by its place in the dialog on every second try.
- **"Waiting for the host to start the meeting." was read as `unknown`**, for the same reason, so the class's failure would have had the wrong reason. Fixed by the same change.
- **When the host ends the meeting for all**, a window titled "The host ended this meeting" shows for 5 s, then Zoom's home window stays. Zoom doesn't close, so a normal ending isn't taken for "Zoom stopped during the class".
- `watch-state.sh` took words on the shared screen for the audio dialog once. The recorder blanks the shared screen before it reads, and goes by window titles while it records.

### CPU credits

Standard_B2s is a burstable size. These are Microsoft's numbers for the Bv1 series, on its 0–100% scale for the whole VM:

| Base CPU | Credits at create | Credits banked per hour, idle | Most credits it can bank |
|---|---|---|---|
| 20% | 60 | 24 | 576 |

Above 20%, the VM spends credits. Microsoft's formula, credits per minute = (20 × 2 − CPU% × 2) / 100, makes 100% CPU cost 1.6 credits a minute. So the 60 starting credits last about 37 minutes at full CPU. An hour at an average of P% costs 1.2 × (P − 20) credits. When the credits reach 0, Azure holds the VM to 20%, and the time held back can show as steal.

What the test can show:

- The hour's average whole-VM CPU without steal (`measure.sh`), and so what a class hour costs in credits.
- Whether the recording stays clean at that load: frames, playback, memory.

What the test can't show:

- The production VM's balance. The production VM is a Standard_B1s today; as a B2s idle for about 21 hours a day, it would bank 24 credits an hour, up to 576, so it would start a class with credits that this new VM never has. Whether it has enough depends on what the app itself spends on that day. Compare the class hours' cost with what it banks while idle.
- If the credits ran out during the test hour, the numbers after that point are worse than production would see. They are a worst case: they say whether B2s still records at base 20%, not whether it is too small.

Criterion 5 (results here, spec updated) is done when these tables are filled in and #124 is edited if the verdict changes anything.
