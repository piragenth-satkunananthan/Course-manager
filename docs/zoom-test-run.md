# Zoom recorder test run (#125)

The second test before building the recorder (#124). It settles what the #74 spike did by hand: the two clicks, telling the meeting's states apart, and the size, CPU and memory of a real recording on a Standard_B2s.

Changed by the product owner on 2026-12-20: the test runs on a Zoom meeting **the product owner hosts from their own account** (so no class agreement is needed), on a **temporary Standard_B2s VM** created when the meeting is ready and deleted straight after.

The kit is in `spikes/zoom/`:

| File | What it does |
|---|---|
| `vm.sh` | `create`, `ssh`, `tunnel`, `fetch`, `delete` the test VM (resource group `cm-zoom-test`, same region as `course-manager-vm`). |
| `setup.sh` | On the VM: installs Docker, builds the recorder image, starts the `zoomrec` container. `vm.sh create` runs it. |
| `Dockerfile` | `linuxserver/webtop:ubuntu-xfce-14282511-ls17`, Zoom 7.2.5.6661 (checksum-pinned), ffmpeg, xdotool, wmctrl, ImageMagick, Tesseract, PulseAudio tools. 1280×720 desktop. |
| `zoomus.conf` | Zoom's join settings (see [Zoom's settings](#zooms-settings)). |
| `join.sh` | Turns the meeting link into a `zoommtg://` link with the display name and opens it in Zoom. Never prints the link or passcode. |
| `watch-state.sh` | Every 2 s: Zoom's windows, OCR of the screen, the state; a screenshot and a `states.log` line on each change. Presses the preview's Join and "Join with Computer Audio" when they appear. |
| `measure.sh` | Records the desktop and Zoom's sound (1280×720, 15 fps, H.264 + AAC) and logs CPU, memory and disk every 5 s. |

**Cost:** Standard_B2s is about **$0.05/hour** while it runs (#124), plus its disk while it exists. The test takes about 2 hours, so about $0.10–0.20. `vm.sh create` sets an Azure auto-shutdown 4 hours later as a safety net. Auto-shutdown only stops the VM, so `vm.sh delete` must still run.

Nothing in this kit touches the production VM or its resource group. `vm.sh` reads `course-manager-vm`'s region, and refuses to work on `course-manager-rg`.

## Before the day

**Product owner**, in the Zoom web portal (Settings → Meetings):

1. Schedule a meeting from your own account. Turn **Waiting room** on. Turn **Allow participants to join before host** off, so the recorder sees "host hasn't started".
2. Turn **Allow removed participants to rejoin** on, so the recorder can come back after step 6. If it stays off, the rejoin is refused. That is still a useful screenshot, but the second "meeting ended" check then needs a new meeting.
3. Have about an hour of slides ready to share, and talk over them (speech is needed for the playback check).

**Operator**, on the laptop: `az login`, then `az account show -o table` shows the Azure for Students subscription.

## On the day

Each step gives the operator's commands, then what the product owner does. `rec` stands for `sudo docker exec -u abc zoomrec` on the VM.

| # | Operator | Product owner | Expected state (`watch-state.sh`) |
|---|---|---|---|
| 1 | `spikes/zoom/vm.sh create` (about 10–15 min: VM, then the image build) | Share the meeting link privately. **Don't start the meeting yet.** | |
| 2 | Terminal 2: `spikes/zoom/vm.sh tunnel`, then open https://localhost:3001 to watch the desktop (self-signed certificate) | | |
| 3 | Terminal 3: `spikes/zoom/vm.sh ssh`, then on the VM: `alias rec='sudo docker exec -u abc zoomrec'` and `rec watch-state.sh`. Leave it running. | | `no_zoom_window` |
| 4 | Terminal 4: `spikes/zoom/vm.sh ssh`, then `alias rec='sudo docker exec -u abc zoomrec'`, `read -rs LINK` (paste the link and press Enter; it isn't shown or kept in history), and `rec join.sh "$LINK" "<your name> (recorder)"` | | `host_not_started` (perhaps after `video_preview`) |
| 5 | | Start the meeting. Wait about a minute, then admit the recorder from the waiting room. | `waiting_room`, then `audio_prompt` (if the setting didn't skip it), then `in_meeting` |
| 6 | Terminal 4: `rec measure.sh 60` | Share slides and talk for the hour. | `in_meeting` |
| 7 | | Remove the recorder (Participants → More → Remove). | `removed_by_host` |
| 8 | Terminal 4: `rec join.sh "$LINK" "<your name> (recorder)"` | Admit it again. | `waiting_room`, `in_meeting` |
| 9 | | End the meeting for all. | `ended_by_host` |
| 10 | Stop `watch-state.sh` (Ctrl-C). On the laptop: `spikes/zoom/vm.sh fetch` | | |
| 11 | Play `spikes/zoom/out/rec/<time>.mp4` locally (for example `mpv`). Check that the slides are readable and the speech is clear, at the start, middle and end. | | |
| 12 | `spikes/zoom/vm.sh delete`. It prints `resource group cm-zoom-test exists: false`. | | |

`spikes/zoom/out/` is git-ignored. It holds the recording, the screenshots and the VM's throwaway SSH key, and none of these is committed. Only the names and numbers go into the results below.

**What to watch for:**

- Where a state's text differs from what `watch-state.sh` expects, the state shows as `unknown`. Each `unknown` still has a screenshot. Note the real text in the results, and correct `classify()` in `watch-state.sh` for the build tickets.
- `watch-state.sh` runs Tesseract every 2 s, and that CPU is part of what `measure.sh` measures. The real recorder (#127) will check the screen in a similar way, so the numbers stay honest.
- Locally, Zoom's home window (the loading spinner before sign-in) used about 7 CPU cores, because the desktop has no GPU and draws in software. If CPU sits at 100% before the meeting is joined, this is the cause.
- The link is on the VM only, in the `docker exec` command line while `join.sh` runs and in Zoom's own logs. Deleting the VM removes both.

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
| Frames: duplicated / dropped | |
| Disk used after the hour | |
| Playback: slides readable (start, middle, end) | |
| Playback: speech clear (start, middle, end) | |

### Verdict

| Question | Answer |
|---|---|
| Is Standard_B2s enough? (no lasting 100% CPU, no growing dropped-frame count, memory under 3.5 GB) | |
| If not, the size chosen and why | |
| Changes needed in the spec (#124) | |

Criterion 5 (results here, spec updated) is done when these tables are filled in and #124 is edited if the verdict changes anything.
