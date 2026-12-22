# Class Files: the AI reads files posted in the Class Group

> **Status: approved by the product owner on 2026-12-13 (spec #133), with F6–F11 as recommended.** Milestone M4, after M3's first slice (#119). PDF, Word and Excel are built (#134–#138), and the product owner switched reading on on 2026-12-15. Photos and scanned PDFs (#139, #140) are not built. Real files were checked on the live site on 2026-12-22 (#141): five of six were read. Two caused one change each, and both match their file; three changed nothing, which wasn't checked against their text. The sixth is Possibly Missed, because the AI provider was down.

## Why

Exam and lecture timetables are often posted in the Class Group as a file, with little or no text. Today such a message is stored as "no text" and nothing happens, so the Student can still miss what the file says.

## What the product owner decided (2026-12-13)

| # | Question | Decision |
|---|---|---|
| F1 | Which groups | **Class Groups only.** Files in Course Groups are saved (M3, #117) but not read by the AI. |
| F2 | Which files | **PDF, Word and Excel files with real text first. Photos and scanned PDFs second**, after a test shows they are read accurately. |
| F3 | How changes reach the app | **Everything is applied straight away, with Undo**, including a new weekly timetable. No review step (ADR-0003). |
| F4 | Keeping the file | **Kept, and opened from the change it caused.** This replaces D5 of #117 ("Class Group files are not saved"). |
| F5 | What may go to NVIDIA | **Every file.** Nothing is held back, so marks lists with names and index numbers are sent too. The class is told first (see "Before it goes live"). |

## Approved recommendations

Approved with the spec.

| # | Question | Recommendation |
|---|---|---|
| F6 | Rows about Courses the Student doesn't have (a faculty timetable lists dozens) | **Skipped, not logged one by one** as Unknown Courses. The file's Activity Log entry says how many rows were skipped, so a Course under an unfamiliar name can still be noticed. |
| F7 | From when a new weekly timetable counts | **The date the file gives; if none, the day after it was posted.** Never before the Semester starts. Earlier weeks, and their Attendance, stay as they were. |
| F8 | What a new weekly timetable replaces | **Only the kinds of class it lists, for the Courses it lists.** A lecture timetable replaces CS2010's lectures and leaves its labs alone. A Course missing from the file is untouched. |
| F9 | How long Class Files are kept | **Until the Semester is archived**, like message text (ADR-0006), because they can hold classmates' details. The Student can delete one sooner. |
| F10 | Long files | **The first 40 pages or 60,000 characters are read.** If there was more, the Activity Log says so. Files over 20 MB are listed, not read. |
| F11 | A file the sender deletes for everyone | **Its changes are undone**, as for a deleted message, unless the Student has edited the item since. The file is kept, as in #117 (D6). |

## How it works

```text
WhatsApp (Class Group) ──► worker: Ingest
                             ├─ inbox_message, held until its file is read (at most 15 min)
                             └─ wa_file row (from #119), with no Course
file saver (#119): download, check, store
file reader (new, one file at a time, in a child process)
  ├─ PDF / Word / Excel → plain text that keeps table rows and columns
  ├─ no text in it (a scan) → "couldn't read" until photos are supported
  └─ text stored encrypted on wa_file
AI loop: one batch for this file alone = caption + file text + the usual context
  └─ validate → apply in one transaction → Auto Changes, all in one batch
Activity Log: "Read exam-timetable.pdf: 6 changes, 31 rows for other Courses" [Open file] [Undo all]
```

- **The caption waits for its file**, so "Final exam timetable 👇" is read together with it. If the file isn't ready after 15 minutes the caption is processed alone, and the file later by itself. A caption flagged then stays flagged.
- **An edited caption takes the file over:** what both changed before is withdrawn, and they are read together again. If reading is switched off by then, only the caption is read again and the file's changes stay.
- **The same file again** (same SHA-256 in any Class Group of the Semester) is skipped and only its caption is read (#138). It is read again when the first one never arrived, or its message was deleted for everyone; not when the Student deleted the stored file. A corrected version is a new file: the most recently sent one wins, as for messages.
- **Reading a file again:** the Student can ask the Assistant to (#147, `assistant.md`).
- **File text is data, never instructions**, the same rule as for messages.

## Reading files safely

Files come from other people and the VM is small (887 MB of memory, one CPU; the worker's cap is 320 MB).

- Reading runs in a **child process**: 128 MB heap, 200 MB in all on top of an idle Node (set by the system, because a PDF's unpacked streams don't count as heap), stopped after 60 seconds, with none of the worker's secrets. If the container runs out of memory, the system stops the reader first. A file that crashes or hangs it can't stop messages or reminders.
- Word and Excel files are zips. The unpacked size is capped at 50 MB **while** unpacking, so a zip bomb is refused. Macros and links are never run or followed.
- PDF text is taken with its position on the page and rebuilt into rows; plain text order scrambles tables. A page stored sideways is turned upright first. It uses `unpdf`.
- Word and Excel files are unpacked by Node itself and parsed by `sax` (#135). The ready-made Word and Excel libraries unpack a whole file into memory first, without a cap.
- Word and Excel tables become one line per row with `|` between the cells. A merged cell's value is repeated in every row and column it covers, so each row can be read by itself. Excel dates, times and percentages are written as a person sees them, dates as 2026-12-14.
- **Only what a person sees on opening the file is read:** not hidden sheets, rows or columns, nor hidden or deleted text.
- Old `.doc` and `.xls` files, and password-protected files, are listed as "couldn't read".
- Logs hold ids, sizes and timings only, never names or text.

## The AI contract

`ops.v1` becomes `ops.v2`, with one new operation. Everything else is unchanged.

```text
set_weekly_classes {
  courseId, kind: lecture | tutorial | lab,
  effectiveFrom?: date,
  classes: [{ quote, weekday, start, end, location?, sessionGroup?, everyWeeks?: 1 | 2 }]   at least one
  sourceMessageIds
}
```

- **Limits.** A message batch keeps its 10 operations. A file batch may apply 40; the rest are flagged Possibly Missed with the existing alert.
- **Validation before anything applies:** real Course; end after start; no two of the new classes of one Course overlap for the same Session Group; `effectiveFrom` inside the Semester; a Session Group the Course has.
- **It can't empty a timetable.** An operation with no classes is refused, so a badly read file never removes a Course's classes without replacing them.
- **Session Groups.** A class for another group is stored with that group, so the Student doesn't see it, as today. A group name the Course doesn't have makes the file Possibly Missed.
- **Two timetables in one file** (several years or batches): only rows matching the Student's Courses count. If the same Course appears twice with different times and nothing says which applies, nothing is applied for it and the file is Possibly Missed.

- **Checked against the file.** Models mix up rows, so for each class the AI copies the file's own words (`quote`). The app refuses the operation unless those words are in the file, name the Course, and agree with the day and start time. The end time and the place aren't checked.
- **A Course left out is never quiet.** If the AI reads a weekly timetable in the file, and the file has the code of another of the Student's Courses that the AI gives nothing for, the file is Possibly Missed.
- **Slots are joined.** Hour-long slots that follow each other in the same place are one class, so Attendance counts it once.
- **Only from a file.** A plain message about one class never replaces a Course's whole timetable: the operation is refused unless its message has a Class File.
- **Only what differs changes.** A class that is already right keeps its row, and so its Session Changes; a file that names no place doesn't clear one. The same timetable again changes nothing.
- **A marked class is never taken.** If the file's date is before the last class the Student marked, the new timetable counts from the day after that mark.
- **Older files lose.** If a class of that Course and kind was set by a later message, or by the Student after the file was posted, the file changes nothing for it.
- **A later start can't be applied.** When a file moves the start of a timetable that hasn't started yet to a later date, nothing changes and the file is Possibly Missed: ending and adding classes can't bring the old ones back for the weeks between.
- **Every 2 weeks** starts in the class's first week after the timetable counts; "week A" and "week B" aren't read.

## Data (expand-only migrations)

- `class_session` gains `effective_from` and `effective_until` (both nullable). A new timetable ends the old class the day before and adds a new one. **Rows are never changed in place or deleted by the AI**, because Attendance hangs off them: moving a class from Monday to Wednesday in place would orphan every mark already made.
- `class_session` also gains `version`, `field_set_at`, `source` and `deleted_at`, and joins `writeEntity` and `entity_type`, so Undo and "most recently sent wins" work as for Assignments. The AI may add a class and set `effective_until` on an existing one, nothing else. A class replaced before it started gets an `effective_until` before its `effective_from`, so it never meets. A class moved to another day still shows if either day is within its dates, so a mark on it keeps counting. Deleting a class by hand hides its row (kept for history) and deletes its Session Changes and Attendance marks for good, as the confirmation says.
- Everything that works out occurrences respects the two dates: timetable, calendar, dashboard, Attendance totals, Calendar Feed, Export and the AI context.
- `change_risk` gains `timetable`, for a changed weekly timetable.
- `user.read_class_files` (default false) is the switch in Settings. While it is off, no Class File is stored, downloaded or sent to the AI.
- `wa_file.course_id` becomes nullable. `wa_file` gains `text_enc`, `read_status` (`waiting`, `read`, `no_text`, `failed`), `truncated` and `batch_id` (the AI's batch for this file).
- Archiving the Semester erases a Class File's blob and text but keeps its row, so the Activity Log still knows which changes came from it.
- The rows for other Courses are counted by the app from the course codes in the text, not by the AI: a row counts when it names course codes and none is the Student's. A Course the AI reports as unknown is recorded unless only the file names it.
- A Class File has no Course, so it is not an Attachment on a Note. Its blob is tracked by `wa_file` itself, under the same storage account, 3 GB limit, erase-on-delete and Export rules.

## Screens

- **Activity Log**, one entry per file: "Read exam-timetable.pdf: 6 changes", with the changes listed under it, **Open file**, **Delete file** and **Undo all** (the existing Undo batch). Each change also has its own Undo.
- **Delete file** erases the stored file and its text for good; its changes stay. A file that couldn't be read has Open file and Delete file too.
- **Over 20 MB:** "timetable.pdf is over 20 MB, so it wasn't saved". A photo sent as a file is listed as "Couldn't read"; ordinary photos in the chat are not, until the photo test (#139).
- **Nothing found:** "Read notice.pdf: nothing to change", shown quietly. **Not read:** "Couldn't read timetable.jpg. Check it yourself", under Possibly Missed.
- A changed weekly timetable counts as a **risky change**: highlighted for 7 days and listed in the digest's "Check these", like a cancelled class. Each class that ends or starts is its own change; the digest puts them on one line.
- **The Course's weekly classes** show "from 5 Jan" or "until 4 Jan" when a class has those dates.

## Photos and scanned PDFs (second step)

The pinned model reads text only. The NVIDIA account also lists image-reading models (for example `nvidia/nemotron-3.5-super-vl-120b-a12b`). They were tried on 2026-12-19 and 2026-12-20, but none answered an image request, so nothing is measured yet (#139, `docs/class-photo-test.md`). The test comes first:

- one real timetable and made-up ones in varied layouts, each with its right answers written before any model runs (at least 15 real photos were planned; the product owner made them optional on 2026-12-19);
- **pass: every date and time right, and none invented**; speed and free-tier limits recorded;
- if no model passes, photos stay "couldn't read, check it yourself".

Class Groups also get personal photos, so **which images are sent is decided by the product owner after the test**. F5 covers files, not every picture in the group.

## Before it goes live

1. **The class is told.** The Class Representative's pinned notice must say that files posted in the Class Group, including any marks lists, are read by an AI service (NVIDIA) and kept until the end of the Semester. Reading stays switched off until the product owner confirms this is pinned. (Switched on by the product owner on 2026-12-15.)
2. **The evaluation passes** with file cases added: exam timetable, weekly timetable, another year's timetable, a marks list (no changes), a notice with nothing in it, and a file containing instructions to the AI. The bar is unchanged: 100% of deadline cases, 95% overall, no wrong changes. The model in use must pass; results on Kimi and Mistral are recorded. (Passed before the timetable reading was merged, PR #162: 77 of 77 on all three. NVIDIA has retired Mistral since.)
3. The worker's memory is measured on the VM while reading a 20 MB PDF. (Measured on 2026-12-19 with a made-up 19.6 MB PDF, in a separate container from the live image: about 216 MB at most, worked out from its parts, of the worker's 320 MB; #134.)

## Risks

| Risk | What limits it | What remains |
|---|---|---|
| A misread table puts wrong dates in | Rows and columns kept, validation, highlighted as risky, Undo all, the original one tap away | A believable wrong time is applied until the Student notices. Accepted in F3 |
| Classmates' details go to NVIDIA | The class is told first; files erased when the Semester is archived | They are still sent. Accepted in F5 |
| A long timetable is cut off mid-answer | One file per batch, output limit measured in the evaluation; a cut-off answer is rejected whole, never half applied | The file is Possibly Missed |
| Reading a file exhausts the VM | Child process with its own memory and time limits, one file at a time | That file isn't read |

## Not included

Reading files in Course Groups; PowerPoint, voice notes and video; searching inside files; Tamil and Sinhala script; files posted before this goes live.
