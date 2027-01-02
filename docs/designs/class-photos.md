# Class photos: reading photos and scanned PDFs from a Class Group

> **Status: approved by the product owner on 2026-12-25, P1–P6 as recommended.** Built as described here, with every group off. It replaces "Photos and scanned PDFs (second step)" in [class-files.md](class-files.md), and was built as #140. Decision record: [ADR-0010](../adr/0010-azure-reads-class-photos.md).

NVIDIA has refused every image since at least 2026-12-19. In the test of 2026-12-25 ([class-photo-test.md](../class-photo-test.md)) Azure's text reader and the app's own AI got every dated item right. Weekly timetable grids failed.

## How it works

```text
a photo in a Class Group that is switched on (P2), or a PDF without text
  worker downloads it                       as any Class File, 20 MB at most
  Azure Document Intelligence (layout)      picture → text and tables
  ├─ no text, or nothing about classes      → the photo and its text are erased at once
  └─ the text → the usual AI on NVIDIA      as the text of any Class File
       ├─ a dated item (exam, test, deadline, moved class)   → P3
       ├─ a weekly class                                     → always Possibly Missed
       └─ a word of a code, date or time that Azure is unsure of → Possibly Missed
```

### A PDF with text and scanned pages (#234, approved 2026-12-26)

A page counts as a scan when a picture covers a quarter of it or more and it has fewer than 300 characters of text. The first 2 such pages, wherever they are, go to Azure if the group is switched on. Their text goes to the AI together with the PDF's own, so **everything found in that file is listed to check**, also what was typed. If Azure doesn't answer in 3 tries (11 minutes), refuses, or finds no words, the PDF's own text is read and applied as before. Activity names every such page that wasn't read, also when the group is off. A page with a large picture and more text than that isn't noticed, nor are pictures in Word and Excel files.

## Decisions

| # | Question | Decided |
|---|---|---|
| P1 | Who turns the picture into text? | **Azure Document Intelligence, free plan (F0), Central India**, in the Azure account the app already uses. NVIDIA still gets only text. |
| P2 | Which photos are sent? | **Every photo in the Class Groups the Student switches on, one switch per group, off at first.** Meant for a notices group: a chatty group has personal photos, and the app can't tell before reading. |
| P3 | Are dated items applied by themselves? | **Not at first.** All go to Possibly Missed until the Student has checked 10 real photos and says yes. Then as for other Class Files: applied, marked, with Undo. |
| P4 | How long is a photo kept? | **As any Class File, until the Semester is archived**, if something was found in it. A picture naming at least 3 Courses the Student doesn't have counts as something found (#256), so they can be added from it. Otherwise it is erased at once. At Azure the result is deleted as soon as it is read (Azure's own limit is 24 hours). |
| P5 | What if the free amount is used up, or Azure doesn't answer? | **"Couldn't read photo. Check it yourself"** in Activity. The app counts pages and stops at 450 of the 500 a month. It never moves to a paid plan by itself. |
| P6 | Does the pinned notice change? | **Yes, before any group is switched on.** Text below. |

**Pinned notice, to add:** "Photos and files posted in this group are read by AI services (Microsoft Azure and NVIDIA) to find class dates. Please don't post personal photos here."

## Limits of the free plan

500 pages a month, 4 MB a file, one request a second, and 2 pages of a PDF: its first 2, or the ones the app names (checked on the free plan on 2026-12-26). A photo over 4 MB is listed as "Couldn't read", not made smaller: WhatsApp's own photos are far below that, and the server has little memory (decided while building). For a longer scan, Activity says that only its first part was read.

## Access

The main VM's managed identity gets a role on this one resource, so no Azure key is stored. This needs a named address on the resource; the test resource is replaced or changed for it. Both are production steps, approved on 2026-12-25.

## Before it is switched on

1. The test passes again through the app's own code, on all three AI models. Kimi has not answered yet; the product owner decides whether to wait for it.
2. The worker's memory is measured on the VM with a large photo.
3. The product owner confirms the new notice is pinned.

## Risks

| Risk | What protects against it | What stays |
|---|---|---|
| A misread date | P3, Azure's own confidence per word, validation, Undo | A believable wrong date, once P3 is switched on |
| Real photos are worse than the made-up ones | 10 real photos checked by hand first | Not known until then |
| Personal photos reach Azure | One switch per group, the notice, erased at once when nothing is found | They are sent before anyone can know what they show |
| Text in a photo that gives the AI orders | Handled as in any Class File: it is data, and every change is validated | As for Class Files |
