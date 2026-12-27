# Online classes are recorded on a second VM that runs only around classes

**Status:** Accepted by the product owner on 2026-12-20, after the first #125 test run. Spec #124 (D1–D4, D13, approved 2026-12-04; D11 changed 2026-12-20), ticket #127. **D4's Drive hand-off changed on 2026-12-20 (#127, PR #183), approved by the product owner the same day:** an upload session URL instead of a short-lived access token.

Recording a Zoom class needs the official Zoom Linux app, a virtual screen and ffmpeg running for the whole class. The spike in #74 measured Zoom alone at 600–850 MB and the 2 vCPUs at 95–100%, so it can't share the main B1s VM (1 GB, ADR-0001). So a second VM, the recorder, does the recording, and it runs only around class times.

## Decision

- **One pre-built recorder VM, deallocated when idle** (D1). The worker's scheduler starts it **10 minutes before a class** on a Course with recording on, and deallocates it **after the day's last class**: only when no online class is starting, waiting, recording or uploading, and none starts in the next 60 minutes. A class has a hard stop at its end time + 30 minutes (D8), so the VM can't be kept on forever. It is not created per class and not left running.
- **A non-burstable size: Standard_D2as_v4 (2 vCPU, 8 GB)**, or **Standard_D4as_v4 (4 vCPU, 16 GB)** if #125's second run (shared screen at 1080p, D11) still holds its CPU at 100% (D2, changed). It did, on 2026-12-23 (98–99% on average with 2 vCPU, no frame lost), so the size is **Standard_D4as_v4**. The first run on Standard_B2s held its CPU at 98–100% for the whole recording. A B-series VM spends CPU credits at that load, a new one's last about 37 minutes, and Microsoft says it "might lose credits" when it is started, stopped or restarted, which this VM is every day. So a burstable size would be throttled partway through a class. The Azure for Students subscription allows no D-v5 cores; D-v4 and F-v2 have up to 4.
- **Started and stopped through a managed identity on the main VM** (D3). A custom role, assigned on the recorder VM only, can **only read, start and deallocate that one VM** (`Microsoft.Compute/virtualMachines/read`, `…/instanceView/read`, `…/start/action`, `…/deallocate/action`). The worker gets its Azure token from the main VM's identity, so **no Azure keys are stored anywhere**.
- **The recorder polls the app; the app never calls the recorder** (D4). It calls `GET /api/recorder/next` and `POST /api/recorder/:id/status` over HTTPS with **its own token**, and the app stores **only the token's SHA-256** (`recorder_token`). It is given **one class's link at a time, once, from 15 minutes before to 15 minutes after the class's start**; if the recorder fails after taking it, that class is marked failed with an email (#129) and never handed out again. For the upload it gets, from `POST /api/recorder/:id/upload`, **a Google Drive resumable upload session URL for that one file** (valid up to a week), which the app makes in the Course's folder with the Student's own connection; **no Google token is ever on the recorder**. The recorder VM has **no inbound ports**, and the **Drive refresh token never leaves the main VM**.
- **Zoom's rules are an accepted risk** (D13). This is the Student attending unattended, with the class's consent (the per-Course switch, D6), through the **official Zoom app**, under a name the Student chooses (D7). Until 2026-12-27 "(recorder)" was always part of it; the product owner took that out (#236), so telling the class is the Student's part. The recorder **never does anything to get past Zoom's reCAPTCHA or other checks**. If Zoom changes its checks so the app can't join, **recordings fail with an email and nothing else breaks**.
- **Creating the recorder VM, the managed identity and the custom role are named production steps**, done only after this ADR is approved.

## Considered options

- **Record on the main VM:** rejected. Zoom alone needs most of its 1 GB, next to the app, the worker and the database.
- **A new VM created for each class and deleted after:** rejected. Slower to start and more to go wrong on every class.
- **A recorder VM that is always on:** rejected. About $66/month (D2as_v4) for a machine that is idle most of the day.
- **Zoom's web client in a headless browser:** rejected. Zoom refused the join (error 9516) after its invisible reCAPTCHA, in every run of the spike, and we won't get past it.
- **An official Zoom Meeting SDK bot:** rejected. For meetings hosted by others it needs a token from a Zoom user who is already in the meeting, and Zoom Marketplace approval, so it can't record while the Student is away.
- **Azure keys (a service principal secret) in `.env`:** rejected. The managed identity needs no stored secret, and the role can't touch anything but the recorder.
- **The app pushing work to the recorder, or the recorder holding the Drive refresh token:** rejected. The first needs an open inbound port; the second would put lasting access to the Student's Drive on a second machine.

## Cost

The recorder VM is about $0.09/hour while running as a D2as_v4 ($0.18 as a D4as_v4), plus its disk (about $2–3/month): roughly **$7–12/month** for 2–3 online class hours a day on D2as_v4, from the Azure credit. The main VM's memory is unchanged.

## Consequences

- A second machine to keep up: its image (webtop, Zoom, ffmpeg and the agent, versions pinned) is built in CI and pushed to GHCR, and the VM pulls it on start. The image's GHCR package is made public once, by hand (a new package is private even in a public repository), so the recorder holds no pull credential; the only secret on it is the recorder token, in a root-only file on its disk.
- The worker must never leave the VM running by mistake; that is the cost risk, handled in #129.
- If the recorder token leaked, someone could fetch a class's link within 15 minutes of its start, and upload session URLs for a class the recorder has, each able to write one new file into that Course's folder. They can't read, change or delete anything in the Drive, and `done` takes only a file the app made in the Course's folder. Replacing the token in `recorder_token` cuts them off; a session URL already given out stays valid up to a week, for its one file only.
- If the managed identity were misused, it could only start or deallocate the recorder VM.
- Zoom may change its rules or checks at any time; recording then stops working until a new route is found, and the rest of Course-manager is unaffected.
