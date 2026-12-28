# MEMORY.md — context carry-over

A hand-maintained log of **what was being worked on and why**, so that a cleared
chat context (or a gap of a few weeks) can be picked up without re-deriving it.

It deliberately does **not** repeat what the repo already records. Architecture
and flows live in [Md/HOW-IT-WORKS.md](Md/HOW-IT-WORKS.md); the folder map lives
in [README.md](README.md); what a given change did lives in `git log`. What goes
here is the part none of those hold: decisions and their reasons, work that is
half-finished, and steps that have to happen outside the repo.

**How to use it:** read the two sections below the conventions — *Open threads*
first, then the most recent session entry. Append a new entry at the top of the
log when a piece of work lands; delete a line from *Open threads* the moment it
is actually done, so a stale item never gets treated as pending.

**It is kept current as work happens**, not written up after the fact — so
*Open threads* should be trusted as the real list of what is still pending. If
the newest session entry is older than the newest commit that touched behaviour,
something was missed and the gap is worth filling in from `git log`.

---

## Working conventions that are not visible in the code

**SQL migrations are gitignored and run by hand.** `supabase/db/migrations/` is
local-only, like `.env`. Nothing applies them automatically — they are pasted
into the Supabase SQL Editor (Ambria Admin project → SQL Editor → New query →
Run). So any change that touches the database is **not finished when the code is
committed**; it is finished when the SQL has actually been run.

Because of that, every handoff must end with an explicit **"run these SQL
files"** list naming the files. A migration mentioned only in passing gets
missed, and the app then fails against a column that does not exist.

Each migration file is written to be re-runnable (`add column if not exists`,
guarded `do $$` blocks) and ends with a verify block that must read `PASS`.

**Edge functions deploy separately** — `supabase functions deploy <name>`. When a
function starts selecting a new column, **run the migration first**: deploying
first makes the function ask for a column that does not exist yet, and the feed
answers 502 until the SQL lands.

**Docs are part of the change.** `AMBRIA_VALET_BOOKINGS_FEED.md` and
`VALET_REPORT_API.md` are contracts read by a separate valet project. A field
added to a feed gets added to its doc in the same commit, or the other side
never learns about it.

---

## Open threads

