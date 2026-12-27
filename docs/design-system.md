# Course-manager Design System

*   **Status:** Proposed (2026-11-21)
*   **Applies to:** the web app in `docs/designs/course-manager.md`: Next.js, Tailwind CSS 4 and shadcn/ui
*   **Vocabulary:** capitalised terms (Course, Class Session, Occurrence, Assignment, Exam, Deadline, Auto Change, Possibly Missed and so on) mean what `GLOSSARY.md` says. The interface uses the same words.

This document defines how Course-manager looks and behaves: its tokens, components, navigation, interaction patterns and main screens. It is a specification. No application code is written until the spec and tickets are approved (`CLAUDE.md`).

---

## 1. Principles

1. **Deadlines first.** The app exists to stop Missed Deadlines (G1). On every screen, the nearest Deadline and anything Overdue is the most prominent thing.
2. **Phone first.** Every screen is designed at 375 px wide first, then widened. Nothing needs a mouse, hover or a wide screen to work.
3. **One accent.** Teal is the only accent colour. It marks the primary action and the current location, and nothing else. Course colours identify Courses; they never mark actions.
4. **Never colour alone.** Status always has a text label or an icon as well as a colour (Overdue, cancelled, Submitted, an AI change).
5. **Show what the AI did.** Every Auto Change shows where it came from and how to undo it. Changes that move a Deadline later or cancel something stand out.
6. **Quiet and fast.** A minimal Swiss style: plenty of white space, a clear type hierarchy, flat surfaces, short transitions.

---

## 2. Foundations

### 2.1 Colour

Style: **Minimalism / Swiss**, from the UI UX Pro Max recommendation; see §10 for what was changed from it. All contrast ratios below were calculated with the WCAG 2.x formula.

**Semantic tokens (light mode, used in M1).** Components use these tokens only, never raw hex values or Tailwind palette classes such as `bg-teal-700` (shadcn theming rule).

| Token | Value | Used for | Contrast |
|---|---|---|---|
| `--background` | `#F8FAFC` | Page background | n/a |
| `--foreground` | `#0F172A` | Body text, headings | 17.1:1 on background |
| `--card` | `#FFFFFF` | Cards, sheets, dialogs | n/a |
| `--card-foreground` | `#0F172A` | Text on cards | 17.9:1 |
| `--muted` | `#F1F5F9` | Subtle fills (table headers, skeletons, disabled fields) | n/a |
| `--muted-foreground` | `#475569` | Secondary text, metadata, helper text | 7.6:1 on card, 6.9:1 on muted |
| `--primary` | `#0F766E` | **The accent:** primary buttons, links, the current nav item, focus ring, selected states | 5.5:1 with white text |
| `--primary-hover` | `#115E59` | Primary button hover and pressed state | 7.6:1 with white text |
| `--primary-foreground` | `#FFFFFF` | Text and icons on primary | n/a |
| `--primary-subtle` | `#F0FDFA` | The current nav item's background, selected rows | primary text on it: 5.3:1 |
| `--border` | `#E2E8F0` | Decorative dividers and card outlines (never the only cue) | n/a |
| `--input` | `#8291A6` | Borders of form fields, checkboxes and segmented controls | 3.2:1 on card (meets WCAG 1.4.11) |
| `--ring` | `#0F766E` | Focus ring: 2 px, with a 2 px offset | 5.5:1 on card |
| `--destructive` | `#B91C1C` | Overdue, errors, destructive buttons | 6.5:1 on card; white on it 6.5:1 |
| `--destructive-subtle` | `#FEF2F2` | Background of an error banner | destructive text on it: 5.9:1 |
| `--warning` | `#B45309` | Due within 24 hours, a Deadline moved later, "Check these" | 5.0:1 on card |
| `--warning-subtle` | `#FFFBEB` | Background of a warning banner | warning text on it: 4.8:1 |
| `--success` | `#15803D` | Submitted, saved, connected | 5.0:1 on card |
| `--success-subtle` | `#F0FDF4` | Background of a success banner | n/a |

The status colours (destructive, warning and success) are **not accents**. They appear only with their icon and label (§3).

**Course colours.** The Student picks one per Course. They are used only as a 4 px left bar, a dot, or a chip border. Text in a Course chip is always `--foreground`, with the Course code next to the colour. Every colour reaches at least 4.5:1 on white, so it stays visible as a thin mark. Teal is left out on purpose, so a Course never looks like the accent.

| Name | Hex | On white |
|---|---|---|
| Blue | `#1D4ED8` | 6.7:1 |
| Violet | `#6D28D9` | 7.1:1 |
| Pink | `#BE185D` | 6.0:1 |
| Orange | `#C2410C` | 5.2:1 |
| Cyan | `#0E7490` | 5.4:1 |
| Olive | `#4D7C0F` | 5.0:1 |
| Slate | `#475569` | 7.6:1 |

