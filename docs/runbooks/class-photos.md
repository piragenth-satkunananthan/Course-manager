# Class photos: the Azure reader

Azure Document Intelligence, free plan (F0), turns photos and scanned PDFs from switched-on Class Groups into text ([design](../designs/class-photos.md), [ADR-0010](../adr/0010-azure-reads-class-photos.md)). The resource is `course-manager-photo-test` in `course-manager-rg`, Central India. The free plan can't cost money: past 500 pages a month it refuses, and the app stops at 450.

## How it was set up

```bash
az cognitiveservices account update -n course-manager-photo-test -g course-manager-rg --custom-domain <a name nobody uses>   # once; can't be changed
az role assignment create --assignee-object-id <identity of course-manager-vm> --assignee-principal-type ServicePrincipal \
  --role "Cognitive Services User" --scope <id of the reader>       # this one resource only
az resource update --ids <id of the reader> --set properties.disableLocalAuth=true   # no keys: only that identity gets in
```

Then, on the main VM, `PHOTO_READER_URL=<its address, https://….cognitiveservices.azure.com>` in `/opt/course-manager/.env`, and `cd /opt/course-manager && sudo docker compose up -d worker`.

## Before a group is switched on

Its pinned notice must say (P6): "Photos and files posted in this group are read by AI services (Microsoft Azure and NVIDIA) to find class dates. Please don't post personal photos here." Then Settings → WhatsApp → "Read photos in …".

## Stop everything

Empty `PHOTO_READER_URL=` and run `sudo docker compose up -d worker`: photos are then listed as "Couldn't read". Or switch the group off in Settings: nothing more is fetched, and photos not read yet are erased.

## Pages used this month

```sql
select coalesce(sum(ocr_pages), 0) from wa_file where ocr_at >= date_trunc('month', now(), 'UTC');
```
