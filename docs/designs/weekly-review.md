# Weekly review (#268)

One email a week, and the same text on the Dashboard: what happened, what is coming, what needs attention. Rules are in
`CONTEXT.md`, *Weekly review*; decisions W1–W8 are on #268.

```text
scheduler tick ─▶ runWeeklyReview            src/worker/scheduler/weekly-review.ts
  reviewDue        its day and time, up to 12 h late, never in quiet hours
  loadWeek         the week's data, from the functions behind the Timetable, Deadlines and Attendance pages
  reviewSections   the lists; nothing to say → a `skipped` email_log row
  weeklySentences  the AI's 3–5 sentences → checkSentences → used, tried once more, or left out
  storeReview      the first version made for a day stays, so a retry and the Dashboard say the same
  claimAndSend     one email: unique index on email_log (kind, student, day)
```

- **What the AI gets** (`reviewFacts`): Course codes, titles, dates, counts. Of WhatsApp only how many changes there were, because a change's summary can quote a message.
- **What is checked** (`checkSentences`): every date, weekday, time, number and capitalised name in the sentences is in the data, and a date belongs to the title or Course named in the same sentence. It can't see a wrong claim with none of those in it ("a quiet week"), so the lists are always there, under "Written by AI from the lists below".
- **A busy AI** is asked again every minute for 10 minutes; then the review goes out without the sentences.
- **Evaluation:** `npm run weekly-eval` (made-up weeks in `tests/assistant-eval/weeks.ts`). Results are on #271.
- **Stored:** `weekly_review`, encrypted, erased when its Semester is archived. Not in the export: it is made from tables that are.
