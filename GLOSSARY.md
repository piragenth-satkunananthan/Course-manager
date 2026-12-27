# Course-manager

A personal workspace where a university student keeps their courses, timetable, assignments, exams and notes in one place instead of scattered across chats, PDFs and apps.

## Language

**Student**:
The person using Course-manager to organise their own studies.
_Avoid_: User, learner, account

**Course**:
A university subject the Student is enrolled in, such as "CS2010 Data Structures". Belongs to one Semester.
_Avoid_: Module, unit, subject, class

**Practical Course**:
A Course for the practical part of another (theory) Course, with its own course code. The Student picks the theory Course once ("Practical of"). A theory Course has at most one Practical Course. Its notices arrive in the theory Course's Course Group and say "practical" (or name a lab room, such as "mac lab") without its code.
_Avoid_: Lab course, practical subject

**Nickname**:
Another name people use for a Course in messages, such as "DS" or "data structures".
_Avoid_: Alias, short name, tag

**Unknown Course**:
A course named in a group message that matches none of the Student's Courses or Nicknames. It's logged for the Student to add, map to a Nickname, or ignore.
_Avoid_: New course, missing course, dismissed course

**Break Week**:
A whole Monday-to-Sunday week of a Semester with no Class Sessions, such as a mid-semester study break, stored by its Monday. A 2-week break is two Break Weeks; a shorter break is entered as Holidays.
_Avoid_: Holiday, vacation, off week

**Holiday**:
A single day inside a Semester with no Class Sessions, such as a Poya day or a public holiday.
_Avoid_: Day off, closure, leave

**Archived**:
A Semester or Course that has ended. It stays readable but leaves the dashboard.
_Avoid_: Closed, deleted, past

**Semester**:
A teaching period that groups Courses, such as "Year 2, Semester 1", running from a start date to an end date. The end date can move when the Semester is extended. One Semester is current; past ones are archived.
_Avoid_: Term, period

## Timetable

**Class Session**:
A repeating slot of a Course: a Lecture, Tutorial or Lab on a fixed weekday, time and location.
_Avoid_: Class, slot, period

**Occurrence**:
One dated instance of a Class Session, after any Session Change is applied.
_Avoid_: Instance, lesson, meeting

**Teaching Week**:
A Monday-to-Sunday week of a Semester that isn't a Break Week, numbered from 1. Week 1 is the first such week; a week counts if any of its days is in the Semester. Break Weeks have no number, so the count carries on after a break; Holidays don't change it. Moving the Semester's start date renumbers the weeks.
_Avoid_: Semester week, calendar week

**Session Group**:
A subset of a Course's students who attend their own Class Sessions, such as "Group A" for labs. A Student belongs to at most one per Course.
_Avoid_: Group (clashes with WhatsApp groups), lab group, batch, section

**Attendance**:
Whether the Student was Present, Absent or Excused at one occurrence of a Class Session. A Course's attendance rate decides whether the Student may sit its exams.
_Avoid_: Presence, check-in, roll call

**Session Change**:
A one-off change to the timetable: one occurrence of a Class Session cancelled or rescheduled, or an extra one-off session added.
_Avoid_: Exception, override, update

**Online class**:
An Occurrence held on Zoom: one with a Zoom link, given for that day only or for every week of its Class Session. If its Course has "Record online classes" on, the Recorder records it.
_Avoid_: Virtual class, meeting, webinar, e-class

**Recording**:
The video of one Online class, kept in the Student's own Google Drive in its Course's folder and linked from the class. Course-manager never deletes it.
_Avoid_: Capture, replay, upload

**Recorder**:
The separate computer that joins an Online class as "<a name chosen in Settings> (recorder)", records it and puts the Recording in the Student's Drive. It runs only around class times.
_Avoid_: Bot, agent, Zoom bot

## Work

