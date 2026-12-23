# Backups, health checks and restore

These are production actions: the product owner runs them or approves each one. They follow `provision-vm.md`, which sets `RG`, `VM` and `LOC` and creates the `age` key pair (`backup.agekey`, kept offline).

## Part 1: set up (once)

### 1.1 Blob storage for backups, with 7-day expiry

On the laptop:

```bash
export SA=cmbackups$(openssl rand -hex 3)        # storage account names are global and lowercase
az storage account create -g "$RG" -n "$SA" -l "$LOC" --sku Standard_LRS --kind StorageV2 --min-tls-version TLS1_2 --allow-blob-public-access false -o table
# Let your own account read and write blobs (the --auth-mode login commands below need it).
az role assignment create --role "Storage Blob Data Contributor" --assignee "$(az ad signed-in-user show --query id -o tsv)" \
  --scope "$(az storage account show -g "$RG" -n "$SA" --query id -o tsv)" -o table
az storage container create --account-name "$SA" -n backups --auth-mode login -o table

# Delete backups older than 7 days (design §14).
cat > /tmp/lifecycle.json <<'JSON'
{"rules":[{"enabled":true,"name":"expire-backups","type":"Lifecycle",
  "definition":{"filters":{"blobTypes":["blockBlob"],"prefixMatch":["backups/"]},
  "actions":{"baseBlob":{"delete":{"daysAfterModificationGreaterThan":7}}}}}]}
JSON
az storage account management-policy create --account-name "$SA" -g "$RG" --policy @/tmp/lifecycle.json -o table

# A write-only SAS for the VM: create and write, no read or list, valid one year. Renew it before it expires.
az storage container generate-sas --account-name "$SA" -n backups --permissions cw --expiry "$(date -u -d '+1 year' +%Y-%m-%dT%H:%MZ)" --auth-mode key -o tsv
```

**Check:** `az storage account management-policy show --account-name "$SA" -g "$RG"` shows the `expire-backups` rule.

### 1.2 healthchecks.io checks

Create three checks, emailing your Gmail (design §10):

