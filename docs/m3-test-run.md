# M3 test run (#118)

Before building M3 (#117): check on the production VM that the worker's WhatsApp Link can download files posted in a linked Course Group, how fast, with how much memory, and what happens to an old file.

`spikes/m3/probe.ts` is the worker's WhatsApp loop, unchanged, plus a probe that downloads each PDF or Office document posted in a linked group, checks its SHA-256 and size against WhatsApp's, and logs the result. It writes no files and nothing to Blob storage. It runs **instead of** the worker (same lock), so messages are still ingested. While it runs, the scheduler and the AI loop are stopped: messages wait and are processed when the worker starts again. Run it away from the Daily Digest time.

## Running it

From the laptop:

```sh
npx esbuild probe=spikes/m3/probe.ts --bundle --platform=node --target=node22 --format=esm --outdir=/tmp/m3 --packages=external
scp -i ~/.ssh/course-manager /tmp/m3/probe.js cmadmin@<FQDN>:probe.mjs
ssh -i ~/.ssh/course-manager cmadmin@<FQDN>
```

On the VM:

```sh
cd /opt/course-manager
sudo docker compose stop worker
sudo docker compose run --rm --no-deps -v ~cmadmin/probe.mjs:/app/dist/probe.mjs worker node dist/probe.mjs
# … the posts below; Ctrl-C to stop
sudo docker compose start worker
```

## Posts needed

Someone **other than the Student** posts these in a linked Course Group (the app ignores the Student's own messages):

1. A small PDF (with a caption) and a small PDF (without one).
2. A Word, an Excel and a PowerPoint file.
3. A PDF of about 20 MB (memory and time).
4. A photo, and a PNG sent as a document.
5. A file first posted at least 2 weeks ago, **forwarded** into the group (the old-media path).
6. With the probe stopped for about an hour: a PDF. Start the probe again: it should arrive and download.

## Results

| # | Post | Downloaded | SHA-256 and size match | Time | Re-upload asked | Peak memory | Notes |
|---|---|---|---|---|---|---|---|
| 1 | | | | | | | |
| 2 | | | | | | | |
| 3 | | | | | | | |
| 4 | | | | | | | |
| 5 | | | | | | | |
| 6 | | | | | | | |

**Conclusion:** _(does anything change the plan in #117?)_