- **Run `SUPABASE-MIGRATION-MONTHLY-EXACT-DATE.sql`.** Until it is, the four
  "Staff Training" jobs (and any new monthly job that isn't the 1st) still reset
  on the 1st of the month regardless of what day they're set for — the live bug
  the 2026-09-29 entry found and fixed in the app's own logic, but the database
  side needs this file run to match it.
- **`property: 'all'` collides with the "no filter" sentinel, and it is still
  live.** A user whose stored `property` is `'all'` but who is not named in
  `ALL_PROPERTY_ADMINS` (`['vicky','sandeep']`) gets **every venue on Tasks** and
  **no venue on Valet** — 11 active accounts, including Vipul and two "Overall
  Head" admins. A one-line fix (`canSeeAllProperties = isSuperAdmin(role) ||
  user.property === 'all'`) was written on 2026-09-11 and **reverted on request**,
  so nothing has changed. The lower-risk alternative, if this is wanted later, is
  to give the people who should be venue-locked a real venue in User Management
  instead of touching the rule.

- **Renaming the repo to `ambria-admin` is POSTPONED, and the code for it was
  reverted on 2026-09-11.** Nothing is pending in the tree — the base path is back
  to `/Ambria---Workforce/` everywhere and the live site is consistent. When it is
  picked up again the whole change is six files plus four docs; the 2026-09-08
  entry lists them and the exact ordering, and the work is small enough to redo
  from scratch rather than worth carrying around half-applied.

- **Run `SUPABASE-MIGRATION-STAFF-ABSENCES.sql`, then RE-RUN
  `SUPABASE-MIGRATION-DELETE-USER.sql`.** In that order. Until the first one
  runs, the Absent controls write nothing and every figure reads as it did
  before — `loadAbsences` swallows the missing table on purpose. The second
  is `create or replace`, so re-running it changes no data.
- **Run `SUPABASE-MIGRATION-VALET-BOOKING-FUNCTION-TYPE.sql`**, then redeploy
  `valet-bookings-feed`. In that order. Until both happen, `function_type` is
  code-only — see the 2026-09-05 entry.
- **Open question: has `SUPABASE-MIGRATION-AUTH-SECURITY.sql` been run on the
  live project?** It is the only migration that touches policies on `users`, and
  it leaves the table SELECT-only for anon with no later migration restoring
  write. If it HAS been run, creating and editing users from `Users.jsx` is
  already failing (it uses plain `.insert()` / `.update()`); if it has NOT, then
  passwords are still plaintext and `verify_login` does not exist. Both matter;
  they are opposite problems. Settled in ten seconds by trying to edit a user in
  the app. (Deleting is unaffected either way — it goes through a SECURITY
  DEFINER RPC on purpose.)
- **`SUPABASE-MIGRATION-REMOVE-VALET-ROLE.sql` / `-PURGE-VALET-USERS.sql` are
  effectively done.** Checked live 2026-09-05: no `users` row has `role = 'v'`,
  and `delete_user()` exists. Only the column comment in the first file is still
  unapplied, which changes no behaviour.

---

## Session log

### 2026-12-19 — Valet: 15-Day Plan tab
Not committed. No migration. **Needs two GitHub secrets before it shows
functions on the live site:** `VITE_FNB_SUPABASE_URL` and
`VITE_FNB_SUPABASE_ANON_KEY` (the F&B project's URL and anon key — local
`.env` already has them).

**Source changed the same day:** the plan first read LMS contracts; the user
wanted the F&B app's Function Plans ("FP") instead. It now reads the F&B
project's no-login `public-fp-view` edge function (`action: 'list'`: id, date,
time, guest, venue, pax + which FPs are sent to kitchen) via
[fnbFp.js](src/lib/fnbFp.js). Venue text is mapped by word (pushpanjali /
exotica / manaktala / restro / janakpuri); ODC and unknown venues go to an
"Outdoor / other" row. A booking hides its function by guest name at that
venue and date — F&B times are edited to the minute (19:03), so no time match.
Then: "valet timing from the FP's Valet start–end, pax from LMS". The F&B
`event_function_plans` table turned out to be readable with its anon key, so
`valet_start_time`/`valet_end_time` are read directly (three columns, all rows).
Pax comes from LMS via `withLmsPax`: F&B ids carry the LMS entry and date
(`LMS-V-00836-2026-11-01`), matched to the contract on entry + date, nearest
time when one entry has two functions that day; no match (ODC "LMS-C-…", or a
hand-made F&B function) falls back to F&B pax, labelled "pax from F&B". A
function with no valet time in its FP shows "No valet time · fn <time>".
**Worth telling the F&B owner:** that anon read means anyone with the F&B
public key can read the whole FP table (signatures, notes, contacts), not only
through the audited `public-fp-view` — an RLS gap on their side.


Asked for a tab laid out like the F&B app's function prospectus: venues down
the side, the next 15 days across, pax and timing in each cell. New
[ValetPlan.jsx](src/pages/admin/ValetPlan.jsx), second tab on Valet.

**Layout, third pass (user: "confusing, looks odd"):** the earlier versions,
with pills, "~N" estimates, "valet time ?" tags, FP tags and names in every
card, were too busy. Now each function is one small box with only two lines:
pax on top and the FP valet time below ("7 PM–1 AM"), or the function time in
grey if the FP has no valet time. The colour gives the status: green = valet
booked (including a function covered by its venue's booking for the day),
white = not booked yet. Columns are `minmax(78px,1fr)` so the fortnight fits
one laptop screen. Tapping a box opens a Modal in plain words (venue, date,
pax + source, valet time, function time, staff booked or "about N needed", FP
sent or not) with **Book valet** (prefilled) or **Edit booking**. Above the
grid: three numbers (functions / valet booked / still to book) and a
two-swatch legend. Tests need ThemeProvider + LangProvider because of Modal.
Follow-up: times were being cut off ("2 PM–2 A…") in the narrow columns, so the
valet time now wraps onto a second line ("2 PM" / "– 2 AM"), never an
ellipsis. A start-only time reads "from 7 PM", an end-only one "till 1 AM".
Then "make the data inside better": every box now has the same left-aligned
shape: pax, then a car icon with the valet start and "to <end>" on the line below,
or a grey clock icon with the function time when the FP has no valet time. The
legend names both icons.
Then the user sent a mockup ("make it like this"), now matched: icon-tile
stat cards; a "Venue" corner; each venue row shows a dot, the name, and
"N functions · pax" underneath; unbooked boxes are tinted in the venue's colour
with a 4px left edge in that colour (booked boxes stay green); the time is
inline ("11 AM – 5:30 PM") and wraps; the today column is shaded maroon.
Then, at the user's request, a function with no valet time in its FP shows
only its pax in the grid, with no clock and no function time (the detail
window still lists the function time). The clock legend entry is gone.
The venue name column now takes each venue's own colour: a light tint, kept
opaque by layering the tint over the card colour so the sticky column hides
the dates scrolling under it, plus a 4px strip on the left; the dot is gone.
2026-12-21: "2:30 AM" was still being cut off, so the car icon left the boxes
(the time gets the full width), the time is "4 PM–2:30 AM" and breaks only
after the dash, "from 7 PM" stays on one line, and 0 pax shows as "—". The
legend now says "In each box: pax, and the valet time below it".
The detail window for a booked function now has a **Cancel booking** button
next to Edit booking (`cancelPlanBooking` in Valet.jsx): it asks first, shows
the error if the delete fails (the day modal's own `del` still ignores
errors), and reloads both the calendar and the plan.
"Booked valet, but nothing shows the way the legend says": the light green
tint for booked was too close to Manaktala's own green, and unbooked boxes
were venue-tinted, not white as the legend says. Now booked = SOLID green
(`successBg`), white text and a "✓ Booked" line; not booked = white with the
venue colour only on the left edge. The legend swatches use the same `look()`.
Then, after a cancel, the box looked "green" again: that was Manaktala's green
venue edge. Boxes now carry no venue colour at all: booked = solid green,
not booked = plain white with a grey border. Venue colour stays on the row label.
Print: two buttons, **PDF with pax** and **PDF without pax**, via
`openPrintable` (lib/printable.js: a new tab plus the browser's print dialog,
"Save as PDF"). The same venues × dates grid on A4 landscape; each function
shows only pax (with-pax version) and the valet time, plus "✓ Booked". There
are no guest names on paper, at the user's request; a box with neither shows "—". The pax-less one is meant to hand to the valet vendor. A blocked
pop-up shows a red note under the buttons.
Custom dates: `planStart` in Valet.jsx (today by default). The plan has ‹ / ›
(a fortnight each), a date picker (any date, past too) and a Today button.
`loadPlan` reads that window, and a request counter drops stale answers. Past
dates are view-only, the same as the day modal: no "+", no Book valet; Edit and
Cancel stay. The F&B list and the LMS contracts are fetched whole, so nothing
else had to change for past windows.
Boxes and both PDFs now show only the valet START ("from 6:30 PM"), by
request; the end time appears only in the detail window. An FP with only an
end time shows just pax.
Phone layout (`useIsMobile`): a 96px venue column showing only pax, 80px days,
three small stats in a row, no "+" boxes, and the long legend hints hidden.
The PDF subtitle is just the date range now (the counts and the "pax not
shown / Valet times from…" note were removed at the user's request).

### 2026-12-21 — Site-wide smoothness
Not committed. "Make the whole site smooth." Routes were already lazy, warmed
and precached, so the jank was in navigation: the only `Suspense` sat at the
App root, outside AppLayout, so opening a page whose chunk was not ready yet
blanked the whole screen (sidebar too) to a spinner. Now:
`BrowserRouter future={{ v7_startTransition: true }}` (main.jsx), so the old
page stays until the new one is ready; a second `Suspense` around `<Outlet/>`
inside AppLayout, so the shell never blanks; each page fades in (`.page-in`,
opacity only — a transform would trap position:fixed dialogs while it runs;
off under reduced motion); and the window scrolls to the top on a path
change (it used to open the next page at the old scroll position).

Same day: "proper black" dark theme and less wasted space. Dark palette is now
true black: bg #000, card #111113, cardAlt #1A1A1D, neutral greys (the old
navy #0B1017 / #141B24 is gone), status tints darkened to match. Contrast
was re-measured on #111113 and is equal or better for every tone (comment in
colors.js); index.css dark overrides were updated too. Space: Loader padding
48→32, EmptyState 56→36, SectionTitle bottom margin 18→12, phone page and
header side padding 16→12 (kept in step so the edges line up), bottom padding
trimmed. A page-by-page pass still needs screenshots from the user: the code has
few oversized values, so most remaining waste is per-screen layout.

Then "every tab": four parallel agents did presentation-only passes, each
owning its own files:
(1) Dashboard/Account/Login; (2) AdminTasks/MyTasks/StaffProgress/RosterModal
toolbar; (3) TaskBoard and every Training tab; (4) Valet Calendar, Calculator,
day modal, booking form, ValetAnalytics, ValetRecords (phone cards instead of
an 820px table), Vendors and Users. Mostly 40px tap targets, phone fit, merged
rows, Hindi for English-only strings, and theme tokens in place of hard-coded
colours. Analytics and ValetPlan were left out. A diff scan found no
data/permission changes. Shared change: `inputStyle` fontSize 15→16 (stops
iOS zoom on tap).
Dashboard filter row: Members sits beside the venue bar at the same 46px
height with the same border and background (it had stretched full width, then
sat far right with a gap).
Unadopted shared suggestions: Button size="sm" (40px), filterStyle min 40px on
phone, a theme `orange` token (#EA580C is hard-coded in several files),
SectionTitle size="sm", and the valetScope venue dropdown at 40px.
F&B auto-sync: on the 15-Day Plan, the F&B functions and FP valet times now
re-fetch (`loadFnbFunctions({ force: true })`) every 2 min (`FNB_POLL_MS`)
while visible, and again when the app returns to the front, with no spinner on
background refreshes. So a valet time typed in F&B appears within about 2
minutes. LMS pax already synced itself (45s check, 3-min cache).

**Decisions:** an event is hidden once booked, on the same customer + 24h time
key the day view uses (`slotKey`). An unbooked event in a cell whose venue is
already booked that day is NOT tappable — one booking per venue per day, and
the form would otherwise drop it on another venue (the 15 Feb 2027 bug). Events
the CRM cannot place (venue 20 / unknown) get an "Any venue" row, shown only to
all-venue admins. The plan loads its own 15-day window of bookings (it crosses
month ends), and a form opened from it returns to the plan, not the day view.

### 2026-12-06 — Analytics simplified to the Ambria Ops layout, day figures corrected
Not committed. No migration.

Asked for a QA pass and an Analytics page "simpler, like Ambria Ops analytics",
then again: "understood at a glance, with graphs". The page now reads: a score
card (ring + On track / Needs a push / Behind + one sentence) and four live
tiles → "How each day went" (% done per day, coloured by the 85/60 bands, today
left out) beside "By venue" / "By department" (% done, worst first, tap to
filter) → "Missed, by kind of work" (daily / alternate / weekly / monthly cards:
missed, done of due, %) → "Who needs a nudge" (top 5 by missed) → Safety &
upkeep. The "By job" lens in What keeps slipping was removed on request — only
By person is left. Everything
else — Tasks completed, due-vs-done chart and table, staff table, What keeps
slipping, person-day grid — sits behind one "Full details" button.

**Data bugs fixed, not just layout.** The day table's "done" came from
`analytics_by_day` — every completion on record, one-offs and deleted jobs
included, never narrowed to the chosen person — against a roster "due" that
was. Now both come from the same scoped roster (`scopedTasks` + `doneByJob`);
the RPC is no longer called. `missedRows` was crediting today's completions
against days up to yesterday. The staff table sorted by completed while its note
said "most missed first". `MetricGuide` described Avg time / Approval wait,
which the page does not show. Chart inks (blue done / orange not done) were run
through the dataviz validator in both themes.

**`npx vitest` fails every file from a lowercase `c:\` cwd** ("failed to find the
runner") — a Windows path-case quirk, not the code. Run it from `C:\...`.

QA findings in other pages were reported to the user and **not fixed**: UTC
`todayISO()`, Dashboard's tasks select missing `week_days, month_week`, the
Janakpuri admin seeing all venues' LMS guests on Valet, `/fix-request` selecting
`*` (reporter phones in the response), RosterModal batch save ignoring a failed
insert, and others.

### 2026-10-29 — zoom and crop in the in-page camera

Asked for both, with "nothing heavy on any phone". Zoom: the camera's own zoom
where getCapabilities() offers it (sent one change at a time so a pinch does
not flood a slow phone), otherwise a CSS scale of the preview and a centre cut
of the frame, capped at 3x. Pinch or the 1x/2x/3x chips. Crop: after the shot
the photo is shown on the same canvas it was drawn to, with a drag box; tick
uses it, the circle arrow retakes. Not tried on a real phone camera from here.

### 2026-10-23 — tapping a photo removed it

The × on each photo sat on its corner and removed on a tap, no question asked —
a tap meant to open the photo took it away, so the one before it showed. The
remove button is now a separate bin under each photo and asks "Remove this
photo?" first. The viewer no longer closes on a backdrop tap while the photo is
still loading (it says "Loading photo…"); ✕ always closes.

### 2026-09-29 — monthly work, pinned to one exact date
Not committed. One new migration to run.

**The ask:** the "Monthly" schedule picker offered four choices — 1st / 8th /
15th / 22nd — standing for "week 1-4" of the month, and a monthly job stayed
visible on the board for that whole week so a missed morning could be caught up
on later in it. Wanted instead: pick a real date (1st, 2nd, 3rd … 31st); the
job is due ONLY that day, gone the day after whether or not it was done, and a
miss shows up in Analytics rather than as a week of grace on the board.

**A live bug found and fixed along the way, not just the feature asked for.**
Checked the database before writing anything: the app's own due/overdue logic
already computed against an exact calendar day (it always turned the stored
"week" into a real date first), but the nightly reset did not — it has been
resetting EVERY monthly job on the 1st of the month, full stop, ignoring which
week a job was set to. Harmless for a job on the 1st; a real bug for the four
"Staff Training" jobs on "week 3" (the 15th) — completing one any time this
month would have been logged against the 1st, and Analytics would have called
it missed even though it was done. Nobody has completed one of those four since
completion history started being recorded, so there is nothing to backfill —
just the reset to fix, which this migration also does.

| Where | What |
| --- | --- |
| [org.js](src/constants/org.js) | `monthlyDate` is now the day itself, not a formula; `isDueToday`/`isTaskOverdue`/`overdueReason` fold monthly into the same "same-day work" path alternate/daily already use — no more `monthweek` kind |
| [org.js](src/constants/org.js) | new exported `ordinal()`, general (any 1-31), replacing a 4-entry lookup table |
| [RosterModal.jsx](src/pages/admin/RosterModal.jsx) | both monthly dropdowns now list all 31 dates; local `ordinal` deleted in favour of the shared one |
| [AdminTasks.jsx](src/pages/admin/AdminTasks.jsx) | dropped the dead `monthweek` branch from the overdue-reason line |
| `SUPABASE-MIGRATION-MONTHLY-EXACT-DATE.sql` | **not run yet** — widens the day range 1-31, converts existing "week" values to the real day they meant, and teaches the nightly reset the exact date |
| [org.test.js](src/constants/org.test.js) | new, 21 tests on the monthly arithmetic |

**Decisions worth not re-litigating.**

- *A missed monthly job is not caught up on.* Explicitly asked for — it behaves
  like a missed alternate-day round: simply gone, not late.
- *The Sunday-nudge (skip a Sunday-falling date to Monday) was dropped, not
  ported.* Checked live: zero monthly jobs are marked `skip_sunday`, so nothing
  exercises it. Reproducing it for one exact date instead of a landing-week
  added real complexity for a rule nothing uses.
- *The data conversion is guarded on the column's own COMMENT*, not left to
  "don't run this twice." A second run after someone has picked a genuine
  "3rd" from the new picker would otherwise wrongly reinterpret it as the old
  week-3 (the 15th) and silently move it.
- *The column stays named `month_week`.* Renaming it touches ~30 references
  across JS and several older migration files for no functional gain — flagged
  as debt, not fixed here.
- *A date beyond what a short month has (the 31st in February) simply has no
  occurrence that month* — in the reset, in `isDueToday`, and in
  `expectedOccurrences` alike. No clamping to the last real day; documented
  rather than guessed.

**Verified:** build clean, eslint clean, 90 tests pass (21 new). The "reset
always fires on the 1st" finding was confirmed against live `task_date` values
before writing the fix — not assumed from the migration files, which turned out
to disagree with each other about which version was actually live.

---

### 2026-09-24 — the wide layout
Not committed. No migration.

**The ask:** a mockup of the Daily Task screen — sidebar, greeting, search, five
gradient stat cards, avatar rows — applied across the whole app. **Desktop only;
the phone view is explicitly not being touched.**

**How that constraint is held:** everything new is gated on
`useMediaQuery('(min-width: 900px)')`, and every narrow branch is the markup that
was already there. 900px because the sidebar takes 244 of the width and five
cards need what is left.

| Where | What |
| --- | --- |
| [avatar.js](src/lib/avatar.js) | `initials` + `avatarTint` — colour derived from the user id, so one person is one colour on every screen |
| [GlobalSearch.jsx](src/components/layout/GlobalSearch.jsx) | people / venues / pages, keyboard-driven; navigates via the `member` and `property` state Daily Task already reads |
| [Header.jsx](src/components/layout/Header.jsx) | greeting block + search on wide; the compact name-over-venue line unchanged on narrow |
| [Sidebar.jsx](src/components/layout/Sidebar.jsx) | active item is a filled pill; user block gained an avatar and a sign-out |
| [UI.jsx](src/components/common/UI.jsx) | `StatCard`, `PillTabs`, `Avatar`, `CountPill`, and `Tabs` renders as segments ≥900px |
| [AdminTasks.jsx](src/pages/admin/AdminTasks.jsx) | full-width scope tabs; the category strip becomes five stat cards |
| [StaffProgress.jsx](src/pages/admin/StaffProgress.jsx) | one person = one row: avatar, name, three count pills, bar, score |
| [Analytics.jsx](src/pages/admin/Analytics.jsx), [Users.jsx](src/pages/admin/Users.jsx) | avatars on the person rows |

**Decisions worth not re-litigating.**

- *`Tabs` itself changed, rather than each page's tab row.* One edit gives
  Training, Valet, TaskBoard and PublicFixRequest the new look and keeps them
  from drifting apart later.
- *The Dashboard's `StatCell` was left alone.* It is already a tinted icon tile
  with a big tabular number and a tone — the same vocabulary. Wrapping it in a
  gradient card would be a bordered box inside a bordered card.
- *The search does people, venues and pages — not tasks.* A job exists once per
  venue per person and no page opens on one, so "go to this task" would mean
  teaching every board to focus a row. The placeholder says what it does.
- *Avatar colour comes from the id, not the name.* Two people called Ravi get
  different circles, and a rename keeps the same one. Red is not in the palette:
  it means "wrong" everywhere else here.
- *No gradient on the phone.* Not a style call — old handsets are what the staff
  use, and this session already spent a day on a photo-upload crash there.

**Verified:** build clean, eslint clean across `src/`, 65 tests pass.

---

### 2026-09-24 — absence: a day off stops reading as a day of failure
Not committed. One migration to run, plus a re-run of an existing one.

**The gap.** The roster serves the same jobs every morning whether or not the
person holding them came in, and nothing recorded that they did not. A day off
read as failure on every screen. `Analytics.jsx` already admitted it in a
comment: *"everything else on this page comes from completions alone, which
cannot show an absence."*

**The decision, made explicitly:** an absent person's work is **written off for
that day, not reassigned**. Reassigning would mean writing `tasks.assigned_to`,
and the daily reset deliberately preserves that column — so a "just for today"
hand-over would silently become permanent.

| Where | What |
| --- | --- |
| `SUPABASE-MIGRATION-STAFF-ABSENCES.sql` | **not run yet** — `staff_absences`, one row per person per day |
| `SUPABASE-MIGRATION-DELETE-USER.sql` | **re-run needed** — the cascade now clears these rows |
| [absences.js](src/lib/absences.js) | the shared rule both screens read |
| [StaffProgress.jsx](src/pages/admin/StaffProgress.jsx) | hide at the `due` filter; "Absent today" strip; Mark absent inside the expanded person |
| [Analytics.jsx](src/pages/admin/Analytics.jsx) | `owedOverRange`, three denominators, an Absent column, both print templates |
| [absences.test.js](src/lib/absences.test.js) | 11 tests on the arithmetic |

**Decisions worth not re-litigating.**

- *One row per person per day, NOT a from/to range like `staff_deployments`.*
  Cover is read one person at a time for today; absence is read for everybody
  across a month. As a range every reader would expand it back into days. As
  days the reader is a Set lookup. A week off is 7 rows; 40 staff for a year is
  15,000 — nothing.
- *The absent person keeps a line on the board.* Their tasks are hidden, as
  asked. That the work was set aside is not — a day of jobs quietly vanishing is
  how you find out in a week that nobody watered anything. It is also the only
  way to undo, since they have no row left among the names.
- *Mark absent sits inside the expanded person, not on the scan row.* It takes a
  whole day off the board; it belongs behind the tap the admin already makes
  when a 0/7 makes them ask what happened.
- *`owedOverRange` re-asks the schedule per day off rather than subtracting
  flat.* A Monday-only job is owed nothing by somebody out on a Wednesday.
- *Absent is not toned red on the staff table.* A day off is not a failure.
- *`loadAbsences` returns an empty Set on any failure, including a missing
  table.* Before the migration runs, every screen behaves exactly as it did.

**Not corrected, on purpose:** `onTimeRate`. Its denominator is `completed`, so
absence neither helps nor hurts it.

**Verified:** build clean, eslint clean across `src/`, 65 tests pass (11 new).
Not verified against the database — the table does not exist yet.

---

### 2026-09-22 — the training video that played the app inside itself
Not committed. No migration.

**The report.** Opening the "Harpic, Lizol Colin Used" video showed the website
inside the player.

**The cause.** `training_videos` row 43 has
`youtube_url = 'Harpic, Lizol Colin Used'` — somebody typed the title into the
URL box. `VideoForm` deliberately allows a non-YouTube link so raw embed URLs
work, so it saved with an empty `youtube_id`, and `PlayerModal` put the string
straight into `<iframe src>`. **A relative iframe src resolves against the page**,
so the iframe loaded the app. It was never an embed — it was the app in a box.

| Where | What |
| --- | --- |
| [youtube.js](src/lib/youtube.js) | new `isEmbedUrl()` — absolute http(s) only, so `javascript:` and `data:` fail the protocol check rather than the parse |
| [PlayerModal.jsx:33](src/pages/shared/training/videos/PlayerModal.jsx#L33) | `embed` is '' unless `isEmbedUrl`, so a bad row hits the "No video linked yet" placeholder |
| [VideoForm.jsx](src/pages/shared/training/videos/VideoForm.jsx) | save refuses it, and the live preview says so while typing |
| [youtube.test.js](src/lib/youtube.test.js) | 11 tests; the relative-path and bare-host cases are the ones that look close enough to a link to slip through |

**Checked live:** 55 video rows, 24 with no usable URL — 23 are INACTIVE seed
rows with an empty string (already correct, they show the placeholder). **Row 43
is the only active one**, and it still holds the bad value: the code stops it
breaking, it does not repair the data. Edit that video and paste the real link.

**Verified:** build clean, eslint clean, 54 tests pass.

---

### 2026-09-22 — WiFi due-date reminder, and the CCTV register
Not committed. Two migrations: one run, one waiting.

**WiFi bills.** The due date was recorded and then nobody looked at it. Two
halves:

- *A reminder on the dashboard, two days out.* A `wifi_services` query appended
  to the END of both `Promise.all` lists in [Dashboard.jsx](src/pages/Dashboard.jsx)
  — that file's "ORDER IS THE CONTRACT" warning is real, the results are read
  positionally. The widget only renders when something is `days <= 2`, so on a
  normal day the dashboard looks exactly as it did.
- *The date rolls itself forward.* `roll_wifi_due_dates()` in
  `SUPABASE-MIGRATION-WIFI-DUE-ROLLOVER.sql`, on pg_cron — the day AFTER a due
  date passes, it moves to the same day next month. **Run and verified live**;
  it returns 0 because no date is in the past, which is the answer you want.

**CCTV register.** New tab beside WiFi Services, admin-only like the rest of
that group. One row per recorder: property, company, serial number, username,
password, notes.

| Where | What |
| --- | --- |
| [CctvDevices.jsx](src/pages/shared/training/CctvDevices.jsx) | new page — card list + add/edit modal, modelled on `FireSafety.jsx` |
| [Training.jsx:27](src/pages/shared/Training.jsx#L27) | the tab, inside the `admin ?` block |
| [index.js](src/translations/index.js) | `cctv`, `addDevice`, `editDevice`, `deviceCompany`, `noDevicesYet`, `deleteDevice*`, `showPassword`, `hidePassword` |
| `SUPABASE-MIGRATION-CCTV-DEVICES.sql` | run 2026-09-22; table verified live, first row written through the app |

**Decisions worth not re-litigating.**

- *Cards + a modal, not the WiFi spreadsheet.* Five fields and a handful of rows
  do not need the inline-edit sheet, and the sheet brings parent/child nesting
  and Hindi transliteration that a recorder has no use for.
- *The password is masked here, shown there.* A wifi key is written to be given
  away, so `WifiServices` shows it and offers Copy. A recorder login is not, so
  this one masks it behind a per-row eye. Both still store it as typed — see the
  note at the top of the migration: the anon key ships in the bundle, so this
  register is a convenience for admins, not a vault. That is the existing posture
  of every table in the project, stated rather than implied.
- *Company is free text with a picker.* CP Plus and Hik Connect are offered; a
  third brand is somebody typing it, not a migration. A row already holding an
  unrecognised brand opens in free-text mode so editing something else about it
  does not quietly rewrite the name.
- *Nothing is NOT NULL but `property`.* A register half filled in beats an empty
  one waiting on somebody to have every field to hand.

**Verified:** `npm run build` clean, `eslint` clean on the changed files, 43
tests pass. Table read back through the REST API after the migration — the
policy lets the anon key read it, which is what the tab needs.

---

### 2026-09-11 — the "Unassigned" row, and what actually caused it
Not yet committed (except the SQL cleanup, which has been run).

**The report.** An "Unassigned / Admin" row, 2/2 green, sitting among the staff
on the All tasks board.

**Three separate things were wrong, and only the third was the cause.**

1. *It looked like a person.* The row drew a department dot and an "Admin"
   subtitle, because the bucket took `department` from whichever task was counted
   first — arbitrary, and wrong the moment the bucket spans departments. Fixed in
   [StaffProgress.jsx](src/pages/admin/StaffProgress.jsx) and
   [MissedWork.jsx](src/pages/admin/MissedWork.jsx): no department on that bucket,
   and it is no longer a row in the people list at all — it is its own block under
   it, headed `t.nobodyAssigned` ("Nobody assigned yet"), always expanded.
   **It still counts in the totals.** An earlier attempt filtered those tasks out
   entirely; that was wrong and was reverted the same session — it hid real work,
   and in MissedWork it made the band totals disagree with the page header.
2. *Vipul could work at venues he is not posted to.* His `property` is `'all'`,
   which is ALSO the UI's sentinel for "no property filter" — so on Tasks his
   `propFilter` initialised to `'all'` and the query dropped its property clause
   (he saw every venue), while on Valet `PROPERTIES.filter(p => p.code === 'all')`
   matched nothing (he saw a blank page). 11 active accounts are in that state.
   **A fix was written and then reverted on request — this is still live.** See
   the open thread.
3. *The actual cause.* Vipul completed the daily CCTV job at all five venues,
   and was then unticked from Restro and Janakpuri **the same day**. The roster
   deliberately keeps a worked-on row and only clears the name, so two rows were
   left with `assigned_to` NULL — and `reset_recurring_tasks()` never touches
   `assigned_to`, so they would have come back unassigned every morning forever.

**The permanent fix** — [RosterModal.jsx](src/pages/admin/RosterModal.jsx#L1145),
new `safeToDelete(r) = untouched(r) || r.status === COMPLETED`, used in both drop
paths. A dropped row is deleted when nothing has happened on it (unchanged,
long-standing) **or when it is already completed** (new). Safe because
`trg_task_completion_history` writes the `task_completions` row on the transition
INTO 'completed' — name, venue and timings included — so the record already lives
somewhere the roster cannot reach. A part-done row (started / submitted / issue)
has no history row yet and is still kept unassigned: deleting it would erase the
only trace.

**Decisions worth not re-litigating.**

- *Never write "delete all unassigned tasks".* The roster uses an unassigned row
  to represent a venue's OPEN SLOT. The only thing separating an orphan from an
  open slot was today's `completed_by`, and the 06:00 reset nulls that — after
  which they are indistinguishable. The cleanup was therefore written against two
  exact ids.
- *The block was kept, not deleted.* Today there is nothing unassigned, so it
  renders nothing. When something legitimately is (an open slot), it should show.

**Verified:** `eslint` clean, build passes, `vitest` 26/26. Live DB checked after
the cleanup: no unassigned tasks anywhere, and the CCTV job still runs at Restro
and Janakpuri under Ravi. The roster save path was NOT exercised in a browser.

---

### 2026-09-08 — Pages URL moved to /ambria-admin/ (REVERTED 2026-09-11)
**Not applied.** The change was written, verified against the built output, then
reverted on 2026-09-11 — the rename is for another day. Kept here because the
research is the expensive part: the file list, the ordering, and the three things
that break are all still correct whenever it is picked up.

**What was asked.** A URL that says "ambria admin" instead of
`Ambria---Workforce`. Offered three routes; they picked the repo rename over a
custom domain (`admin.ambria.in`) and over leaving it alone.

**Old:** `https://eat-ambria.github.io/Ambria---Workforce/`
**New:** `https://eat-ambria.github.io/ambria-admin/`

| File | What |
|---|---|
| [vite.config.js](vite.config.js#L8) | `base`, plus manifest `id` / `scope` / `start_url` |
| [main.jsx](src/main.jsx#L67) | `BASENAME` — the router's basename |
| [push-sw.js](public/push-sw.js#L4) | `BASE` |
| [fix-request.webmanifest](public/fix-request.webmanifest) | `id` / `scope` / `start_url` |
| [send-push/index.ts](supabase/functions/send-push/index.ts#L20) | `BASE` — **needs redeploy** |
| `Md/*.md` (4 files) | live URL and repo URL in the docs |

**The exact sequence** (there is unavoidable downtime — the deployed files carry
one base and Pages serves another until both agree):

1. GitHub → Settings → General → Repository name → `ambria-admin` → Rename
2. `git remote set-url origin https://github.com/Eat-Ambria/ambria-admin.git`
3. Commit + push → the deploy workflow publishes to `gh-pages` (~1-2 min)
4. Check Settings → Pages still reads "Deploy from a branch / gh-pages / root"
5. `supabase functions deploy send-push`

**Decisions worth not re-litigating.**

- *`supabase/.temp/linked-project.json` still says `Ambria---Workforce`.* That is
  the Supabase **project** name, not a URL or a path. Left alone deliberately.
- *The service worker needed no path edit.* Its precache manifest and its
  `importScripts("push-sw.js")` are both relative, so they resolve against the
  SW's own scope. Verified against the built `dist/sw.js`.
- *A custom domain is still the better end state* and was explained as such. It
  was declined for now; the cost of choosing it later is breaking installed PWAs
  and shared links a second time.

**Verified:** `eslint` clean, `vitest` 26/26, and the **built output** checked
rather than assumed — `dist/index.html` asset paths, both manifests' `scope` /
`start_url`, the fix-request page's manifest `href`, and `dist/push-sw.js`. Not
verified live: the rename has not happened.

---

### 2026-09-08 — LMS calendar auto-syncs in the background
Not yet committed.

**What was asked.** Live background sync for the Valet calendar, after being
told the cost of polling. They reaffirmed, so it was built.

**The real bug was not the TTL.** The 10-minute cache TTL was only consulted at
component *mount*, so a Valet page left open never refreshed at all — TTL length
was irrelevant to that. Lowering the TTL to seconds would have bought
"refetch on every visit" at 88 CRM requests a visit and fixed nothing for an
open tab.

**Measured, live, this session:** one sweep = 88 pages, 765 records, **15.2s**,
2.2 MB raw. Matches the 14.3-16.0s range recorded in
`SUPABASE-MIGRATION-LMS-FEED-CACHE.sql`. Comments across `lms.js` and
`lmsCache.test.js` said "twelve seconds"; corrected to fifteen.

| Where | What |
|---|---|
| [lms.js](src/lib/lms.js#L176) | TTL 10 min -> **3 min**, now exported; `lmsContractsAge()`; `onSyncStart`/`onSyncEnd` |
| [Valet.jsx](src/pages/admin/Valet.jsx#L86) | `LMS_POLL_MS` 45s timer + `visibilitychange` + `online`; sync status strip; manual "Sync now" |
| [translations](src/translations/index.js) | 4 `sync*` keys, EN + HI |
| [lmsCache.test.js](src/lib/lmsCache.test.js) | 2 new tests; TTL offset now read off the constant |

**Decisions worth not re-litigating.**

- *Two numbers, not one.* `LMS_POLL_MS` (45s) is how often the timer **looks**;
  `CONTRACTS_TTL_MS` (3 min) is what the CRM is actually **billed**, because a
  look inside the TTL makes no request. Tune the TTL to change cost, not the
  poll.
- *No polling while the tab is hidden.* Browsers throttle hidden timers to ~1/min
  and freeze them outright, so a hidden tab drifts anyway — and it would be a CRM
  bill for figures nobody is looking at. `visibilitychange` covers the catch-up.
  Same reasoning as `SUPABASE-MIGRATION-WORKBOARD-REALTIME.sql`.
- *`onSyncEnd` runs in a `finally`.* A failed background refresh that never
  called it would leave "Syncing…" on screen permanently. There is a test for
  exactly this.
- *No manual "Sync now" button.* One was built, then removed the same day on
  request — syncing is meant to be entirely automatic. The consequence, accepted
  deliberately: there is now **no way to force a refresh inside the 3-minute
  TTL**, so somebody who has just booked in the CRM waits out the timer. If that
  ever needs an escape hatch again, `clearLmsCache()` in `lms.js` is still
  exported and still has no caller outside tests. `syncLms()` takes no arguments
  precisely so that no half-used `force` path is left lying around.
- *Realtime + a shared server cache was considered and NOT built.* It is the
  strictly better design — one sweep per interval for everyone instead of one per
  open tab — and every piece already exists in this project (`pg_cron`, `pg_net`,
  Vault `service_role_key`, the realtime publication pattern, `lms_feed_cache`).
  Two things stopped it: the raw payload is 2.2 MB, far too big to push over
  Realtime (a pointer table plus a REST read would be needed), and
  `lms_feed_cache` holds the *feed's* shape, which **deliberately omits the guest
  phone** that the calendar's event cards display. So it would need its own cache
  row in the client's shape. **This is the upgrade path if CRM load becomes a
  problem** — the dedupe is per browser tab, so five admins watching the calendar
  is five sweeps per interval, not one.

**Verified:** `eslint src/` clean, `npm run build` passes, `vitest` 26/26 (was
24). Not verified in a browser — the timer, the visibility listener and the
status strip have not been watched running.

---

### 2026-09-05 — permanent delete for deactivated users
Not yet committed. Language preference also switched back to English this day.

**What was asked.** A way to delete an inactive user, not just deactivate them.

**What made it more than a DELETE.** Nothing in this database has a foreign key
to `users.id` — about 30 columns across 25 tables hold one as bare TEXT. So a
plain `delete from users` succeeds, reports success, and leaves every one of them
dangling. Three of those actually bite:

- `tasks.assigned_to` — `reset_recurring_tasks()` re-serves the roster each
  morning and deliberately preserves `assigned_to`, so the deleted person's jobs
  come back **every day forever**.
- `create_due_task_reminders()` (daily cron) groups by `assigned_to` with no
  `users` check — a fresh notification written to a ghost account every day.
- `staff_deployments` has no name column, so the Cover panel renders the raw
  `u_207da6b1-…` on screen.

**And a real defect found on the way:** [AuthContext.jsx](src/context/AuthContext.jsx)
destructured only `data` from the session refresh, so when the row was gone
`if (data)` was false, the `else` never ran and **`logout()` was never called**.
There is no token here — the localStorage copy *is* the session — so a deleted
user's open device would have stayed fully signed in, with write access to every
table, forever. Now `PGRST116` (no rows) logs them out, while any other error
still keeps the cached user, because that one is just a bad connection.

| Where | What |
|---|---|
| `SUPABASE-MIGRATION-DELETE-USER.sql` | `delete_user(p_id)` RPC — **not yet run** |
| [AuthContext.jsx](src/context/AuthContext.jsx) | deleted account now ends the session |
| [Users.jsx](src/pages/admin/Users.jsx) | danger section in the edit modal + success Toast |
| [translations/index.js](src/translations/index.js) | six `deleteUser*` keys, EN + HI |

**Decisions worth not re-litigating.**

- *An RPC, not `.delete()`.* The cleanup has to be one transaction, and
  `AUTH-SECURITY.sql` leaves `users` SELECT-only for anon anyway. `SECURITY
  DEFINER` gets past that.
- *`is_active = false` is required, and the check lives in the function*, not
  just the UI — anyone with the anon key can call the RPC directly. It also
  means the person is already signed out before the button appears, since
  deactivating is what ends a session.
- *Three fates for a dangling id, not one.* **Purged** where the row is
  meaningless without them (push subscription, cover postings, training,
  quizzes, notifications addressed to them). **Nulled** where a `*_name`
  snapshot survives to carry the display. **Untouched** for
  `task_completions.assigned_to`/`assignee_name` — that is the analytics
  history, denormalised by `TASK-HISTORY.sql` precisely "so history survives
  staff deletion". Deleting a person must not rewrite what the venue got done
  last quarter.
- *Legacy tables nulled rather than purged.* Unread history either way, and
  unreadable history beats deleted history.
- *The button sits at the bottom of the modal body, not in the footer.* It is
  the one irreversible action on the screen, so it should take a deliberate
  scroll rather than sit next to Save under the thumb.

**Verified:** `eslint src/` clean, `npm run build` passes, `vitest` 24/24. The
SQL has **not** been run and the RPC has never executed — the function's logic
is unverified against a real database.

---

### 2026-09-05 — the valet user role ('v') removed
Not yet committed.

**Why.** The valet team does not log in to Ambria Admin. Role `'v'` was never
really a fourth kind of user: it reached exactly one page, `/valet`, which is the
*admin* Valet page — the same component, entered by a different front door. The
valet project has its own logins and reads bookings over `valet-bookings-feed`.
So the role bought nothing and cost a gate on every other route.

**Scope.** Roughly 12 code sites. There was **no** valet-only page, and **no**
database enforcement at all — `users.role` is plain TEXT with no CHECK, no enum,
no FK, and no RLS policy or trigger reads it. `'v'` only ever existed in
`src/constants/org.js`.

| Where | What |
|---|---|
| [org.js](src/constants/org.js) | `ROLES.VALET`, `isValetRole`, `canSeeValet`, `canSeeGuestPhone`, `homeFor`, and the valet clause in `canSeeAllProperties` all deleted; `VALET` out of `ASSIGNABLE_ROLES`; `roleTag` case gone |
| [nav.js](src/constants/nav.js) | `/valet` back to `['sa','a']`; `alwaysVisibleFor` is now always `/dashboard` |
| [App.jsx](src/App.jsx) | `notValet` gone — `/dashboard`, `/my-tasks`, `/task-board`, `/training` are ungated again; `/valet` gated on `isAdminRole`; `homeFor(...)` redirects inlined to `/dashboard` |
| [Login.jsx](src/pages/Login.jsx) | lands everyone on `/dashboard` |
| [Users.jsx](src/pages/admin/Users.jsx) | valet dropped from `roleLabel` / `roleTone` |
| [translations/index.js](src/translations/index.js) | `roleValet` removed, EN + HI |
| [ValetRecords.jsx](src/pages/admin/ValetRecords.jsx), [ValetAnalytics.jsx](src/pages/admin/ValetAnalytics.jsx), [Valet.jsx](src/pages/admin/Valet.jsx) | all `showPhone` plumbing removed, incl. the PDF export parameter |
| [ValetRecords.smoke.test.jsx](src/pages/admin/ValetRecords.smoke.test.jsx) | the two `as('v')` tests dropped; "shown to an admin" kept as the live regression |
| `SUPABASE-MIGRATION-REMOVE-VALET-ROLE.sql` | **not yet run** — deals with the rows, not the schema |

**Decisions worth not re-litigating.**

- *Removing `canSeeGuestPhone` is a behaviour no-op.* It was `!isValetRole(role)`,
  already `true` for `sa`/`a`/`e`. Only admins can reach `/valet` now, so nobody's
  view of a guest phone changed. This is worth remembering before anyone "fixes"
  it back as a privacy regression — it isn't one.
- *The feed still omits guest phone, on purpose, and the reason was rewritten.*
  It used to be justified by the valet role; the rule deliberately outlived it —
  the audience is a different company's system. Since nothing in the app enforces
  it any more, it holds only because it is written down, which is why the note in
  `AMBRIA_VALET_BOOKINGS_FEED.md` and in the edge function says so at length.
- *Accounts are deactivated, not deleted.* `is_active = false` is how this app
  already retires a person. The row keeps the username and history, the role
  letter stays `'v'` so they remain identifiable, and the undo is one line at the
  bottom of the migration.
- *`WORK_ASSIGNEE_ROLES` kept even though it now equals the full role set.* It
  existed only to keep valet users out of assignee pickers, but `users.role` has
  no constraint behind it, so it still earns its place as the filter that keeps a
  row on a retired role out of the pickers.

**A pleasant side effect:** `Md/HOW-IT-WORKS.md` ("Three kinds of people", the
`sa`/`a`/`e` table, "Valet (`/valet`, admin)") and the `valet-analytics` comment
"the Valet page is only reachable by an admin" were all written before the role
and never updated. They are correct again, so they were left alone.

**Verified:** `eslint src/` clean, `npm run build` passes, `vitest` 24/24 pass.
Not verified against a real database — the migration has not been run.

---

### 2026-09-05 — `function_type` carried onto valet bookings
Commit `95a688c` ("event was not showing in booking"). Working tree clean.

**The problem.** A CRM event card shows what the event is — "Wedding", "Haldi",
"Sangeet" — and pressing **+ Valet Booking** on it threw that away. `prefillFrom()`
carried the customer name, time, phone and guest count, but `valet_bookings` had
nowhere to put the function type. So the moment an event became a booking it
stopped saying what it was for, which is one of the first things anyone staffing
it asks.

**What changed.**

| Where | What |
|---|---|
| `SUPABASE-MIGRATION-VALET-BOOKING-FUNCTION-TYPE.sql` | adds `valet_bookings.function_type text` — **not yet run** |
| [Valet.jsx:767](src/pages/admin/Valet.jsx#L767) | `prefillFrom()` carries `c.functionType` |
| [Valet.jsx:874](src/pages/admin/Valet.jsx#L874) | `BookingCard` shows the same `star` chip the unbooked event card uses |
| [Valet.jsx:968](src/pages/admin/Valet.jsx#L968), [:991](src/pages/admin/Valet.jsx#L991) | held in form state, not read off `prefill` at save time |
| [Valet.jsx:1074](src/pages/admin/Valet.jsx#L1074) | in the payload, so insert and update both write it |
| [index.ts:291](supabase/functions/valet-bookings-feed/index.ts#L291) | in `BOOKING_COLS`; the response spreads `...r`, so it flows through |
| `AMBRIA_VALET_BOOKINGS_FEED.md` | sample JSON, an explainer section, the migrations list |

**Decisions worth not re-litigating.**

- *A column, not a line appended to `notes`.* `notes` is free text an admin
  rewrites, and structured data does not survive in a field people edit.
- *No input field in the booking form.* The CRM is the only thing that knows the
  function type, and a booking made by hand genuinely has none.
- *Nullable, no default, no backfill.* NULL is the truth about an old booking —
  the type was never captured. `'Other'` or `''` would both claim something not
  known, and matching an old booking back to its event would be guesswork.
- *Kept in form state rather than read off `prefill` at save time.* Otherwise
  reopening an existing booking and saving it would quietly clear the value.
- *Same field name and same readable values on both sides of the feed* — already
  resolved from the CRM's numeric id by `normContract` in `src/lib/lms.js` — so
  one component can render a booking and an unbooked event alike.

**Verified:** `npm run build` passes, `eslint src/pages/admin/Valet.jsx` clean.
Not verified against a real database — the migration has not been run.

---

### Before that
Not recorded here; this file starts at 2026-09-05. `git log` covers the earlier
valet work — the vendor assignee correction (`VALET-BOOKING-VENDOR`), the LMS
feed cache, the merged calendar/booking tab.

### 2026-12-23 — Training: Equipment tab
Not committed. **Run `supabase/db/migrations/SUPABASE-MIGRATION-KITCHEN-EQUIPMENT.sql`.**
It creates `kitchen_equipment` (property, name, size, qty, status, remarks,
handled_by, sort) and loads the owner's sheet (D:\Downloads\
Ambria_Kitchen_Equipment_Status.xlsx: 43 rows, Manaktala 8 units, Exotica 38)
into an EMPTY table only, so re-running never duplicates. The SQL was
generated from the xlsx, not typed. Status is one of working / fixed /
not_working / unused / not_marked ("Not checked" in the UI). Its own page, not a Training tab (the user asked for it
"outside"): side-menu item **Equipment** at `/equipment` (nav.js, admins:
sa + a; wrench icon `tool`; route in App.jsx, warmed), in
[Equipment.jsx](src/pages/admin/Equipment.jsx). It did not appear for the super admin at first:
saving a user in User Management stores the FULL page list as `access`, so a
page added later was missing for anyone ever saved. Fix in nav.js:
`LATER_PAGES` (append every future new page) plus `effectiveAccess(user)`. A
stored list holding every role page apart from LATER_PAGES means "everything"
(null); a list missing an older page stays a restriction. Users.jsx seeds the
tick boxes from it. Tests are in nav.test.js. The page has:
five status tiles counting UNITS (qty), each also a filter; venue chips or a
select; search; venue cards with a status split bar, broken items first;
add/edit/remove in a modal with status first. Several sheet remarks are
"Confirm: …" questions from the person who typed it up — they show as remarks.
Then the page was rebuilt as a SHEET at the user's request: "proper, column-wise,
editable, remove All". Venue tabs (no All; venues with equipment first,
then the rest), five unit tiles that also filter, and a real <table> with the
Excel's columns (#, Equipment, Size/type, Qty, Status, Remarks, Handled by).
The # and Equipment columns are sticky on sideways scroll; rows are in sheet order.
Every cell is edited in place and saved on blur (optimistic, put back on error;
Enter saves, Esc cancels). Status is a coloured select that saves on change; a
blank last row adds an item; a bin deletes with a confirm. The modal is gone.
Cell text is 14px on desktop and 16px on phones via `.eq-cell` in index.css
(iOS zoom).


### 2026-12-23 — Equipment polish, bigger text site-wide
Equipment sheet: Status is now our own dropdown (`StatusPicker`, portalled,
fixed-position menu with dot + tick, keyboard support) instead of a native
select; a green/red dot before each name (green = working/fixed/unused);
"+ Add equipment" button beside the venue tabs jumps to the blank last row;
all sheet text 16px (`.eq-cell`), headings 12.5px; bin is grey until hover.
Site-wide text bump: every literal `fontSize` in .jsx (not tests, not
Equipment.jsx) was raised by a script — ≤10.5 → +1, 11–14.5 → +1.5,
15–15.5 → +1, 16 and above unchanged. Expressions with Math./strings
(e.g. BottomTabBar clamp) were left alone.

### 2026-12-24 — Valet Plan: date frame, staff counts, one-page PDF
Tab renamed "Valet Plan". From/To dates (our own `DatePicker`), 7/15/30-day
chips, arrows step by the frame length (max 62 days). Outdoor/ODC and
Janakpuri are left off the plan (`PLAN_SKIP`). Each box shows Key Man /
Driver / Guard; a double-click opens a pop-up (− / + / type) — booked boxes
save to `valet_bookings.staff_breakdown`, unbooked ones to the new
`valet_plan_staff` table (SUPABASE-MIGRATION-VALET-PLAN-STAFF.sql); past
dates editable for staff, still no booking. Valet time pop-up uses our own
`TimePicker`. PDF: full staff names, fits one A4 landscape page (FIT_SCRIPT
zooms the grid), a venue-day with more than 3 functions prints as one
summary card with its functions listed on the next page.

### 2026-12-24 — Valet Plan PDF: edge to edge, Remarks, bold PAX
`openPrintable` has a `bare` option (no heading / subtitle / "Printed").
The plan PDF has one top line, the date range plus "N days". It prints edge to
edge with `@page margin 0`, which also drops the browser header/footer. Body
padding is 0 and the grid is 297mm wide. FIT_SCRIPT zooms the grid to fill
the page. ONE_PAGE clamps html/body so a plan with no busy-day lists is one
sheet. A Remarks button stores text in localStorage `valetPlanRemarks`; it
prints at the end, or as one slim "Remarks: ____" line when empty. Cards are
denser so text stays big. "PAX" is bold capitals in the app and the PDF.
True borderless needs the printer's Borderless option. Without it, the
printer shrinks or crops the page (the 5mm-border variant was tried and
reverted at the user's request).

### 2026-12-26 — Equipment: search bar
The Equipment sheet has a search box above the table. It matches every typed
word, in any order, across name, size, remarks, handled-by and Ops category
("freezer 450" finds "Deep Freezer, 450 L"), and it works together with the
status tiles. It shows "N found", hides the blank add-row while searching, and
gives "No equipment matches …" when nothing is found. Esc or × clears it. The
search is kept when switching venue. "Add equipment" clears the search and
the status filter. Equipment.test mocks `lib/opsSupabase` to null so tests
never call the real Ops project (the local .env holds its key).

### 2026-12-26 — Valet Plan: function type in each box
Each box shows which function it is (Wedding, Reception, Sagan…) under the
PAX line, dark and bold, in the app and in both PDFs. It is the LMS
contract's function_type, picked up in `withLmsPax` (fnbFp.js) from the same
contract match as the pax and stored as `fn.fnType`. A function with no LMS
match shows no type line. The detail window has a "Function" row too. Guest
names are still not shown.

### 2026-12-27 — Sidebar: collapsible on desktop
The desktop sidebar folds to a 76px icon rail with the ‹ / › button next to
the brand. Folded: labels become tooltips (title + aria-label), the repair
request count becomes a dot on the icon, and the footer shows only the avatar
and logout. The choice is kept per device in localStorage
(`aw-sidebar-collapsed`). The phone drawer (`mobile`) never folds.

### 2026-12-27 — Equipment tiles wrap; sidebar folds on narrow screens
Equipment status tiles use `repeat(auto-fit, minmax(150px | 128px phone, 1fr))`
so they wrap to another row instead of cutting the name or "units"; names wrap
rather than ellipsis. The sidebar opens folded below 1100px wide until the
user presses ‹ / ›; a saved choice (`aw-sidebar-collapsed`) always wins.
Sidebar tests set `window.innerWidth = 1280` (jsdom's 1024 counts as narrow).

### 2026-12-27 — Equipment: "See Ops items" toggle, fixed tabs, four statuses
The sheet shows only manual rows (ops_item_id null) by default; the "See Ops
items" checkbox next to the search adds the Ops inventory rows (not kept
across visits). Venue tabs are always in PROPERTIES order; the page opens on
the first venue with manual rows, and the tick never moves or switches a tab.
New rows sort after every row of the venue, hidden Ops rows included.
Statuses are now four: working, unused ("Working but unused", blue),
not_working, not_marked. "Recently fixed" is gone; old 'fixed' rows read as
working on load. SUPABASE-MIGRATION-EQUIPMENT-STATUS-4.sql rewrites them and
tightens the check constraint.

### 2026-12-27 — Equipment: status label never cut
The Status column is 240px (table min width 1140) so "Working but unused"
fits on one line; the status button's label wraps instead of ellipsis, for
the longer Hindi label.

### 2026-12-27 — Equipment: public view-only page for the hub
`/equipment-view` (https://eat-ambria.github.io/Ambria---Workforce/equipment-view)
is a no-login page, PublicEquipment.jsx, that renders `<Equipment readOnly />`
outside AppLayout. readOnly: cells are plain text, status is text (no
dropdown), no bin column, no blank add-row, no Add button, no hint line, and
the Ops pull (which writes) never runs; propScope is null so every venue
shows. Tabs, tiles, search and "See Ops items" still work. Deep link works via
the 404.html SPA fallback (no separate HTML entry like fix-request).

### 2026-12-28 — Equipment view-only page: phone cards
On a phone, `/equipment-view` (readOnly) shows `PhoneList`: one card per
machine (name, ×qty, status pill, size, source tag, handled by, remarks; left
border in the status colour) instead of the 1090px table. Phone status tiles
are 2×2; the search placeholder is shorter on a phone. The admin page on a
phone still uses the editable table. Headless Chrome can't go below ~500px
wide, so phone screenshots are taken at 500px.

### 2026-12-28 — Equipment on a phone: tabs wrap, smaller sheet text
Venue tabs wrap to a second line on a phone instead of running off the edge.
On a phone the sheet's text is 14px (`.eq-cell` media rule; the viewport's
maximum-scale=1 stops iOS zooming on focus) and columns are narrower (size
130, qty 64, status 200, remarks 220, handled by 140). The status button,
StatusText and read-only cells take their size from `.eq-cell`. Desktop is
unchanged.

### 2026-12-28 — Equipment venue tabs: one line on a phone
Venue tabs never wrap (user asked for one line). On a phone they are tighter
(12.5px type, 7px side padding, 11px count) so all five fit; a narrower screen
scrolls them sideways. Supersedes the "tabs wrap" note above.

### 2026-12-28 — Equipment: phone polish, one row per machine, Hindi view
- Phone: the status tiles hide behind a "Status ⌄" button (aria-label "Status
  counts") on the line under the full-width search, beside "See Ops items";
  an active filter shows on the button. Venue tabs tighter (12px, 5px pad).
- One row per machine: a manual row saved with qty N > 1 is split into N rows
  of qty 1 (`splitRow`, copies inserted with the same sort, so they sit right
  after it). Ops rows keep their qty. SUPABASE-MIGRATION-EQUIPMENT-SPLIT-QTY.sql
  did the same for existing rows (user has run it).
- Phone cards: no ×1 badge (shown only when qty > 1); the Manual/Ops tag sits
  on the name line.
- View-only page in Hindi: name, size, remarks translated and handled-by
  transliterated, via `src/lib/hindiText.js` (`useHindiText`, cached in
  localStorage `aw-hindi-text-v1`, failures stay English). Display only; the
  editable admin sheet stays English so no Hindi is ever saved. Tests mock
  `lib/translate`.
