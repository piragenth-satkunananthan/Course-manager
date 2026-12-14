# The AI applies changes without review

The point of Course-manager is that Deadlines and class changes appear without the Student doing anything. So the AI applies what it reads in linked WhatsApp groups directly, as Auto Changes, with no approval step. The product owner accepted the risk that a misleading or malicious message is applied ("trust AI", 2026-11-21). Do not add a review queue in front of Auto Changes without asking.

## Considered Options

- **A suggestions inbox the Student approves**: rejected. It turns a reminder app back into a chore, and an unapproved suggestion is exactly the forgotten Deadline the app exists to prevent.
- **Review only risky changes** (cancellations, Deadlines moved later): rejected for v1; those are highlighted and emailed instead (below).

## Consequences

The safety model replaces review (design §3, §9):

- **Every write is versioned.** Each change to an AI-writable item writes an `entity_version` row and an `auto_change` row linked to the messages that caused it, shown in the Activity Log.
- **Undo.** Any Auto Change can be undone while nothing has changed the item since (the Undo rule); timetable changes and Semester extensions too (U16). An edited or deleted message withdraws what it caused, if the edit comes from its sender, or the delete from its sender, a group admin or the Student (#156).
- **Field ownership and precedence.** The AI can't touch status or submission, Courses or Nicknames. For each field, the most recently **sent** message wins (`field_set_at`), so a late, older message never overwrites a correction.
- **Validation before anything applies.** Every id must be real; dates must fall in the Semester; at most 10 operations per batch, the rest flagged Possibly Missed with an alert.
- **Risky changes are visible.** Cancellations and Deadlines moved later are highlighted for 7 days (U3) and listed in the digest's "Check these".
- **A pause switch** in Settings stops Auto Changes at once; messages queue and are processed on Resume.
- A convincing false announcement still gets applied. That is the accepted cost.

## Class Files (M4; approved 2026-12-13)

The same rule covers files posted in the Class Group (product owner, 2026-12-13): what the AI reads in a file is applied without review, **including a new weekly timetable**, which the AI could not change before. Asking before replacing the weekly timetable was offered and not chosen.

- A file batch may apply 40 operations, not 10, because one exam timetable holds many rows.
- A new weekly timetable ends the old classes and adds new ones from a date. It never edits or deletes a class in place, so Attendance survives and Undo restores the old timetable.
- It is marked risky (highlighted, and in the digest's "Check these"), and one press undoes the whole file.
- Each class is checked against the file's own words before anything changes (#137): the Course, the day and the start time, not the end time or the place.
- Accepted cost: a misread but believable time is applied until the Student notices.
