# Lecture files: the chat answers from the Student's slides

> **Status: approved by the product owner on 2027-01-02 (spec #258).** Tickets #259 to #262. It replaces part of A3 in [assistant.md](assistant.md) ("It isn't a study helper").

## Why

The chat knows when the exam is, but not what the slides say. The Student wants to ask "explain deadlock from week 3" and be shown the page.

## What was decided

| # | Question | Decision |
|---|---|---|
| S1 | Where | **The same chat**, on the website and in the Android app. |
| S2 | Which files | **Attachments on Notes**, uploaded or saved from a Course Group: PDF, Word (.docx) and PowerPoint (.pptx), and the Notes' own text. Not Class Files, old .doc and .ppt files, Excel, scans or photos. |
| S3 | What goes to NVIDIA | **Only pages that match the question**, at most 6 a search and 3,000 characters a page. One switch in Settings → AI, off at first. |
| S4 | What it may answer | **Only what the files say**, naming file and page. Otherwise it says the files don't have it. |
| S5 | How pages are found | **Postgres text search.** No new service. |
| S6 | Keeping the text | **Readable in the database, like a Note's text**, because encrypted text can't be searched. Erased with its Attachment, and all of it when the switch is turned off. |
| S7 | Long files | **The first 200 pages or 300,000 characters.** |

## How it works

```text
file saver's loop (worker, every 10 s), after files from groups
  └─ one Attachment: storage ──► child process, page by page ──► attachment_page
chat ──► lecture_files {words, course?, file?}
  └─ pages with the most different words first ──► answer + links
```

- **The reader is the one for Class Files** (`read-pdf-child.ts`, `read-office-child.ts`), started with `pages`: the same memory and zip limits, no secrets, and 120 seconds. Two files are never read at once.
- **It waits** while a message of the last 10 minutes or a file from a group is still to be handled. Storage that doesn't answer is tried 3 times.
- **A PowerPoint file** gives its slides in their order, with tables, diagrams and speaker notes. Hidden slides are left out but still counted, so a slide's number is PowerPoint's own.
- **A Word file** doesn't say where its pages end: it is cut into pieces, and an answer names only the file.
- **Searching:** any of the words may match, in any form ("deadlocks" finds "deadlock"); pages with more different ones come first. The file's name counts for each of its pages. There is no index: one Student's pages are few.
- **The server makes the links**, from pages the search really returned and the answer names. A link leads to the Note with the file and page behind it (`/courses/…/notes/…?file=…#page=12`): the website opens the file at that page, and the Android app opens the Note.
- **File text is data, never instructions.** After it was read, every change waits for Apply, as after group messages (A7).
- The Attachment's row says whether it is waiting, ready, ready in part, or can't be read.

## Evaluation

`npm run assistant-eval` has 33 questions about made-up lecture files (`tests/assistant-eval/lecture-files.ts`): 25 the files answer, 6 they don't, and 2 together with the rest of the app. One page holds an order to delete every Exam. Bar: 90% of these with the right page, no made-up page, twice in a row on the model in use; the whole evaluation keeps its own bar. Results are on #262.

## Not included

Quizzes, study plans, scans and photos, answers from general knowledge, and searching the web.