**Dark mode (M2, #43, U36; switch #106, U51).** The app follows the device's light or dark setting by default; Settings → Appearance (System, Light, Dark) can force one on a device, kept in a `theme` cookie that the root layout turns into `data-theme` on `<html>` (no inline script). `:root[data-theme]` pins `color-scheme`, and the `dark` variant matches explicit Dark, or System-dark without explicit Light. Each colour token is written once in `globals.css` as `light-dark(<light>, <dark>)`, and `:root` has `color-scheme: light dark`, so the browser's own date pickers and scroll bars follow too. `tests/unit/contrast.test.ts` checks every pair in both schemes, so a new colour token must be a `light-dark()` pair. Emails stay light.

| Token | Dark value | Contrast |
|---|---|---|
| `--background` / `--card` | `#0B1120` / `#111827` | n/a |
| `--foreground`, `--card-foreground` | `#E2E8F0` | 15.3:1 on background, 14.4:1 on card |
| `--muted` | `#1E293B` | muted text on it: 5.7:1 |
| `--muted-foreground` | `#94A3B8` | 6.9:1 on card |
| `--primary` / `--ring` | `#2DD4BF` | 9.5:1 on card |
| `--primary-hover` | `#5EEAD4` | its text: 9.8:1 |
| `--primary-foreground` | `#042F2E` | 7.8:1 on primary |
| `--primary-subtle` | `#042F2E` | primary text on it: 7.8:1 |
| `--border` | `#334155` | decoration only (never the only cue) |
| `--input` | `#64748B` | 3.7:1 on card |
| `--destructive` | `#F87171` | 6.4:1 on card |
| `--destructive-foreground` | `#450A0A` | 5.8:1 on destructive (white would be only 2.8:1) |
| `--destructive-subtle` | `#450A0A` | destructive text on it: 5.8:1 |
| `--warning` / `--warning-subtle` | `#FBBF24` / `#451A03` | 10.6:1 on card; 9.0:1 on its subtle background |
| `--success` / `--success-subtle` | `#4ADE80` / `#052E16` | 10.2:1 on card; 8.6:1 on its subtle background |
| Course colours: blue, violet, pink, orange, cyan, olive, slate | `#60A5FA`, `#A78BFA`, `#F472B6`, `#FB923C`, `#22D3EE`, `#A3E635`, `#94A3B8` | 6.5 to 11.8:1 on card (the light Course colours fail on dark, so they change) |

Dark cyan `#22D3EE` and dark teal `#2DD4BF` are almost the same colour (1.0:1), like the approved light pair (cyan `#0E7490`, teal `#0F766E`), and this is accepted in both schemes: a Course colour is only ever a thin bar, dot or chip border next to the Course code, while teal marks actions. Overlays behind dialogs and sheets are black at 10% in light mode and 60% in dark mode. The browser bar (`themeColor`) is `#F8FAFC` in light mode and `#0B1120` in dark mode.

### 2.2 Typography

**Typeface:** **Plus Jakarta Sans** (variable), loaded through `next/font/google` with `display: swap`, using weights 400, 500, 600 and 700. Monospace text (Course codes in tables, if ever needed) uses the system mono stack. One family keeps the type consistent.

| Token | Size / line height | Weight | Used for |
|---|---|---|---|
| `text-display` | 30 / 36 px (24 / 32 on screens under 768 px) | 700 | Page title on desktop ("Dashboard") |
| `text-title` | 20 / 28 px | 600 | Section headings ("Due soon", "Today") |
| `text-heading` | 18 / 26 px | 600 | Card titles, sheet titles |
| `text-body` | **16 / 24 px** | 400 | Default text, form inputs (16 px stops iOS from zooming in) |
| `text-body-strong` | 16 / 24 px | 600 | Deadline titles, list primary lines |
| `text-small` | 14 / 20 px | 400 or 500 | Metadata (time, location, Course code), helper text, buttons |
| `text-caption` | 12 / 16 px | 500 | Badges and the month-grid date numbers **only**; never paragraphs |

**Rules:**
- Body text is never smaller than 16 px.
- Line length is 45–75 characters (`max-w-prose` on reading text).
- Numbers in times and dates use tabular figures (`font-variant-numeric: tabular-nums`), so lists line up.
- Times are shown in 24-hour form with a colon ("16:30"), which avoids the "4.30" ambiguity. Dates read "Fri 20 Nov".
- "Time not announced" is written out, never just "23:59".

### 2.3 Spacing, sizing and radius

**The spacing scale has a 4 px base.** Only these values are used (in Tailwind units):

| Token | px | Typical use |
|---|---|---|
| `space-1` | 4 | Icon-to-text gap inside badges |
| `space-2` | 8 | **The minimum gap between two tappable things**; gaps inside rows |
| `space-3` | 12 | Padding inside list rows and chips |
| `space-4` | 16 | **The page gutter on phones**; card padding |
| `space-6` | 24 | The gap between sections; card padding on desktop |
| `space-8` | 32 | The page gutter on desktop; the gap between major regions |
| `space-12` | 48 | The top of empty states |
| `space-16` | 64 | Rarely: the spacing above the login card |

**Sizes:**
- **Touch targets:** at least **44 × 44 px** for anything tappable, including icon buttons, list rows and month-grid days. The visible icon can be smaller (20 px), as long as the hit area is 44 px. This is stricter than WCAG 2.2's 24 px minimum, because the app is used on phones. In the Android app it is 48 dp.
- **Controls:** buttons and inputs are 44 px tall on phones and 40 px on desktop (`md:` and up).
- **Corner radius:**
  - `--radius-sm` 6 px: badges, inputs;
  - `--radius-md` 10 px: buttons, list rows, cards;
  - `--radius-lg` 14 px: sheets and dialogs;
  - `full`: chips and dots.
- **Elevation:** flat by default. Cards use a 1 px `--border` and no shadow. Only floating layers (sheets, dialogs, dropdowns and toasts) get `shadow-md`.

### 2.4 Layout and breakpoints

These are Tailwind's default breakpoints, and the design is mobile first: base styles are for phones.

| Range | Layout |
|---|---|
| **under 768 px** (phone) | One column, 16 px gutters. Top app bar (56 px) and bottom navigation (64 px plus the safe-area inset). Content gets bottom padding equal to the nav height, so the nav never covers it. |
| **768–1023 px** (tablet) | A collapsed sidebar of icons with labels, 72 px wide, and no bottom nav. One or two columns. |
| **1024 px and up** (desktop) | A full sidebar, 240 px wide. Content is capped at 1200 px and centred, with 32 px gutters. The dashboard has two columns (8 / 4 of 12). |

**Layout rules:**
- Nothing scrolls sideways at 320 px wide.
- The week grid is the only wide component. It is shown only from 1024 px up; below that, the day list is shown instead.
- Zoom is never disabled.
- Layouts reserve space for loading content (skeletons the same size as the content), so nothing jumps when data arrives.

### 2.5 Iconography

- **Library:** Lucide, which shadcn uses by default. Icons are 20 px with a 1.75 stroke; 16 px inside badges. Never emoji.
- **Decorative icons**, next to a text label, get `aria-hidden="true"`.
- **Icon-only buttons** (Undo in a compact row, the "more" menu, the previous and next arrows) have an `aria-label`, plus a tooltip on desktop.
- **Fixed meanings:**

  | Meaning | Icon |
  |---|---|
  | Overdue | `AlertCircle` |
  | Due soon | `Clock` |
  | Submitted | `CheckCircle2` |
  | Cancelled | `Ban` |
  | Rescheduled | `ArrowRightLeft` |
  | Extra session | `PlusCircle` |
  | Auto Change | `Sparkles` |
  | Possibly Missed | `HelpCircle` |
  | WhatsApp disconnected | `WifiOff` |
  | Exam | `GraduationCap` |
  | Assignment | `FileText` |
  | Lecture / Tutorial / Lab | `Presentation` / `Users` / `FlaskConical` |
  | Undo | `Undo2` |

### 2.6 Motion

Motion is subtle: it tells you something happened, and is never decorative.

- **Durations and easing:**
  - **Small feedback** (hover, press, toggle): 150 ms.
  - **Panels** (sheets, dialogs, toasts): 200 ms entering and 150 ms leaving, so leaving is faster.
  - **Easing:** `ease-out` when entering, `ease-in` when leaving.
- **What may animate:** only `opacity` and `transform`; never width, height or top.
- **Reduced motion:** under `prefers-reduced-motion: reduce`, transitions are instant, and sheets appear without sliding.
- **No animation library.** UI UX Pro Max suggested a GSAP scroll reveal, but it was left out: this is an app, not a marketing page, and CSS transitions are enough.

---

## 3. Accessibility rules (the target is WCAG 2.2 AA)

| Rule | How it applies here |
|---|---|
| Contrast | Text is at least 4.5:1, and large text, controls and focus rings at least 3:1. The palette in §2.1 meets this. |
| Never colour alone | Every status has an icon and a word ("Overdue", "Cancelled", "Moved later"). Course colour always comes with the Course code. |
| Keyboard | Everything can be reached with Tab, in visual order. Sheets and dialogs trap focus, close with Esc, and return focus to the button that opened them. The month grid is a grid: arrow keys move between days, and Enter opens a day. |
| Visible focus | A 2 px `--ring` with a 2 px offset on every focusable element. It is never removed, and sticky bars never cover it. |
| Touch | Targets are at least 44 × 44 px (48 dp in the Android app), with at least 8 px between them. |
| Labels | Every input has a visible `<label>`; a placeholder is never the only label. Required fields say "(required)". |
| Errors | Errors appear inline under the field, with an icon and text, checked when you leave the field. After a failed submit, an error summary at the top (`role="alert"`, focused) links to each field. |
| Live updates | Toasts use `role="status"`, and Undo results are announced. While pairing, the code area is `aria-live="polite"`. |
| Structure | One `<h1>` per page, and headings in order. Landmarks: `nav`, `main` and `header`. Lists are real `<ul>` or `<ol>` elements. |
| Dates | Each month-grid cell has an `aria-label` such as "Thursday 19 November, 3 classes, 1 Deadline: Lab 4 report, due 16:30". |
| Reflow | The app works at 320 px wide and at 200% zoom with no sideways scrolling. |
| Authentication | Sign-in allows password managers and paste. No puzzles or CAPTCHAs (WCAG 3.3.8). |

---

## 4. Navigation

**Destinations.** Five are top level, which is the maximum for a bottom bar:

| Destination | Route | Icon | Contents |
|---|---|---|---|
| **Dashboard** | `/` | `LayoutDashboard` | Overdue, today, due soon, recent AI changes |
| **Timetable** | `/timetable` and `/calendar` | `CalendarDays` | Day, Week and Month views, switched with a segmented control |
| **Courses** | `/courses` | `BookOpen` | Courses, their Class Sessions and their Nicknames |
| **Deadlines** | `/assignments` and `/exams` | `ListChecks` | Assignments and Exams, switched with a segmented control (M1b; in M1a they live on the dashboard and the Course page) |
| **More** | n/a (a sheet) | `Menu` | Search (M2, #56, `Search`), Notes (M2, #55, `NotebookText`), Attendance (M2, #52, `UserCheck`), Activity, Settings. The agreed order once all exist: Search, Notes, Attendance, then the rest |

**Navigation layout:**
- **Phone, the bottom bar:**
  - icon and label for each item, never icon alone;
  - the current item uses `--primary` text and a `--primary-subtle` pill;
  - the **More** sheet lists Search (M2, #56), Notes (M2, #55), Attendance (M2, #52), Activity (with a count badge for unresolved items), and Settings.
- **Tablet and desktop, the sidebar:**
  - the same order, with Activity, Notes & resources and Settings listed directly instead of under More;
  - the Course list collapses under Courses.
- **Top app bar (phone):** the page title, plus at most one action (usually the "Add" button), plus the More menu. On detail pages it shows a back arrow that returns to the screen you came from (browser history).

**Rules:**
- Every screen and every sheet or panel state has a URL (deep links), for example `/courses/[id]`, `/calendar?month=2026-11`, `/calendar?day=2026-11-19` and `/settings#whatsapp`.
- The browser's Back always works, and closing a sheet with Back returns to the page under it.
- Banners (§6.10) sit under the top bar on every page, so a disconnected WhatsApp is never missed.

---

## 5. Interaction patterns

| Pattern | Rule |
|---|---|
| **Button hierarchy** | At most **one primary** (filled teal) button per view. Others are secondary (outlined), ghost (text only, for less important actions) or destructive (filled red, only inside a confirmation). |
| **Adding things** | One "Add" button at the top right of the page, or in the top app bar on phones. It opens a **sheet** on phones (sliding up from the bottom) and a **dialog** on desktop, with the same form component inside. |
| **Editing** | Tapping a row opens its detail sheet, which has an Edit button. There is no editing inside the row, except two one-tap controls: the **Mark Submitted** checkbox on Assignments, and the **attendance buttons** (Present, Absent, Excused) on a started class (M2, #50). |
| **Saving** | The Save button shows a spinner and is disabled while saving. On success: the sheet closes and a toast says "Saved". On failure: the sheet stays open with the error summary. |
| **Conflicts** | The AI changed the item while you were editing it. The form reloads with the latest values and a toast says "This item just changed. It has been reloaded with the latest values." You re-apply your edit if you still need it (U7). **Exception: Notes** (M2, #55): a reload would throw away text you just typed, so a 409 stops autosave and a banner (`role="alert"`) says "This Note was changed on another device." with **Keep mine** (saves your text over the other version) and **Load the other version** (asks first: "Replace your text with the other version? Your unsaved text will be lost."). |
| **Destructive actions** | Deleting a Course, deleting the account or unlinking WhatsApp opens a confirmation dialog that names the item. Deleting a Course also requires typing its code. Archiving is offered first. |
| **Undo** | Every Auto Change row has an **Undo** button (secondary, with an icon and a label). When Undo isn't allowed, the button is disabled and the reason is shown underneath in muted text ("You edited this after the change"). An Undo is confirmed with a toast. Toasts never offer an "undo the undo". |
| **Toasts** | Bottom centre on phones (above the nav), bottom right on desktop. They disappear after 5 seconds, or stay until closed if they contain an action. Errors that need action are banners, not toasts. |
| **Loading** | Skeletons the same size as the content, shown for any wait over 300 ms. Never a blank page. |
| **Empty states** | An icon, one sentence saying what will appear here, and the one action that fills it ("No Courses yet. Add your first Course."). |
| **Errors** | Inline beside the field, or as a banner for page-level failures. Always say what happened and what to do ("Couldn't save. Check your connection and try again."). |
| **Lists** | Grouped by day under sticky date headers ("Today", "Tomorrow", "Fri 20 Nov"). Rows are at least 56 px tall. The whole row is the tap target. |
| **Segmented controls** | Day / Week / Month, Assignments / Exams, To do / Submitted. These are real radio groups (`role="radiogroup"`) with a 44 px height. The choice is kept in the URL. |
| **Pull to refresh** | None. Data refreshes when you open a page, and after every write. |

---

## 6. Components

The UI primitives come from shadcn/ui (file 56 in the design document): Button, Card, Dialog, AlertDialog, Sheet, Form, Input, Textarea, Select, Checkbox, RadioGroup, Badge, Tabs, Tooltip, DropdownMenu, Skeleton, Sonner and Alert. The app components below are made from them; their names match file 57 of the design document.

### 6.1 `deadline-item`

```text
┌──────────────────────────────────────────┐
│▌ CS2010 · Assignment            ☐ Submit │   ▌ = 4px course-colour bar
│▌ Lab 4 report                            │   title: text-body-strong
│▌ ⏱ Due Thu 19 Nov, 16:30 · in 2 days     │   meta: text-small, muted
│▌ ✨ Changed by WhatsApp · Moved later    │   (only for Auto Changes: warning badge)
└──────────────────────────────────────────┘
```

**States:**

| State | How it shows |
|---|---|
| Normal | As drawn above |
| **Due within 24 hours** | A `Clock` icon and the "Due today" or "Due tomorrow" label in `--warning` |
| **Overdue** | An `AlertCircle` icon and an "Overdue" badge in `--destructive` |
| **Submitted** | Checked, the title in muted text, and a "Submitted" badge with a check icon |
| **Time not announced** | "Due Fri 20 Nov · time not announced" |

**Behaviour:** the whole row (minimum 56 px) opens the detail sheet. The "Submit" checkbox is its own 44 px target, with the label "Mark Lab 4 report submitted".

### 6.2 `session-item` (one Occurrence)

```text
┌──────────────────────────────────────────┐
│ 10:00 │▌ CS2010 Lecture                  │
│ 12:00 │▌ Hall B2 · Dr. Perera            │
└──────────────────────────────────────────┘
```

**States:**

| State | How it shows |
|---|---|
| Normal | As drawn above |
| **Cancelled** | The title struck through, plus a "Cancelled" badge with `Ban` |
| **Rescheduled** | The new time, plus a "Moved from 10:00" note with `ArrowRightLeft` |
| **Extra** | An "Extra session" badge with `PlusCircle` |
| **Happening now** | A `--primary` "Now" badge |

A class tied to a Session Group (M2, #48) names it in the second line: "L3 · Group B". On the Course page, another group's class stays listed so it can be edited, in muted text with an "Other Session Group" badge (`Users` icon and the words).

**Attendance (M2, #50).** Once a class has started (`canMark`: not cancelled, its start, the new one if moved, has passed), three toggle buttons sit in a row **under** the item's main button: Present (`CircleCheck`), Absent (`CircleX`), Excused (`CircleMinus`), with `aria-pressed` and a group label ("Attendance for CS2010 Lecture, Thu 19 Nov"), each 44 × 44 px at every width. The `<li>` is a column: the row button, then the buttons. The pressed one is filled; the tap shows at once and goes back with an error toast if it fails; tapping the pressed one clears it, with no toast. A marked class shows its badge (§6.4). The occurrence sheet has the same buttons (the week grid's blocks are too small). A cancelled class, or one not started, shows no buttons and no badge.

### 6.3 `course-chip`

A dot in the Course colour, then the Course code in `text-small` weight 600 on a `--card` background, with an `--input` border and full rounding. It is used wherever a Course is named in a compact place.

### 6.4 `status-badge`

Always an icon plus a word, from a fixed set:

| Badge | Colour |
|---|---|
| Overdue | `--destructive` |
| Due today, Due tomorrow, Moved later, Check this | `--warning` |
| Submitted, Connected | `--success` |
| Cancelled, Archived, TBA | `--muted-foreground` on `--muted` |
| Now | `--primary` |

Attendance (M2, #50): **Present** (`CircleCheck`, `--success` on `--success-subtle`), **Absent** (`CircleX`, `--warning` on `--warning-subtle`), **Excused** (`CircleMinus`, `--muted-foreground` on `--muted`).

### 6.5 `auto-change-item` (Activity Log, dashboard)

```text
┌──────────────────────────────────────────┐
│ ✨ Lab 4 report: due Fri 20 → Thu 19 Nov │   summary
│ From CS2010 group · Kasun · 20:25        │   source line (muted)
│ "sorry, Lab 4 is due Thursday 4.30"      │   quoted message, 2 lines max, "Show more"
│                         [↶ Undo]         │   secondary button
└──────────────────────────────────────────┘
```

A change that moves a Deadline later, or cancels something, shows a `--warning` "Moved later" or "Cancelled" badge, and is highlighted for 7 days (U3). A blocked Undo shows its reason under a disabled button.

### 6.6 `unknown-course-item` and `possibly-missed-item`

- **`unknown-course-item`:** "Message mentions **DSA**, which isn't one of your Courses", the quoted message, then three buttons in one row (wrapping on narrow screens): **Add course**, **Nickname of…** (opens a Course picker), **Ignore**.
- **`possibly-missed-item`:** a `HelpCircle` icon and "This might be a deadline", the quoted message, then **Add Assignment** and **Add Exam**. Each opens the form pre-filled from the message. A **Dismiss** ghost button sits alongside.

### 6.7 `day-list` (timetable on phones; M1a everywhere)

A vertical list of `session-item`s for one day, with "‹ Wed 18 Nov ›" date navigation (44 px arrow buttons with `aria-label`s) and a "Today" button. Deadlines due that day show under a "Due" subheading below the classes.

On a Holiday or in a Break Week (M2, #45), the empty state is the off-day by name, with the `CalendarOff` icon: "Medin Poya (Holiday). No classes.", or "Holiday. No classes." / "Break Week. No classes." with no name. An extra or moved class that still meets that day lists above it, and then it says "No other classes." (#245). The dashboard's Today block uses the same words.

### 6.8 `week-grid` (desktop, 1024 px and up; M1b)

Seven columns (Monday–Sunday) by hours 07:00–20:00, 48 px per hour. It's the timetable's default view from 1024 px; every block is at least 40 px tall (U18), overlapping classes sit side by side, and a class cut at 07:00 or 20:00 shows a small arrow at that edge. Each Occurrence is a block with its Course colour bar and code. Deadlines appear as chips in a strip across the top of each day. The current time is marked with a 2 px `--primary` line. The grid scrolls vertically inside the page; it never scrolls sideways. A Holiday's column (M2, #45) has "Holiday · Medin Poya" (or just "Holiday") under its day name and a `--muted` background, so the colour is never the only signal.

### 6.9 `month-grid` and `day-sheet` (M1b)

```text
  ‹  November 2026  ›          [Day|Week|Month]
  Mo  Tu  We  Th  Fr  Sa  Su
 ┌───┬───┬───┬───┬───┬───┬───┐
 │ 16│ 17│ 18│ 19│ 20│ 21│ 22│
 │•••│•• │•••│•• │•  │   │   │   • = one class (course colour; cancelled = hollow grey)
 │   │   │   │▌CS│▌CS│   │   │   ▌CS = deadline chip (course code; red ring if Overdue)
 │   │   │   │+1 │   │   │   │   +1 = more deadlines than fit
 └───┴───┴───┴───┴───┴───┴───┘
```

**Each day cell:**
- is at least 44 × 56 px, and the whole cell is the tap target;
- shows the date number in `text-caption`;
- shows **one dot per class**, up to 4 and then "+n". Cancelled classes are hollow grey dots;
- shows **Deadline chips**: on phones, the Course code only; from 768 px up, the code and a shortened title. An Overdue chip has a `--destructive` ring and an icon;
- marks today with a `--primary` circle around the date. Days outside the month are in muted text;
- on an off-day (M2, #45), shows the fixed word "Holiday" or "Break" under the date in muted 11 px text. The cell's `aria-label` names it in full ("Thu 12 Nov, Medin Poya, Holiday: no classes").

**`day-sheet`** opens when a day is tapped. It is a bottom sheet under 768 px and a side panel from 768 px (like every other dialog), showing that day's `day-list`: its classes first (with the off-day by its full name, as in §6.7), then its Deadlines. The URL becomes `/calendar?month=YYYY-MM&day=YYYY-MM-DD`; `/calendar?day=YYYY-MM-DD` alone opens that day's month with the sheet. On phones the grid runs edge to edge, so seven 44 px cells fit at 320 px.

### 6.10 `banner`

A full-width strip under the top bar, coloured by its kind's `-subtle` token, with an icon, one sentence, and one action.

| Kind | Text | Action |
|---|---|---|
| WhatsApp disconnected | "WhatsApp disconnected since 14:02. New announcements aren't being read." | **Re-link** → `/settings#whatsapp` |
| Worker unhealthy | "Reminders may be delayed. We've been alerted." | none |
| AI unavailable | "Auto Changes are delayed. Messages are queued and will be processed." | none |
| Auto Changes paused | "Auto Changes are paused." | **Resume** |

At most two banners show at once, most severe first.

### 6.11 Forms

All forms share these components:

- **Text fields:** a label above, the input, helper text, and an inline error underneath.
- **Date fields:** a native `type="date"` input, which is reliable and accessible on phones, labelled "Due date".
- **Time fields:** a native `type="time"` input in 24-hour form. Leaving the time empty shows the helper text "Leave empty if no time was announced (treated as 23:59)".
- **Course fields:** a `Select` of the Student's Courses, showing a `course-chip` for each.
- **Colour fields:** a radio group of the 7 course colours. Each swatch is 44 px and carries the colour's name as its accessible label.
- **Actions:** the primary action sits at the bottom right on desktop. On phones it is full width at the bottom of the sheet, above the safe area.

### 6.12 Other shared components

- **`empty-state`:** a 48 px muted icon, a sentence, and one primary or secondary action.
- **`section-header`:** a `text-title` heading, an optional count, and an optional "See all" link.
- **`semester-manager`, `nickname-editor`, `whatsapp-pairing`, `group-linker`:** described in their screens (§7.6 and §7.2).

---

## 7. Main screens

The wireframes are at phone width (375 px), with notes on how each screen changes on desktop. "M1a", "M1b" and "M2" say which release each screen or part ships in.

### 7.1 Dashboard (`/`, M1a)

```text
┌─────────────────────────────────────┐
│ Dashboard                     [+ ▾] │  top bar; "+" menu: Assignment, Exam
├─────────────────────────────────────┤
│ ⚠ WhatsApp disconnected since 14:02 │  banner (only when needed)
│   [Re-link]                         │
├─────────────────────────────────────┤
│ Overdue (1)                         │  section-header, destructive count
│ ┌ deadline-item  ⛔ Overdue ───────┐ │
├─────────────────────────────────────┤
│ Today · Thu 19 Nov                  │
│ ┌ session-item 10:00 CS2010 Lect ─┐ │
│ ┌ session-item 14:00 CS2020 Lab ✕ ┐ │  cancelled shown, struck through
│ ┌ deadline-item Due 16:30 ────────┐ │
├─────────────────────────────────────┤
│ Due soon (next 14 days)    See all ›│
│ Tomorrow                            │  sticky day headers
│ ┌ deadline-item ──────────────────┐ │
│ Mon 23 Nov                          │
│ ┌ deadline-item ──────────────────┐ │
├─────────────────────────────────────┤
│ Exams with date TBA (1)             │  collapsed by default
├─────────────────────────────────────┤
│ Check these (2)                     │  highlighted Auto Changes (moved later,
│ ┌ auto-change-item  Moved later ──┐ │  cancelled) for 7 days
├─────────────────────────────────────┤
│ Recent changes (48 h)   Activity ›  │
│ ┌ auto-change-item ───────────────┐ │
└─────────────────────────────────────┘
│ ▣Dash   ▤Timetable  ▥Courses ☰More │  bottom nav
```

- **Order** (fixed, deadlines first): Overdue → Today → Tomorrow (#247) → Attendance (M2, #53) → Due soon → TBA Exams → Check these → Recent changes.
- **Tomorrow** (#247), right after Today, and it moves and hides with Today: "Tomorrow · Mon 23 Nov" with its classes and off-day as for today, or "No classes tomorrow." One line names what is due, "Due tomorrow: Lab report 3, Essay ›", and opens that day in Timetable; the Deadlines themselves are listed under Due soon only.
- **Attendance** (M2, #53; decision A3), right after them and moving with Today, only when there's something to show: one warning row per red Course (`TriangleAlert` in `--destructive`, "CS2010 attendance: 74% (min 80%). You can't reach 80% even if you attend every class left.", linking to `/attendance?course=<id>`), and "6 classes to mark ›" linking to `/attendance` (hidden at 0). On desktop it stays in the left column under Today.
- **Today on an off-day** (M2, #45): "Medin Poya (Holiday). No classes." with the `CalendarOff` icon instead of "No classes today."; "No other classes." under any extra or moved class (§6.7).
- **Desktop:** two columns. The left column (8 of 12) holds Overdue, Today (with Attendance under it, #53) and Due soon. The right column (4 of 12) holds Check these, Recent changes and TBA Exams.
- **Empty state** (a new account): "Add your Courses and the Deadlines you already know about." with the actions **Add Course** and **Link WhatsApp**.

### 7.2 Course management (`/courses`, `/courses/[id]`, M1a)

```text
Courses list                         Course detail
┌───────────────────────────────┐    ┌───────────────────────────────┐
│ Courses                [+ Add]│    │ ‹ CS2010                  [⋯] │  ⋯: Edit, Archive, Delete
│ Year 2 · Semester 1 ▾         │    │ ▌Data Structures              │
├───────────────────────────────┤    │  Dr. Perera · Group linked ✓  │
│ ▌CS2010 Data Structures     › │    ├───────────────────────────────┤
│  2 classes/wk · 3 due soon    │    │ [Classes|Assignments|Exams]   │  segmented control
│ ▌CS2020 Databases           › │    │ Weekly classes                │
│  3 classes/wk · 1 due soon    │    │ Thu 10:00–12:00 Lecture B2  › │
│ ▌MA2001 Statistics          › │    │ Mon 14:00–16:00 Lab L3      › │
│                               │    │  Every 2 weeks from week 2    │
│  2 classes/wk · nothing due   │    │ [+ Add class]                 │
├───────────────────────────────┤    │ Upcoming changes              │
│ Archived (4)                ▾ │    │ Thu 26 Nov lecture cancelled  │
└───────────────────────────────┘    ├───────────────────────────────┤
                                     │ Nicknames                     │
                                     │ [DS ×] [data structures ×]    │  nickname-editor
                                     │ [+ Add nickname]              │
                                     └───────────────────────────────┘
```

- **Semester picker:** a `Select` in the header. It defaults to the current Semester; Semesters themselves are managed in Settings.
- **Course form:** code (required), name (required), lecturer, colour (radio swatches), **Attendance minimum (%)** (a number, default 80, 1–100, helper "The share of classes you must attend to sit the exams."; M2, #51), Semester.
- **Attendance line** (M2, #51), under an active Course's header: "Attendance: 86% · min 80% · You can miss 4 more" ("No marks yet" before any; "The minimum can't be reached" when N < 0). Amber (N 0–2) adds `TriangleAlert` + "Close"; red adds `OctagonX` + "Below the minimum": never colour alone. An archived Course shows none.
- **Session Groups** (M2, #47), under Weekly classes: a chip per group (tap to rename or delete; deleting one that still has classes says "Group B has 2 classes. Change or delete them first."), an "Add a Session Group" field like Nicknames, and, only when the Course has groups, **Your Session Group** (Not picked, then the groups) with the helper "You'll see only your Session Group's classes, plus classes for everyone." With none: "No Session Groups. Every class is for everyone." The class form adds **Session Group** (Everyone, then the groups) when the Course has groups.
- **Class form** (M2, #46): Kind, Day, Start, End, Location, **Repeats** (Every week | Every 2 weeks) and **Starts in week** (a number, default 1, helper "Week 1 is the first teaching week of the Semester"). A list row adds "Every 2 weeks from week 2" or "From week 3" under the time; a class every week from week 1 adds nothing. The week grid's header reads "Week 5 · 23–29 Nov" (the year only when it isn't this year), or "Break Week · …" in a Break Week.
- **The ⋯ menu:**
  - Archive asks "Archive CS2010?", and the Course and its data stay available.
  - **Delete** opens a destructive confirmation that requires typing the Course code. It explains that the Course's Class Sessions, Session Groups, Assignments, Exams, Nicknames and attendance marks are deleted, and its WhatsApp group is unlinked (Notes and their Attachments join the list with #55). The weekly class delete confirm adds "Its attendance marks are deleted too."
- **Desktop:** the list and the detail sit side by side (list 4 of 12, detail 8 of 12).

### 7.3 Assignment management (M1a: on the Course page and dashboard; M1b: `/assignments`)

```text
Deadlines (M1b)                      Assignment sheet (add / edit)
┌───────────────────────────────┐    ┌───────────────────────────────┐
│ Deadlines              [+ Add]│    │ New Assignment             ✕  │
│ [Assignments | Exams]         │    │ Course (required)             │
│ [To do | Submitted]  Course ▾ │    │ [▌CS2010 Data Structures   ▾] │
├───────────────────────────────┤    │ Title (required)              │
│ Overdue                       │    │ [Lab 4 report               ] │
│ ┌ deadline-item ────────────┐ │    │ Due date (required)           │
│ This week                     │    │ [2026-11-19]                  │
│ ┌ deadline-item ────────────┐ │    │ Due time                      │
│ ┌ deadline-item ────────────┐ │    │ [16:30]                       │
│ Later                         │    │ Leave empty if no time was    │
│ ┌ deadline-item ────────────┐ │    │ announced (treated as 23:59). │
└───────────────────────────────┘    │ Where to submit               │
                                     │ [LMS                        ] │
                                     │ ☐ Group work                  │
                                     │ Description                   │
                                     │ [                           ] │
                                     │ [        Save Assignment    ] │  primary, full width
                                     └───────────────────────────────┘
```

- **The Assignment detail sheet** shows every field, a status selector (To do / In progress / Submitted), and where the Assignment came from ("Added by you" or "From WhatsApp"). Under it, **Changes from WhatsApp** lists what a group message changed on it and wasn't undone, as in the Activity Log: the change, the group, the sender, the message and Undo (#241). The Exam sheet does the same. Its actions are Edit and Delete.
- **The Exam form** has the same layout, with Kind, Date ("Leave empty if TBA"), Start time, Location and Topics.
- **Filters** (status, Course) are kept in the URL.
- **Groups** (U19): Overdue, This week (today until Sunday), Later, Date TBA and Earlier; the headings stay at the top while their items scroll. Unticking Submitted restores the status it had before.

### 7.4 Lecture timetable (`/timetable` and `/calendar`)

```text
Day (M1a, all widths)                Month (M1b)
┌───────────────────────────────┐    ┌───────────────────────────────┐
│ Timetable                     │    │ Timetable                     │
│ [Day | Week | Month]          │    │ [Day | Week | Month]          │  Week hidden < 1024px
│ ‹  Thu 19 Nov  ›     [Today]  │    │ ‹  November 2026  ›           │
├───────────────────────────────┤    │ month-grid (see §6.9)         │
│ 10:00 ▌CS2010 Lecture  Now    │    │                               │
│ 12:00 ▌Hall B2                │    │                               │
│ 14:00 ▌CS2020 Lab   Cancelled │    │                               │
│ 16:00 ▌Lab L3 (struck)        │    ├───────────────────────────────┤
├───────────────────────────────┤    │ Tap a day → day-sheet         │
│ Due                           │    │ Thu 19 Nov                    │
│ ┌ deadline-item 16:30 ──────┐ │    │ 2 classes · 1 Deadline        │
└───────────────────────────────┘    └───────────────────────────────┘
```

- **In M1a,** the Week and Month options are hidden; only the day list exists.
- **In M1b, under 1024 px,** the segmented control shows Day and Month only.
- **Tapping a class** opens its Occurrence sheet. It shows the times, location and any change, plus the actions **Cancel this class**, **Reschedule** and **Edit weekly class**. These are for the Student to correct the timetable; the AI usually makes these changes.

### 7.5 Notes (`/courses/[id]/notes`, M2)

**Built in M2** (#55 Notes; Attachments follow in #57–#59). The sketch below is the original plan; the bullets after it are what was built.

```text
┌───────────────────────────────┐
│ ‹ CS2010 · Notes       [+ Add]│
├───────────────────────────────┤
│ 📌 From WhatsApp (auto)     › │  pinned note: files posted in groups (M3, #119)
│   12 files · updated today    │
│ Week 5 – Trees              › │
│   2 attachments · 18 Nov      │
│ Exam revision               › │
│   1 attachment · 10 Nov       │
├───────────────────────────────┤
│ Note detail                   │
│ # Week 5 – Trees              │  formatted text (headings, lists, code)
│ Attachments                   │
│ [FileText lecture5.pdf 2.1MB] │  opens via short-lived link
│ [+ Attach PDF (max 20 MB)]    │
└───────────────────────────────┘
```

(The 📌 in the sketch stands in for a Lucide `Pin` icon; the app itself never uses emoji.)

- **Editor:** a toolbar of 44 px buttons (Heading, Bold, List, Link, Code), each with an `aria-label`.
- **Uploading:** a progress bar during upload. A file over 20 MB shows the inline error "Files must be 20 MB or smaller".
- The sketch's search box and pinned WhatsApp Note are not built: Search (§7.10) covers Notes, and the pinned Note is M3.
- **Built (#55):**
  - `/notes` (More → Notes): "Recently edited" (the last 5 anywhere), then "This Semester's Courses" with each Note count, then "Notes for older Semesters: open the Course from Courses, or use Search."
  - The Course page has a **Notes** row with the count, linking to `/courses/[id]/notes`.
  - `/courses/[id]/notes`: back link to the Course, **Add Note** (the one primary button; a sheet on phones, a dialog on desktop, with a Title), rows of title and date at least 56 px tall, newest edit first. Empty: "No Notes yet. Add your first Note."
  - The Note: back link "‹ CS2010 · Notes", the title as an input inside the page's `<h1>`, the ⋯ menu with Delete Note (confirmed, no Undo), the save status in `aria-live="polite"` ("Saving…", "Saved 14:02", "Couldn't save. Retrying…"), a sticky `role="toolbar"` of the five buttons (`aria-pressed` on the toggles; Link opens a dialog that accepts https, http or mailto, and an empty address removes the link), then the text (`aria-label="Note text"`), at most 720 px wide.
  - **Attachments (#57, #58)** sit under the text at every width: rows of a kind icon (`FileText` for PDF and Word, `FileSpreadsheet` Excel, `Presentation` PowerPoint, `Image` photos) with the kind as text too, name, "PDF · 2.1 MB · 2 Dec" (the whole row opens the file in a new tab through a 5-minute link), ⋯ → Delete with a confirmation; **Add Attachment** (secondary) picks one or several files (PDF, Word, Excel, PowerPoint, PNG, JPG; decision 4), added one after another, each with its own `role="progressbar"` (`aria-valuenow`) and its own inline error with Retry or Dismiss; one failure doesn't stop the others. PDFs and photos open in the browser, Office files download. Errors: ("Attachments must be 20 MB or smaller", "Only PDF, Word, Excel, PowerPoint and photo (PNG or JPG) Attachments can be added", "Wait for the Attachments being added to finish, then try again.", "Couldn't add the Attachment. Check your connection and try again." with Retry, "Couldn't delete the Attachment. Try again."). The Note list rows read "2 Attachments · 18 Nov".
  - Autosave 1.5 s after typing stops, one save at a time; retries after 2, 4 and 8 s, then every 30 s. The conflict banner follows §5 "Conflicts" (the Notes exception).

### 7.6 User settings (`/settings`, M1a)

**Your data** (M2, #61, `#data`, before Account): "Attachments use 340.2 MB of 3 GB." (#121), then Export my data (secondary, a plain download link since #62) saves `course-manager-export-YYYY-MM-DD.zip` (`data.json` plus every Attachment under `files/`); the helper says what's in it, that WhatsApp messages aren't, and that the file isn't encrypted. The Delete my account dialog links to it ("Export my data first").

**Calendar Feed** (M2, #60, `#calendar-feed`, after WhatsApp): says what the calendar app will store, then "Create calendar link" (secondary). The new link shows once in a read-only field (select-all on focus) with Copy link (toast "Copied"), the warning "Anyone with this link can see your timetable. You won't see the full link again." and the Google Calendar steps with the "can take up to a day" note. Later: "On · made 2 Dec · last fetched 2 Dec, 14:02" with Reset link and Turn off, each behind a confirm dialog.

**Online classes** (#126, `#online-classes`, after Calendar Feed): what is saved where ("a Course-manager folder with one folder per Course; Course-manager can see only the files it adds"). Google Drive: "Connect Google Drive" (secondary, a link to the connect route), then "Connected to <email> · since 4 Dec 2026" with Disconnect behind a confirm dialog ("Recordings already in your Drive stay there"); when Google refused the connection, a warning box "Google Drive disconnected on …" with "Connect again"; connected with under 1 GB free (#129), a warning box "Google Drive is almost full: less than 1 GB is free, …". When the server has no Google client: "Google Drive isn't set up on this server yet." Below, "Record online classes": one switch per Course of the current Semester, off by default; turning one on opens a confirm dialog ("Only turn this on if the lecturer and the class agreed", primary "They agreed: record"); turning off needs no confirmation. Back from Google, a toast says how it went and `?drive=` is removed from the address.

```text
┌───────────────────────────────┐
│ Settings                      │
├───────────────────────────────┤
│ Semesters                     │  semester-manager
│ ● Year 2 · Sem 1  (current)  ⋯│  ⋯: Edit dates, Break Weeks and Holidays, Archive
│   1 Break Week · 4 Holidays   │  summary, only when it has some
│ ○ Year 1 · Sem 2  (archived)  │
│ [+ Add Semester]              │
├───────────────────────────────┤
│ WhatsApp            ✓Connected│  #whatsapp
│ Linked groups                 │  group-linker
│ CS2010 group   → [CS2010   ▾] │
│ Batch 22 group → [Semester ▾] │
│ Family         → [Not linked▾]│
│ Auto Changes        [On  ◉   ]│  switch; off = paused
│ [Unlink WhatsApp]             │  secondary → confirm
├───────────────────────────────┤
│ Account                       │
│ Email  you@gmail.com          │
│ [Change password]             │
├───────────────────────────────┤
│ Danger zone                   │
│ [Delete my account]           │  destructive outline → confirm dialog
└───────────────────────────────┘
```

**WhatsApp pairing** (`whatsapp-pairing`, phone-number code only, U1):

1. **Phone number:** a field with the helper text "Digits with country code, e.g. 94771234567".
2. **The code:** shown in large, spaced characters, with the instructions "WhatsApp → Settings → Linked devices → Link with phone number". The area is announced politely to screen readers, and a 3-minute countdown is shown.
3. **The result:** "Connected", with the success icon. On failure, a readable error with a "Try again" button (timeout, or the linked-device limit).

**Break Weeks and Holidays** (Semester ⋯ menu, M2, #44): a `responsive-dialog` with the list by date ("Mon 9 Mar – Sun 15 Mar · Break Week · Mid-semester break", "Thu 12 Mar · Holiday · Medin Poya"), each row with a 44 px Delete button (`aria-label` "Delete Medin Poya") and a muted "Outside the Semester" line when the Semester's dates have moved past it; "No Break Weeks or Holidays yet." when empty; and an add form: Kind (Holiday | Break Week), Date ("Any day in that week" for a Break Week), Name (optional, "For example Medin Poya"). **Add holiday** on the Timetable (#249, day, week and month views, next to "Add extra class") opens the same window for the Semester of the day shown, with the form first and that day filled in; adding closes it. There is no button without a Semester.

**Appearance** (`#appearance`, M2, #106): the `segmented` control, 44 px: System, Light, Dark. A change applies at once with no reload and is kept on this device only. It sits after WhatsApp and before Account.

**The other settings:**
- **Group linking:** every WhatsApp group is listed, with a select (Not linked, the Semester, or a Course). The helper text reads "Only linked groups are read. Other chats are ignored."
- **Time zone:** there's no setting. The app shows "Times are in Sri Lanka time (Asia/Colombo)" (U2).
- **Account deletion:** a confirmation dialog that needs your password. It lists what is deleted, and says that backups age out within 7 days.

### 7.7 Supporting screens

- **Sign-in** (`/login`): a centred card, 400 px at most, with the product name, email, password (with a show/hide toggle), **Sign in**, and a "Forgot password?" link. Errors: "Email or password is incorrect", and for rate limiting, "Too many attempts, try again in a minute". There's no sign-up link: v1 has one Student.
- **Reset password** (`/reset-password`): a request form that always replies "If the email exists, a link has been sent", and a set-new-password form with the 12-character rule shown as helper text.
- **Activity** (`/activity`): a feed of `auto-change-item`, `unknown-course-item` and `possibly-missed-item` entries, newest first, with filter chips (All, Changes, Needs attention; a radio group kept in the URL, drawn as full-radius chips). M1b adds Undo batch, shown only here, and the event items: each kind has an icon and one sentence.

---

### 7.8 Setup wizard (`/setup?step=N`, M2, #63)

- Opens after sign-in while `setup_step` is set (new accounts start at 1); `/setup` redirects to `/` once it's null. It sits in the normal layout, so navigation stays and nothing traps the Student.
- Frame (`setup-steps`): h1 "Set up Course-manager" with a ghost **Skip setup**; "Step N of 5" on phones, a numbered list with `aria-current="step"` from 768 px; the step's h2 takes focus on Next and Back; steps 2–5 show "Adding to: <Semester> · Change" (or "Add your Semester first" with a link to step 1).
- Steps reuse existing components: 1 Semester (`semester-manager`), 2 Courses (Course rows + Add Course), 3 Classes (`weekly-classes` per Course), 4 Open Deadlines (`add-menu` with `variant="outline"`, the list added so far, and the "never read" help), 5 WhatsApp (`whatsapp-section` plus the pinned-notice line).
- Back (outline) and Next (the one primary; "Skip for now" while the step is empty; "Finish" on step 5), both at least 44 px. Next saves the step (forward only); Finish and Skip setup clear it. Finish's toast reminds a re-run to archive the old Semester.
- Settings → Semesters: "Set up a new Semester" saves step 1 and opens the wizard.
- Dashboard (§7.1): while setup isn't finished, a "Setup isn't finished. Continue setup" status line under the header. It never redirects.

### 7.9 Attendance (`/attendance`, M2, #52)

Reached from More, and from each Course page's attendance line (`/attendance?course=<id>`). The filters are in the URL, so Back works: a Course `Select` ("All Courses") and a segmented control, **To mark** (the default, started classes with no mark) or **All** (every started class, so any mark can be changed).
- **One summary row per active Course** of the current Semester: its colour bar, its code (a link to the Course), and the attendance line ("86% · min 80% · You can miss 4 more", amber "Close" and red "Below the minimum" with icon and word). A Course with Session Groups but none picked adds "Pick your Session Group on the Course page so only your classes count." Under the rows: "This assumes you attend every class left."
- **The classes**, newest first, under sticky day headers ("Today", "Mon 30 Nov"), each a `session-item` with its attendance buttons. Marking one in To mark removes it and updates its Course's row.
- **Mark all shown as Present** (M2, #54, decision A2), above the To mark list: a confirm names the count and the filter ("Mark 23 classes in CS2010 as Present?"); it marks only unmarked started classes, never overwriting a mark; a toast gives the count.
- **Empty:** "All caught up: every class so far is marked." (To mark), or "No classes have started yet." (All). No Courses: "No Courses in your current Semester yet." with a link to Courses. A loading skeleton and the app's error state as elsewhere.

### 7.10 Search (`/search`, M2, #56)

- A labelled `type="search"` field (focused on arrival). The query is kept in the URL (`?q=`), updated with `router.replace` 300 ms after typing stops; 2–100 characters, at most 5 words, each matched anywhere inside a word.
- Results across every Semester, grouped under headers with counts: Courses (by code, name or Nickname), Assignments, Exams (by title), Notes (title and text, with a ~120-character snippet). Matched words are wrapped in `<mark>` (`--warning-subtle`). Each row: colour bar, type icon and word, Course code, date or status, and the Semester name when it isn't the current one.
- Links: a Course opens its page; an Assignment or Exam opens its row in the Deadlines list (`#assignment-<id>` / `#exam-<id>`, the row is outlined while targeted), or the Course page when its Course or Semester is archived; a Note opens the Note.
- Empty: "No results for "x". Search looks at titles and Note text, not inside Attachments."
- The More sheet closes once any of its links opens a page.

## 8. Copy guidelines

- **Words:** use the glossary terms in the interface: "Course", not "Module" or "Subject"; "Assignment", not "Task"; "Class" in labels for a Class Session.
- **Voice:** sentence case everywhere. Plain, short and direct.
  - Buttons start with a verb: "Add Assignment", "Re-link", "Mark Submitted".
  - Errors say what to do next.
- **Relative times** go with absolute ones: "in 2 days · Thu 19 Nov, 16:30".
- **AI changes** are always attributed: "Changed by WhatsApp message from Kasun".

---

## 9. Tokens for implementation

Phase P1 maps these values into `src/app/globals.css` as shadcn semantic variables: hex here, converted to OKLCH at implementation, exposed through Tailwind 4's `@theme inline`. Names follow shadcn's conventions, plus `--primary-hover`, `--primary-subtle`, `--warning*`, `--success*` and `--destructive-subtle`. `--radius` is `10px`. The font is set with `--font-sans: "Plus Jakarta Sans", system-ui, sans-serif`. The Course colours are stored by name on the Course (`blue`, `violet`, `pink`, `orange`, `cyan`, `olive`, `slate`) and mapped to hex in one place.

---

## 10. Source and deviations

Generated with UI UX Pro Max 2.15.0. The query was `"student productivity planner deadlines" --design-system`, with variance 3, motion 2 and density 6, followed by focused `ux` searches (bottom navigation, touch targets, inline validation, color-only status, empty states) and the `shadcn` stack theming guidance.

**Kept from the recommendation:**
- the Minimalism / Swiss style;
- Plus Jakarta Sans;
- a teal primary;
- subtle 150–250 ms transitions;
- its checklist: SVG icons (no emoji), visible focus, reduced motion, testing at 375, 768, 1024 and 1440 px.

**Changed, with reasons:**

| Recommendation | Changed to | Why |
|---|---|---|
| "Product Demo + Features" landing pattern | App screens (§7) | Course-manager has no marketing page |
| Primary `#0D9488` with black text | `#0F766E` with white text | White text on `#0D9488` is only 3.7:1; `#0F766E` gives 5.5:1, and white on teal reads as the standard primary button |
| A second, orange accent `#EA580C` | Removed | The requirement is one accent colour |
| Teal-tinted background `#F0FDFA` and border `#99F6E4` | Neutral slate background and borders | A tinted page competes with the accent and the Course colours |
| GSAP scroll reveal | CSS transitions only | No decorative motion in a productivity app; one fewer dependency |

## 11. Pre-delivery checklist (for every screen ticket)

- [ ] Uses tokens only; no raw hex values or palette classes in components.
- [ ] At most one primary button per view; teal is used only for actions, the current place and focus.
- [ ] Every status has an icon and a word; Course colour always comes with its code.
- [ ] Touch targets are at least 44 × 44 px, with at least 8 px between them; body text is at least 16 px; inputs are 16 px.
- [ ] Visible focus everywhere; keyboard path checked; sheets trap and return focus.
- [ ] Labels visible; inline errors; error summary on submit.
- [ ] Loading skeletons, an empty state, and an error state are designed.
- [ ] Checked at 320, 375, 768, 1024 and 1440 px, and at 200% zoom: no sideways scroll, and the bottom nav doesn't cover content.
- [ ] Checked in dark mode at 375 and 1440 px; any new colour is a token written as a `light-dark()` pair (§2.1).
- [ ] `prefers-reduced-motion` respected.
- [ ] Every view state has a URL; browser Back behaves.
- [ ] Lucide icons only; icon-only buttons have an `aria-label`.
