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

Fill in on the day. Screenshot names are those in `spikes/zoom/out/rec/shots/` and `states.log`.

### Settings and clicks (criterion 1)

| Screen | Skipped by `zoomus.conf`? | If not: pressed by `watch-state.sh`? | Screenshot |
|---|---|---|---|
| Video preview | | | |
| Join with Computer Audio | | | |
| Mic muted and camera off on joining | | | |

### States (criterion 2)

| State | Detected as | Text Zoom showed (if different) | Screenshot |
|---|---|---|---|
| Host hasn't started | | | |
| Waiting room | | | |
| In the meeting | | | |
| Removed by the host | | | |
| Meeting ended by the host | | | |

### Recording (criteria 3 and 4)

| Measure | Value |
|---|---|
| Length recorded | |
| File size, MB per hour | |
| Format (from `measure.sh`): codec, size, fps | |
| CPU, whole VM: average / peak | |
| CPU, container: average / peak | |
| Memory: container peak / Zoom processes peak | |
| Memory, whole VM: in use at peak (MemTotal − lowest MemAvailable) | |
| CPU steal: average / peak | |
| CPU credits remaining: before / after the hour (`vm.sh credits`) | |
| CPU credits consumed during the hour | |
| Frames: duplicated / dropped | |
| Disk used after the hour | |
| Playback: slides readable (start, middle, end) | |
| Playback: speech clear (start, middle, end) | |

### Verdict

| Question | Answer |
|---|---|
| Is Standard_B2s enough? (no lasting 100% CPU, no growing dropped-frame count, whole-VM memory in use under 3.5 GB) | |
| Did credits run out during the hour? (credits remaining reached 0, steal rose) If so, the CPU and dropped-frame numbers after that point show a throttled VM. | |
| Credits a class hour costs: 1.2 × (average whole-VM CPU % − 20), or the measured "consumed" | |
| Does that fit the production VM's day? (credits banked while it idles, below) | |
| If not, the size chosen and why | |
| Changes needed in the spec (#124) | |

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