**CA** (Continuous Assessment):
Graded work during the semester: everything except the final exam. In the app a CA is an Exam when it is held in class (CA test, quiz, mid-term, viva, presentation) and an Assignment when it is handed in by a deadline (project, group project, report). The final exam is an Exam that isn't a CA. This is the university's word.
_Avoid_: Assessment, evaluation, graded work

**Assignment**:
Work the Student hands in by a due date, such as a report, lab sheet or project. Its status is To do, In progress or Submitted.
_Avoid_: Task, homework, coursework

**Exam**:
A sitting held at a set date, time and location, such as a CA test, quiz, mid-term, viva or presentation, with a list of topics to revise. Its date may be TBA until announced.
_Avoid_: Test, paper, Assessment

**Overdue**:
An Assignment whose due date has passed but which is not yet Submitted.
_Avoid_: Late, past due

**Missed Deadline**:
A real Assignment not submitted by its true due time, whether or not it was in Course-manager. Counting these is how success is measured.
_Avoid_: Late submission, failed deadline

**Deadline**:
The due date of an unsubmitted Assignment or the date of an Exam. It is never entered on its own.
_Avoid_: Due item, reminder

**Daily Digest**:
The email a Student receives each day listing upcoming Deadlines and Deadlines that were added or moved.
_Avoid_: Reminder, notification, newsletter, summary

**Final Reminder**:
The email a Student receives before a Deadline (4 hours by default).
_Avoid_: Alert, notification, last call, ping

**Phone reminder**:
A Final Reminder, second reminder or alert shown on the phone by the Android app, in addition to the email.
_Avoid_: Push, notification

**Calendar Feed**:
A private calendar link that shows the Student's Class Sessions and Deadlines in their own calendar app.
_Avoid_: ICS, calendar sync, calendar export

## Notes

**Note**:
Written study material for a Course, optionally with Attachments.
_Avoid_: Document, page

**Attachment**:
A file, usually a PDF, on a Note: added by the Student, or saved from a Course Group.
_Avoid_: Upload, file, resource

**"From WhatsApp" Note**:
The Note each Course gets for files saved from its Course Group, made with the first file and listed first. Otherwise an ordinary Note: the Student can write in it, rename it or delete it, and the next file makes a new one.
_Avoid_: Files folder, inbox

## WhatsApp

**Course Group**:
The WhatsApp group for one Course, linked to that Course. It also covers that Course's Practical Course, if it has one.
_Avoid_: Course chat, channel

**Class Group**:
The WhatsApp group shared by the whole class, linked to the current Semester. The class keeps one for the whole degree, so its link moves when another Semester is set current. Its messages may concern any Course.
_Avoid_: Common group, batch group, main group

**Class File**:
A file posted in the Class Group, which the AI reads for Exams, Deadlines and timetables. It belongs to no Course, so it is not an Attachment.
_Avoid_: Document, class document, group file

**WhatsApp Link**:
The connection between a Student's WhatsApp number and Course-manager that lets it read their Course Groups and Class Group.
_Avoid_: Bridge, bot, integration, sync

**Auto Change**:
A change the AI made to the Student's data because of a group message or a Class File. It can be undone.
_Avoid_: Suggestion, suggested change, update

**Possibly Missed**:
A group message or Class File that looks like it announces a Deadline or class change the app didn't apply. The Student adds the Assignment or Exam from it, or dismisses it.
_Avoid_: Flagged message, suspicious message

**Activity Log**:
The Student's record of what the AI did and what needs their attention: Auto Changes (each with the message or Class File that caused it), Unknown Courses, Possibly Missed messages and alerts.
_Avoid_: History, audit trail, feed

**Assistant**:
The chat inside the app that answers from the Student's data and makes the changes they ask for. Its changes are the Student's own, not Auto Changes.
_Avoid_: Chat bot, bot, copilot

**Class Representative**:
The student who posts official class announcements, mainly in the Class Group.
_Avoid_: Class rep, CR, monitor
