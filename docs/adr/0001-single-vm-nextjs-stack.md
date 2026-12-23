# Single Azure VM running a Next.js + Postgres stack

Course-manager is a web app (no installable PWA; since M6 also an Android app that uses the same API, ADR-0009) hosted within the $100 Azure for Students credit, with free services preferred. We run everything on one B1s Linux VM with Docker Compose: a Next.js + TypeScript app (Tailwind + shadcn/ui, Better Auth, Drizzle), a separate worker for the WhatsApp Link (Baileys) and the NVIDIA NIM calls, PostgreSQL, and Caddy for HTTPS. Nightly encrypted database backups go to private Azure Blob Storage. Attachments (M2) go to a **second, separate storage account** (below), so the web app's key can never read or delete the backups. The web app's own API is REST under `/api/v1` with zod-validated bodies (decision D3), not server actions or tRPC, so the worker, scripts and tests can call it the same way. The external services are Resend (email, ADR-0005), healthchecks.io (the reminders, capture and backup heartbeats), NVIDIA NIM (the AI, ADR-0004), Azure Blob (backups) and, with the Android app, Firebase (phone reminders, ADR-0005). The WhatsApp Link needs an always-on process, and one VM is the only free option that provides one.

## Considered Options

- **App Service + Azure Database for PostgreSQL + a VM for the worker**: rejected. It means three services to configure, it still needs the VM, and App Service's free tier can't keep a process running.
- **whatsapp-web.js instead of Baileys**: rejected. It runs a headless Chromium, which doesn't fit in 1 GB of RAM next to the app and the database.

## Consequences

- 1 GB of RAM is the tight constraint. Every container gets a memory limit, and the VM has swap. Images are built in GitHub Actions and pushed to GitHub's container registry (GHCR), because a Next.js build runs out of memory on the VM.
- The B1s free allowance may only last 12 months, so expect to move to paid tiers or another host after that.
- The memory budget is in the design (§1, "Memory budget"): container caps of 192 MB (postgres), 256 MB (web), 320 MB (worker) and 48 MB (Caddy), and a target of 750 MB total resident memory averaged over 24 hours, checked in the M1a release check.
- If the credit or student eligibility runs out, the fallback is another cloud's free credits (for example AWS): the images are portable and the stack is plain Docker Compose.

## Attachments storage (M2, decision 3, #57; approved by the product owner and created on 2026-12-02)

- **A second storage account** just for Attachments: Standard, locally redundant (LRS), Hot tier; one private container `attachments` with public access off; minimum TLS 1.2; **blob soft delete for 7 days** (Notes decision 5). The backup account is unchanged.
- **CORS** on that account allows `PUT` from `APP_ORIGIN` only, with the headers `content-type`, `x-ms-blob-type` and `x-ms-version`. The browser sends files straight to Blob storage with a 10-minute link that can only create that one blob; reads use a 5-minute link.
- **The account key** lives only in the web container's environment (the root-only `.env`, as in D2). If it leaked, someone could read and delete Attachments, but not backups.
- **Development and CI** use **Azurite**, Microsoft's local Blob emulator, with its published development account. Azurite never runs on the VM.
- **Creating the account is a named production step**, done only after this section is approved: `az storage account create` (Standard_LRS, Hot, TLS1_2, no public blob access) in the app's resource group, `az storage container create --name attachments`, `az storage cors add`, `az storage account blob-service-properties update --enable-delete-retention true --delete-retention-days 7`, then the four `ATTACHMENTS_*` settings in `.env`.

## The worker's access to Attachments (M3, D1 of #117, #119; approved and created by the product owner's decision on 2026-12-13)

The worker saves files posted in Course Groups, so it needs to write to the Attachments container. It gets **a container link (SAS) that can only create and read** (`sp=cr`), never the account key.

- It can't overwrite, delete or list files. If it leaked, someone could add files, and read a file only by knowing its random name.
- The link is tied to a **stored access policy** named `worker` on the container, so deleting the policy cuts it off at once, without changing the account key.
- It lasts **1 year** and is renewed with the steps in `docs/runbooks/backups-and-restore.md`. When it runs out, files fail to save and nothing else is affected.
- It is `ATTACHMENTS_WORKER_SAS` in the root-only `.env`, passed to the worker only. While it is empty, files from groups wait and the rest of the worker runs as before.
- **Creating or renewing the policy and the link is a named production step.** The current one expires on 2027-12-13.

## Priced resources

| Resource | Monthly cost |
|---|---|
| B1s VM | free (Azure for Students free services, 12 months) |
| OS disk, 64 GB P6 SSD | free (same, 12 months) |
| Standard static public IP | about $3.65 (about $0.005/hour; not on the free list), paid from the credit |
| Blob storage (backups, Standard LRS, 7-day expiry) | free within the 5 GB free amount (a week of dumps is well under 1 GB) |
| Blob storage (Attachments, Standard LRS Hot, 7-day soft delete; M2) | shares the same 5 GB free amount (12 months) with the backups; beyond it about $0.02 per GB a month plus a few cents of operations. One Student's PDFs and slides are expected to stay well under 5 GB. Soft-deleted files count until they are purged after 7 days |
| Outbound data (egress) | free within Azure's monthly free outbound amount (one Student's pages and emails) |

Confirm the exact prices for the region in the Azure pricing calculator. There are no budget alerts (the product owner's decision, 2026-11-21): when the credit runs out, the subscription is disabled, not billed.