| Check | Period | Grace | Pinged by |
|---|---|---|---|
| `reminders` | 1 minute | 60 minutes | the worker, while the scheduler and email are healthy |
| `capture` | 1 minute | 60 minutes | the worker, while WhatsApp is connected and no message has waited over 30 minutes for the AI (from #12) |
| `backup` | 1 day | 26 hours | `ops/backup.sh`, after a successful upload |

So a stopped worker or VM is emailed within about 61–70 minutes, and a missed backup within 26 hours.

### 1.3 Secrets on the VM

```bash
sudo sh -c 'printf "BACKUP_CONTAINER_URL=%s\n" "https://<SA>.blob.core.windows.net/backups" >> /opt/course-manager/.env'
sudo sh -c 'printf "BACKUP_SAS=%s\n" "<the SAS from 1.1>" >> /opt/course-manager/.env'
sudo sh -c 'printf "HEALTHCHECK_REMINDERS_URL=%s\nHEALTHCHECK_BACKUP_URL=%s\n" "<reminders ping URL>" "<backup ping URL>" >> /opt/course-manager/.env'
```

From #12, the capture ping and the AI service:

```bash
sudo sh -c 'printf "HEALTHCHECK_CAPTURE_URL=%s\nNIM_API_KEY=%s\nNIM_MODEL=%s\n" "<capture ping URL>" "<NVIDIA NIM key>" "<the model ai-eval passed with>" >> /opt/course-manager/.env'
```

The worker reads these after the next deploy (the Deploy workflow). Without `NIM_API_KEY` and `NIM_MODEL`, messages queue and the AI loop re-checks every 5 minutes.

### 1.4 The nightly backup

`ops/` is copied to `/opt/course-manager/ops/` by every deploy. Install the cron line once:

```bash
sudo crontab /opt/course-manager/ops/crontab     # 02:00 Asia/Colombo (20:30 UTC)
sudo /opt/course-manager/ops/backup.sh           # run it once now
```

**Check:** the output ends with `backup uploaded: <date>.dump.age`, the file is in the container, and the `backup` check on healthchecks.io turns green.

### 1.5 Test that stopping the worker emails you

```bash
cd /opt/course-manager && sudo docker compose stop worker
```

Within about 70 minutes, healthchecks.io emails that `reminders` is down, and the app shows "Reminders may be delayed". Then `sudo docker compose start worker`. Log the times in the restore-test log below.

## Part 2: monthly, download a backup (decision U9)

Backups live in the same Azure subscription as the VM. Once a month, keep a copy of the newest one off Azure:

```bash
LATEST=$(az storage blob list --account-name "$SA" -c backups --auth-mode login --query "sort_by([], &properties.lastModified)[-1].name" -o tsv)
mkdir -p ~/course-manager-backups && az storage blob download --account-name "$SA" -c backups -n "$LATEST" -f ~/course-manager-backups/"$LATEST" --auth-mode login
```

It stays encrypted; only `backup.agekey` opens it.

**Attachments (M2, #57)** live in their own account (ADR-0001), not in the nightly backup. Download them in the same monthly step, and encrypt them with the same age key before they sit on your laptop:

```bash
AA=cmattach89f391   # the Attachments account
KEY=$(az storage account keys list -n "$AA" -g course-manager-rg --query "[0].value" -o tsv)
D=$(mktemp -d) && az storage blob download-batch --account-name "$AA" --account-key "$KEY" -s attachments -d "$D" -o none
tar -C "$D" -cf - . | age -r "$(age-keygen -y backup.agekey)" > ~/course-manager-backups/attachments-$(date +%F).tar.age && rm -rf "$D"; unset KEY
```

Deleted Attachments stay recoverable for 7 days through blob soft delete (Azure portal → the account → Containers → attachments → Show deleted blobs → Undelete).

### Attachments account (created 2026-12-02, approved in #114)

Standard LRS, Hot, TLS 1.2, no public access, in `course-manager-rg` (indiasouthcentral); private container `attachments`; CORS `PUT` from `https://course-manager.piragenth.dev` with `content-type`, `x-ms-blob-type`, `x-ms-version`; soft delete 7 days. The four `ATTACHMENTS_*` settings are in `/opt/course-manager/.env` (root-only). To rotate the key: `az storage account keys renew -n cmattach89f391 -g course-manager-rg --key key1`, then replace `ATTACHMENTS_ACCOUNT_KEY` in `.env` and restart `web`. The worker's link is signed with the same key, so make a new one too (next section).

**The limit is 3 GB** for all Attachments together (`MAX_TOTAL_BYTES`, #121), because Azure's free 5 GB is shared with the backups. Settings → Your data shows the space used. At the limit, Add Attachment refuses and files from groups wait; both work again once Attachments are deleted.

### The worker's link to Attachments (M3, #119; expires 2027-12-13)

Lets the worker create and read files, nothing else (ADR-0001). Run on the laptop, signed in with `az login`. **Renew it each year**: the same steps with a new date.

```bash
AA=cmattach89f391
KEY=$(az storage account keys list -n "$AA" -g course-manager-rg --query "[0].value" -o tsv)
END=$(date -u -d "+1 year" +%Y-%m-%dT00:00Z)
az storage container policy delete --account-name "$AA" --account-key "$KEY" -c attachments -n worker -o none 2>/dev/null
az storage container policy create --account-name "$AA" --account-key "$KEY" -c attachments -n worker --permissions cr --expiry "$END" -o none
az storage container generate-sas --account-name "$AA" --account-key "$KEY" -n attachments --policy-name worker --https-only -o tsv; unset KEY
```

Put the output in `/opt/course-manager/.env` as `ATTACHMENTS_WORKER_SAS='…'` (in single quotes), then `sudo docker compose up -d worker`. A new policy can take up to 30 seconds to work. When the link has expired, files from groups show as "Couldn't save" in the Activity Log, and the worker logs `Blob write failed (403)`. To cut the worker off at once, run the `policy delete` line alone.

## Part 3: restore

**Prerequisites, both offline (from your password manager):**
- `backup.agekey`, the `age` private key, to decrypt the backup;
- the `DATA_ENCRYPTION_KEY` line, so restored WhatsApp keys and message text can be read. Without it the data restores, but stored message text stays unreadable.

1. **Get the backup** (on the laptop): download the newest `<date>.dump.age` (Part 2), then decrypt it:
   ```bash
   age -d -i backup.agekey -o restore.dump <date>.dump.age
   ```
2. **Prepare the VM.** On a rebuilt VM, follow `provision-vm.md` first and put the offline `DATA_ENCRYPTION_KEY` back into `/opt/course-manager/.env`, with the other secrets. Copy `restore.dump` to the VM: `scp restore.dump <vm>:`.
3. **Restore into a fresh volume** (always: a newer schema left in place would clash with the next migrations):
   ```bash
   cd /opt/course-manager
   sudo docker compose stop web worker
   sudo docker compose rm -sf postgres && sudo docker volume rm course-manager_pgdata
   sudo docker compose up -d --wait postgres
   sudo docker compose exec -T postgres pg_restore -U app -d course_manager --no-owner < ~/restore.dump
   ```
4. **Force a WhatsApp re-link, before the worker starts** (from #11): restored signal keys are out of date, so clear them; you pair again from Settings afterwards.
   ```bash
   sudo docker compose exec -T postgres psql -U app -d course_manager -c "delete from wa_auth_key; update wa_session set creds_enc = null, status = 'unlinked';"
   ```
5. **Deploy the matching version.** Run the Deploy workflow with the SHA that was running when the backup was taken (`IMAGE_TAG` in the old `.env`). Then deploy newer SHAs as usual; their migrations bring the schema up to date.
6. **Check:** sign in, see your Courses and Deadlines, and wait for the next scheduler tick (the banner clears within a minute). Delete `restore.dump` and `~/restore.dump`: they're unencrypted. Open the Android app once, so phone reminders have the phone's address of today.

## Restore-test log

| Date | Where | What | Result |
|---|---|---|---|
| 2026-11-21 | Laptop rehearsal (production `compose.yaml` Postgres, fake Blob) | `ops/backup.sh` → encrypted upload → download → `age -d` → `pg_restore` into a fresh Postgres 16 | Restored all 16 tables, the user and the Semester; `health_signal(backup)` recorded |
| _to do_ | The VM | Part 3 against a real nightly backup, before M1a ships | |
| 2026-11-22 | The VM | Part 1.5: worker stopped 14:22 UTC, started 15:37 UTC | Both the `reminders` and `capture` emails arrived (M1a release check, #18) |
