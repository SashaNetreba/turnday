# Domain Model — Housekeeping Scheduler

> Status: **v0.13** — implemented: R1–R12 (except R8), R16, R17, R29; the access decisions of R19, R19a, R21–R23, R23b, R24, R26
> and R26a exist in the domain, but nothing enforces them yet (sign-in comes later in TURN-10); the rest of R18–R28a is
> specified, not implemented · Owner: Oleksandra Netreba
> v0.13 (TURN-10): §5 — a reserve signs in as a housekeeper, with the same rights.
> v0.12 (TURN-50): new R29 — a booking without a cottage is reported and not planned, instead of rejecting the import; §8 —
> an empty `RoomID`, and the RezLynx checks of 2026-12-27 (cancelled bookings, checked-out guests, `BookRef` suffixes).
> v0.11 (TURN-10): new R18–R26a (access) and R27–R28a (publishing, manual moves); §5 — the role × action matrix; §3 —
> storage entities, and a time entry belongs to a housekeeper, date and cottage instead of an assignment.
> v0.10 (TURN-16): new R17 — the export's two dates are an input, checked against the week and the file; new invariant 28;
> §8 — which RezLynx report to export and which bookings it lists (verified); R16 — a missing booking is cancelled when the
> new export's range lists its stay, instead of only when the whole stay is inside.
> v0.9 (TURN-9): new R16 — two imports are compared by `BookRef` (ADR 0007); §8 — import warnings, varying columns,
> `RoomType` values, `CreatedBy` is personal data.
> v0.8 (TURN-40): invariant 15 includes `deadline`; invariant 16 covers carried-over tasks (R5g); R9a — the day's
> reserve calls, from day planning and the fallback, in R5d order; new invariant 27 (R5d after assignment);
> `DEADLINE_PASSED` shortfalls ordered by deadline, cottage, departure date (R5g, invariant 7).
> This document describes the business domain independently of any framework, database or UI.
> The rules live in `packages/domain`. Which rules and invariants have tests, and which do not yet
> (among them R8, R13–R15 and R27–R28a, which are not built), is listed in the generated [traceability matrix](traceability.md).

---

## 1. Context

A small cottage resort needs a weekly cleaning schedule for its housekeeping team.
Bookings are managed in an external PMS (Guestline RezLynx). The number of cleanings
per day depends entirely on guest departures, so the size of the team on duty changes
week to week — from ~3 days per person in low season to ~6 days in high season.

Goals:

1. **Generate** a fair schedule automatically (Mon–Fri by demand; Sat–Sun only for tasks that cannot wait
   until Monday (R5f), staffed by the same even distribution as weekdays (R11, R12)).
2. **Track** actual working time (start / stop per cottage).
3. Stay **source-agnostic**: bookings come from a CSV export today and may come from an API later.

---

## 2. Ubiquitous language

| Term | Meaning |
|---|---|
| **Cottage** | A unit guests stay in. Identified by a number. |
| **Cottage type** | `STABLE` or `PREMIUM`. Defines cleaning effort and crew size. |
| **Schedulable** | Whether the cottage takes part in scheduling (e.g. staff accommodation does not). |
| **Booking** | A stay in one cottage with an arrival and a departure date. Imported from the PMS. |
| **Departure clean** | The full clean after guests check out. The only cleaning type in v1. |
| **Housekeeper** | A team member who cleans cottages. |
| **Shift** | One housekeeper working on one date. |
| **Assignment** | A housekeeper assigned to a cleaning task on a date. |
| **Crew** | The housekeepers assigned to one cleaning task (1 by default, 2 when the manager raises it, R8). |
| **Weekend rotation** | Fair turn-taking for Saturday/Sunday shifts — chosen by the even distribution of the same week (R11, R12). |
| **Weekly limit** | At most 6 shifts per housekeeper in a planning week — at least one day off (R9a). |
| **Spread** | `U − L`: the gap between the upper and lower bound on regular housekeepers' weekly shifts (R11). |
| **Time entry** | Actual start/stop recorded by a housekeeper for her cottage on a date. |
| **Hours** | Recorded time (time entries). The planned estimate of a task (R4) is not hours. |
| **Time correction** | A change to recorded time by a manager or admin, or by a republish that moved the task (R25, R27c). |
| **Headcount** | Regular and reserve housekeepers available on a date, counted separately — derived from Housekeeper + Availability (R10); input to day planning (R10a, R10b). |
| **Regular housekeeper** | A housekeeper who is not a reserve. |
| **Reserve housekeeper** | Called only for a task that cannot wait (R10b). |
| **Reserve call** | An assignment to a reserve housekeeper; the manager confirms it (R10b). |
| **Workday start** | Time housekeepers start work; the start of a deferred task's window (R5c). |
| **Deferral** | Cleaning a task on a later day than its departure (R5c). |
| **Shortfall** | A task that cannot be staffed before its deadline — reported, never dropped (R10a). |
| **Week schedule** | `WeekSchedule`: the week plan (tasks per day, shortfall, carry-over) plus who cleans each task (ADR 0004, step 2: R9, R9a, R11, R12). |
| **Carry-over** | A task still waiting after the planning week; it moves into the next week's planning (R5g). |
| **Weekend alternative** | A weekday on which a free reserve could have cleaned a task that was deferred onto Saturday or Sunday. The manager chooses; the plan is unchanged (R5h). |
| **Draft** | The version of a week's schedule that managers and admins edit. Housekeepers never see it (R27). |
| **Published version** | The version of a week's schedule that housekeepers see. Only the last one counts (R27). |
| **Manual move** | A housekeeper fixed to a cottage on a date by a manager or admin (R28). |
| **Move conflict** | A manual move that no longer fits; it is listed until someone resolves it (R28a). |
| **User** | An account that can sign in, with exactly one role (R23). Not the same as a housekeeper (a team member). |
| **Invite** | A single-use link that creates a user with a fixed role (R22, R22a). |
| **Access log** | Who changed whose access, and when (R24). |

---

## 3. Entities

```
Cottage
  number: int                 # 1..15, 13 does not exist
  type: STABLE | PREMIUM
  schedulable: boolean
  note?: string

Booking
  externalRef: string         # PMS booking reference
  cottageNumber: int
  arrivalDate: date
  departureDate: date
  checkoutTime?: time         # overrides SchedulingConfig.defaultCheckoutTime (10:00), e.g. 11:00
  checkinTime?: time          # overrides SchedulingConfig.defaultCheckinTime (16:00)
  status: CONFIRMED | CHECKED_OUT | CANCELLED

TimeOverride                  # R5a: set by the manager in the app, survives CSV re-imports
  bookingRef                  # Booking.externalRef
  kind: LATE_CHECKOUT | EARLY_CHECKIN
  time: time
  setBy, setAt                # storage metadata only — kept by the adapter, not passed into the domain

Housekeeper
  id
  displayName
  stableFirst: boolean        # R7a, set by the manager
  reserve: boolean            # R10b, set by the manager; both flags on one housekeeper → invalid input
  active: boolean

Availability                  # R10: required for every active housekeeper on every day of the planning
                              # week, reserves included; who entered it is not a domain concern (§8 backlog)
  housekeeperId
  date
  available: boolean          # days off, holidays, sickness

CleaningTask                  # derived from bookings, never entered manually
  bookingRef                  # Booking.externalRef of the departing booking (lowest among duplicates, R1)
  cottageNumber
  cottageType: STABLE | PREMIUM # R4: the cottage's type; R7a chooses by it
  kind: DEPARTURE
  departureDate               # when the guest leaves
  plannedDate                 # when it is cleaned (= departureDate, or later if deferred, R5c)
  deferred: boolean           # ⇔ plannedDate > departureDate (invariant 15)
  estimatedMinutes: int
  requiredCrewSize: 1 | 2     # R6: always 1; only R8 raises it
  earliestStart: datetime     # local wall-clock YYYY-MM-DDTHH:MM: departure date + checkout time (incl. late checkout)
  deadline?: datetime         # local wall-clock: next arrival into this cottage + check-in time (incl. early check-in);
                              # empty if no next arrival is known
  tight: boolean              # R5: deadline exists and (deadline − windowStart − estimatedMinutes) ≤ 0
  atRisk: boolean             # R5b: deadline exists and (deadline − windowStart) < estimatedMinutes
                              # windowStart = earliestStart, or plannedDate + workdayStart if deferred (R5c)

SchedulingConfig              # passed into the domain, never hard-coded there
  estimatedMinutes: { STABLE: int, PREMIUM: int }   # R4, planning values (upper bound)
  defaultCheckoutTime: time   # R5
  defaultCheckinTime: time    # R5
  workdayStart: time          # R5c: housekeepers start work; start of a deferred task's window

Headcount                     # R10a: input to day planning, one entry for every day of the planning week;
                              # derived from Housekeeper + Availability by R10
  date
  regular: int >= 0           # regular housekeepers available that day
  reserve: int >= 0           # reserve housekeepers available that day (R10b)

WeekPlan                      # output of day planning (ADR 0004, step 1: R5c–R5g, R10a, R10b)
  tasks: [CleaningTask]       # staffed, plannedDate within the week
  days: [{ date, needed, regular, reserve, reserveCalls }]
                              # needed = Σ requiredCrewSize of that day's candidates;
                              # on Sat/Sun only those that cannot wait until Monday (R5f)
                              # reserveCalls = tasks staffed by a reserve that day (R10b)
  shortfall: [{ task, reason: NO_STAFF | DEADLINE_PASSED | WEEKLY_LIMIT, lastPossibleDate? }]
                              # lastPossibleDate (NO_STAFF): last day the task could still have been cleaned
                              # WEEKLY_LIMIT (R9a): found when people are assigned — a 7th shift would staff it
  carriedOver: [CleaningTask] # still waiting after the week's last day → input to the next week (R5g)

WeekSchedule                  # output of scheduleWeek (ADR 0004, step 2: R9, R9a, R11, R12) = WeekPlan +
  assignments: [Assignment]   # who cleans each staffed task; WEEKLY_LIMIT tasks (R9a) leave `tasks` for `shortfall`

Assignment
  task: CleaningTask          # the staffed task, as in shortfall entries
  housekeeperIds: [id]        # crew
  manualOverride: boolean     # R8, not built yet: e.g. manager added a 2nd person because it's very dirty
  needsReserveCall: boolean   # R10b: ⇔ the crew includes a reserve (day-planning call or R9a fallback);
                              # the manager confirms the call
  weekendAlternative?:        # R5h: only on a task deferred onto Saturday or Sunday
    { date, housekeeperIds }  # the earliest weekday a reserve was free, and that reserve (requiredCrewSize ids)

TimeEntry                     # R13–R15, not built yet (TURN-32)
  housekeeperId
  workDate: date              # Europe/London date of the start (R13)
  cottageNumber: int          # follows the housekeeper's task when a republish moves it (R27c)
  startedAt: datetime (UTC)
  stoppedAt?: datetime (UTC)
```

A time entry has no reference to an assignment: every publication creates new assignments, and recorded time must outlive
them. A housekeeper has at most one task per day (R9), so housekeeper and work date are enough to find the task.

Entities of access and publishing. None is built yet. Planning will take only two of these as input: the manual moves (R28) and
the published schedule of days that have passed (R27a):

```
User                          # R18, R23
  loginName                   # unique
  displayName                 # the real person: shared logins are not supported (R23)
  role: HOUSEKEEPER | MANAGER | ADMIN
  housekeeperId?              # required for the role HOUSEKEEPER, unique
  active: boolean

Invite                        # R22, R22a
  recipientName               # "to whom" in the access log, before the user exists
  role
  housekeeperId?              # required for the role HOUSEKEEPER
  createdBy, createdAt, expiresAt
  usedAt?, cancelledAt?

PasswordReset                 # R22b
  userId
  createdBy, createdAt, expiresAt
  usedAt?

AccessLogEntry                # R24
  at
  actor?                      # empty only for the command that invites the first admin
  kind                        # invite sent / accepted / cancelled, reset created / used, role changed, activated, deactivated
  to                          # the user, or the invite's recipient
  oldRole?, newRole?

Colleague toggle              # R19a: per housekeeper, default off; storage only, not a planning input

ManualMove                    # R28: input to planning; setBy / setAt are storage metadata only, as for TimeOverride
  housekeeperId, date         # at most one move per housekeeper and date
  cottageNumber, departureDate # the task (at most one per cottage and departure date, invariant 11)
  setBy, setAt

ScheduleVersion               # R27: one draft per week, and every published version
  weekStart
  status: DRAFT | PUBLISHED
  schedule: WeekSchedule
  publishedBy?, publishedAt?

TimeCorrection                # R25, R25a, R27c (TURN-32)
  timeEntry
  by, at, reason              # reason is never empty
  old, new                    # start, stop and cottage; old is empty when a missing entry is added
```

### Reference data (seed)

| Cottages | Type | Schedulable |
|---|---|---|
| 1–10 | STABLE | yes |
| 11, 12, 15 | PREMIUM | yes |
| 14 | STABLE* | **no** — staff accommodation |
| 13 | — | does not exist |

\* type of cottage 14 to be confirmed; irrelevant while it is not schedulable.

| SchedulingConfig (seed) | Value |
|---|---|
| `estimatedMinutes.STABLE` | 270 (4.5 h — upper bound of 4–4.5 h) |
| `estimatedMinutes.PREMIUM` | 300 (5 h) |
| `defaultCheckoutTime` | 10:00 |
| `defaultCheckinTime` | 16:00 |
| `workdayStart` | 10:00 |

---

## 4. Business rules

### Cleaning demand
- **R1. One task per departure.** A `CleaningTask` is created for every booking whose `departureDate` falls in the planning week
  and whose status is not `CANCELLED`.
  - The **planning week** is 7 consecutive days starting on a given date (start and start + 6 inclusive); it is not tied to a weekday.
  - A booking with `departureDate <= arrivalDate` is **invalid** and is skipped.
  - Several bookings for the same cottage with the same `departureDate` produce **one** task.
    Among duplicates the booking with the **lowest `externalRef`** is kept (plain string order); it becomes the
    task's `bookingRef`, independent of input order.
- **R2. No clean without a departure.** Empty cottages (no departure that day) are **not** cleaned. Occupied cottages (stayovers) are **not** cleaned either.
- **R3. Non-schedulable cottages.** Non-schedulable cottages never produce tasks, even if a booking exists.
- **R4. Estimated effort.** Estimated effort: `STABLE` ≈ 4–4.5 h, `PREMIUM` ≈ 5 h. Planning uses the upper bound — every task gets
  `estimatedMinutes` from `SchedulingConfig.estimatedMinutes` by cottage type (seed: 270 / 300). Configurable, never hard-coded.
- **R5. Time window.** A task cannot start before the guest's checkout time and must be finished before the **next** guest's check-in.
  - `earliestStart = departureDate + (booking.checkoutTime ?? defaultCheckoutTime)` (default 10:00; 11:00 or other times per booking).
  - `deadline = next arrival date + (that booking's checkinTime ?? defaultCheckinTime)` (default 16:00). The **next arrival** is the
    earliest non-cancelled, valid booking for the same cottage with `arrivalDate >= departureDate`. If several arrive that day,
    the earliest check-in counts. No next arrival known → **no deadline**.
  - **Precedence** for check-out and check-in times (highest first): manager override (R5a, `TimeOverride`)
    → booking `checkoutTime` / `checkinTime` → `SchedulingConfig` default.
  - When several bookings collapse into one task (R1), the **latest** checkout time counts.
  - A task is **tight** when it has a deadline and `deadline − earliestStart − estimatedMinutes ≤ 0`. A task without a deadline is never tight.
    ⚠ Premium with an 11:00 checkout and a same-day arrival has zero slack (11:00 + 300 min = 16:00) → tight.
  - Times in the domain are **local wall-clock** (date + `HH:MM`), with no time zones; adapters convert to/from UTC (R15).
  - **Input coverage:** the bookings passed in must cover at least the planning week **plus the following days up to each
    cottage's next arrival**. If a next arrival is missing from the input, the task gets no deadline: it is never tight and
    can always wait. The bookings alone don't show that something is missing; R17 checks the export's dates instead.
- **R5a. Late checkout / early check-in.** The manager can set a late checkout or an early check-in on a booking in the app. These overrides change `earliestStart` / `deadline`, are stored separately from imported data, and survive CSV re-imports.
  - Overrides are a **pure input** to the domain (`bookingRef`, `kind`, `time`); storing them, `setBy` / `setAt` and
    surviving re-imports (invariant 10) are the adapter's job.
  - A `LATE_CHECKOUT` replaces the checkout time of the booking that **departs**; an `EARLY_CHECKIN` replaces the check-in
    time of the booking that **arrives**. Both may be set on the same booking — they act on different ends of the stay.
  - The override **always wins** over the booking time and the default, even when it points the "wrong" way
    (e.g. a `LATE_CHECKOUT` earlier than the booking's checkout).
  - The effective time is resolved **per booking first** (`override ?? booking time ?? default`), then the R5 rules apply:
    among collapsed departures (R1, invariant 11) the **latest** checkout counts, among same-day arrivals the **earliest**
    check-in counts. So an override on any of the collapsed bookings counts, but an override earlier than another collapsed
    booking's checkout does not pull `earliestStart` forward.
  - An override whose booking is unknown, cancelled or invalid is **ignored** (such a booking neither departs nor arrives, R1).
    A `LATE_CHECKOUT` on a booking that produces no task in the planning week is ignored. An `EARLY_CHECKIN` counts
    whenever its booking is the next arrival for a task in the week, even if that booking departs outside the week.
    The domain does not report ignored overrides (see §8 backlog).
  - Storage keeps at most one override per `(bookingRef, kind)` — setting a new one replaces the old. If duplicates still
    reach the domain, it resolves them conservatively and deterministically: the **latest** `LATE_CHECKOUT` and the
    **earliest** `EARLY_CHECKIN` win. The order of the overrides never changes the result.
- **R5b. At risk.** A task is **at risk** when it has a deadline and its window is shorter than the estimate:
  `deadline − earliestStart < estimatedMinutes` — one person cannot finish it in time. This holds whatever shortened the
  window (override, booking time or default). A task without a deadline is never at risk.
  - Zero slack (window = estimate) is **tight** but not at risk. Every at-risk task is also tight.
  - A **negative window** (e.g. late checkout 15:00 and the next guest's early check-in 12:00 the same day) keeps the task
    with its true times; it is at risk and tight. An at-risk task is **never silently dropped**.
  - A crew of 2 for an at-risk task is set by the manager (R8); planning does not raise it.

### Deferral
- **R5c. Deferral.** Tasks are planned day by day through the planning week. A day's **candidates** are the tasks
  departing that day plus every task still waiting from earlier days (deferred, or carried over, R5g). They are
  staffed in priority order (R5d) while housekeepers are free; a task takes `requiredCrewSize` of the day's headcount (R10a).
  A candidate that is not staffed:
  - is **deferred** to the next day if it can still be finished there: it has no deadline, or
    `next day + workdayStart + estimatedMinutes ≤ deadline`. The arrival day itself counts when the clean fits before
    check-in (seed: stable 10:00 + 270 = 14:30, premium 15:00, both ≤ 16:00);
  - otherwise goes to the **shortfall** report (R10a) with reason `NO_STAFF`.
  - Deferral **chains**: a task waits until the first day a housekeeper is free for it; a task without a deadline
    waits as long as it takes. A task with a same-day arrival can never be deferred.
  - On the departure day no deadline check applies: the task is staffed if a housekeeper is free, even when its
    window is shorter than the estimate (it is at risk, R5b).
  - Deferral never changes `departureDate` or `earliestStart`. A task cleaned later gets `plannedDate` = that day and
    `deferred = true`. Its `tight` / `atRisk` are recalculated with the window starting at `plannedDate + workdayStart`.
    By the deferral condition a deferred task is **never at risk**; with zero slack it is tight.
  - So a task is deferred only when its departure day had no housekeeper left for it (R5d) or was a weekend day it
    could wait through (R5f), and only while it can still be finished before the next arrival.
- **R5d. Priority.** A day's candidates are ordered in two groups: first the tasks that **cannot be deferred** to the
  next day (R5c), then the tasks that can. Within each group by **deadline, earliest first**, tasks without a deadline
  last; ties by **cottage number, lowest first**, then by departure date. The same order decides who is staffed and
  who waits:
  - a task with a same-day arrival is staffed before any task that can wait (it cannot be deferred);
  - a task that can wait never takes a housekeeper from a task that cannot, even when its deadline is earlier
    (stable and premium estimates differ);
  - on a short day the tasks that can wait longest move: no deadline first, then the latest deadline; on a tie the
    higher cottage number moves;
  - when even the tasks that cannot wait don't all fit, the ones with the latest deadline go to shortfall.
  Example: one housekeeper on Monday; cottage 3 (stable) and 11 (premium) depart Monday, next arrivals Tuesday 14:35
  and 14:50. 3 fits on Tuesday (10:00 + 270 = 14:30 ≤ 14:35), 11 does not (10:00 + 300 = 15:00 > 14:50) → 11 is
  cleaned on Monday, 3 is deferred to Tuesday, no shortfall.
- **R5e. Deferred tasks on the new day.** Deferred tasks compete with that day's own tasks in the same order (R5d) — no separate
  queue. A deferred task does not jump ahead of a task with an earlier deadline in its group.
  Example: Monday's cottage 3 (next arrival Wednesday 16:00) is deferred to Tuesday. On Tuesday it competes for the last
  housekeeper with cottage 6, which departs Tuesday and has an arrival Tuesday 16:00 → 6 is staffed; 3 moves to
  Wednesday (10:00 + 270 = 14:30 ≤ 16:00).
- **R5f. Weekend.** Saturday and Sunday are days off (by calendar weekday, wherever the planning week starts).
  On a weekend day a candidate is staffed only if it **cannot wait until Monday**: it has a deadline and
  `following Monday + workdayStart + estimatedMinutes > deadline`. Such a task is cleaned as early as possible —
  on its departure day if a housekeeper is free, otherwise on the next day it still fits before the deadline; if
  none → shortfall. Every other weekend candidate is deferred to Monday, even if housekeepers are free, and competes
  there by R5d. Who works the weekend is decided by the rotation (R12).
  On a Saturday or Sunday, **staff needed** (R10a) counts only the candidates that cannot wait until Monday; tasks
  deferred to Monday by this rule are not needed that day.
  Examples:
  - Sunday departures from 2, 4, 7, 8; only 7 has an arrival on Sunday 16:00 → only 7 is cleaned on Sunday;
    2, 4 and 8 move to Monday. With one housekeeper on Sunday: needed 1, available 1, no shortage.
  - Cottage 5 out Saturday, in Sunday 16:00: a free housekeeper on Saturday → Saturday; nobody free on Saturday →
    Sunday (10:00 + 270 = 14:30 ≤ 16:00); nobody on Sunday either → shortfall.
- **R5g. Carry-over.** A task still waiting after the planning week's last day is **not** a shortfall: it is returned
  in `carriedOver` (`deferred = true`, `plannedDate` = the next week's first day = week start + 7, `tight` / `atRisk`
  recalculated for that day as for any deferred task, R5c) — only if it still fits there; otherwise it is a shortfall.
  Planning accepts the previous week's `carriedOver` as input; carried tasks are
  candidates from the week's first day and ordered by R5d with the others. A carried task that can no longer be
  finished on the week's first day (`start + workdayStart + estimatedMinutes > deadline`) goes to shortfall with reason
  `DEADLINE_PASSED`. `DEADLINE_PASSED` shortfalls are listed by deadline, earliest first; ties by lowest cottage
  number, then departure date. A carried task must have departed before the week starts, and two carried tasks for
  the same cottage and departure date are not allowed (invariant 11); otherwise the input is invalid.
- **R5h. Weekend alternative.** The plan stays as it is: a task that can wait may still be deferred onto Saturday or
  Sunday (R5c, R5f). But when a task that was **deferred** is planned on a Saturday or Sunday, and a reserve
  housekeeper was **free** on a weekday from its departure date up to the day before its planned date (within the
  planning week), the task is marked with a **weekend alternative**: the **earliest** such weekday (departure day
  first) and that reserve.
  - **Free** means: active, available that day, not assigned that day, and fewer than 6 shifts this week, counting
    alternatives already offered as shifts (R9a). Among several free reserves the one with the fewest shifts this week
    (offers included) is offered; ties by lowest id (as in R10b).
  - **Only weekend deferrals.** A task deferred onto a weekday, or cleaned on its departure day, never gets one.
  - **The alternatives fit together.** Weekend tasks are taken in planned-date order, then R5d order; a reserve is
    offered at most once per weekday. So the manager can accept every alternative and R9 and R9a still hold.
  - **A suggestion, not a reserve call.** R10b and invariant 17 apply to the schedule, which does not change. The
    manager chooses in the UI later (§8 backlog).
  Example (week Mon 7 – Sun 13 Dec 2026): Friday 11 has 6 departures and 5 regulars; five of the cottages have
  arrivals that day. Cottage 12's next guest arrives Saturday 12 at 16:00. It fits on Saturday
  (10:00 + 300 = 15:00 ≤ 16:00) but cannot wait until Monday, so it is deferred to Saturday. Reserve R was free on
  Friday → alternative "Friday 11, R".

### Crew
- **R6. Default crew size.** Default crew size is 1 (one housekeeper — one cottage), for stable **and** premium. Every task gets
  `requiredCrewSize = 1`; only R8 may raise it.
- **R7. Any housekeeper, any cottage.** A housekeeper cleans any cottage alone, stable or premium (crew of 1, R6).
  There is no pair-only rule.
- **R7a. Stable first.** Applies after the day's tasks are decided (R5d, R5c, R10b) and after R11 has decided **who**
  works today. R7a only decides **which cottage** each working housekeeper cleans: first among the tasks staffed by
  regular places that day, then by a swap with a reserve (below). `stableFirst` never makes a housekeeper skip a
  shift, and never changes which tasks are staffed, deferred or in shortfall (invariant 18).
  - **Stable order:** latest deadline first — a task with no deadline counts as latest, so a task with no arrival today
    always comes before one with an arrival today; on a tie, lowest cottage number first, then earliest departure
    date (as in R5d).
  - **`stableFirst` housekeepers come first.** A working housekeeper with `stableFirst` **always** gets a stable task —
    the first one left in stable order — unless more `stableFirst` housekeepers work than there are stable tasks. Then
    the ones with the **fewest shifts this week** (before today; ties by lowest id) go without and take premium
    tasks. The others choose in the order **most shifts this week first** (the most tired gets the calmest), ties by
    lowest id.
  - **Other working regulars.** Premium tasks, in R5d order, each go to the one who has had the **fewest premium tasks
    this week** (before today); ties by lowest id. Then the remaining stable tasks, in R5d order, go to the rest by
    lowest id.
  - **Leftover premium.** `stableFirst` housekeepers without a stable task take the premium tasks the others did not,
    in R5d order — fewest shifts this week first, ties by lowest id.
  - **Before a reserve.** If a `stableFirst` regular then has a premium task while a reserve cleans a stable task that
    day, they swap — only when **both** tasks cannot wait (R5c), so the reserve still cleans only a task that cannot
    wait (R10b). Several pairs: the `stableFirst` housekeepers in the order they took premium, the reserves' stable
    tasks in stable order. The swap changes only who cleans which cottage; `needsReserveCall` follows the crew and the
    day's `reserveCalls` stays the same.
  Examples (cottages 1–10 stable; 11, 12, 15 premium):
  - Monday: departures 11, 12, 15, all with arrivals today, no stable departures. The `stableFirst` housekeeper and two
    other regulars work → the two others take 11 and 12, she takes 15. The reserve is not called.
  - Monday: departures 3 (stable) and 11 (premium). The `stableFirst` housekeeper and one other regular work → she gets
    3, the other gets 11.
  - Monday: departures 3 (stable, arrival today), 5 (stable, no arrival today) and 11 (premium, arrival today). The
    `stableFirst` housekeeper and one other regular work → 5 is deferred to Tuesday (R5d), she gets 3, the other gets 11.
    The reserve is not called.
  - Week from Monday: the `stableFirst` housekeeper is unavailable Monday and Tuesday; regular B works both days.
    Wednesday only cottage 11 (premium) departs, both are available, no other departures that week → R11 picks her
    (0 shifts vs 2), so she cleans 11. Her flag does not hand the shift to B.
  - Monday: stable 4 (next arrival Wednesday), 6 (no next arrival known) and 8 (next arrival Thursday) depart; the
    `stableFirst` housekeeper and two others work → she gets 6 (no deadline counts as latest).
  - Premium fairness: A and B, no flags. Monday 3 (stable) and 11 (premium) depart, Tuesday 4 and 12, all with
    arrivals that day → Monday A gets 11 (both 0 premium, lowest id), B gets 3; Tuesday B gets 12 (0 premium vs
    A's 1), A gets 4.
  - Several `stableFirst`: S1 (2 shifts so far) and S2 (1 shift) work; one stable and one premium task today → S2
    (fewest shifts) takes the premium task, S1 gets the stable one.
  - Before a reserve: Monday, S (`stableFirst`) is the only regular, reserve R is available. Cottage 11 has an early
    check-in today at 15:30 (10:00 + 300 = 15:00 ≤ 15:30), cottage 3 an arrival today at 16:00; neither can wait.
    By R5d, 11 (15:30) takes S's regular place and 3 needs the reserve → they swap: S cleans 3, R cleans 11, and R's
    call still needs confirming.
- **R8. Manual crew of 2.** The manager can manually raise any task's crew to 2 (e.g. very dirty) — this is a `manualOverride` and is preserved when the schedule is regenerated.

### Capacity
- **R9. One clean per housekeeper per day.** A housekeeper takes at most **one** cleaning task per day. This follows from R4 + R5: the earliest start is 10:00, one clean takes ≥ 4 h, so a second clean could not finish by 16:00.
- **R9a. Weekly rest.** A housekeeper — regular or reserve — works at most **6 shifts** in the planning week (at least
  one day off). The limit is checked when people are assigned (ADR 0004, step 2), not when days are planned.
  - A regular place left unfilled by the limit (R11) goes to an available reserve under the limit (R10b), if the task
    **cannot wait**; the day's reserve calls, from day planning and from this fallback, are made in R5d order. Only if
    there is none, the task goes to the shortfall with reason `WEEKLY_LIMIT` — distinct from `NO_STAFF`, so the
    manager sees that a 7th shift would solve it. When a day has fewer places than tasks, the tasks last in R5d order
    lose the places.
  - The limit applies to reserve calls from day planning (R10b) too: the reserve is chosen among the available reserves
    under the limit; if every one of them already has 6 shifts, the task goes to the shortfall with reason
    `WEEKLY_LIMIT`.
  - Why a task that could wait never reaches `WEEKLY_LIMIT` in practice: when the planning week starts on Monday,
    nobody can have 6 shifts before Sunday (6 shifts need 6 working days). On Sunday only tasks that cannot wait until
    Monday are planned (R5f); everything else carries over (R5g). So `WEEKLY_LIMIT` can only happen on Sunday, for a
    task that cannot wait. In a week that does not start on Monday a task that could wait might reach it; the manager
    UI will not allow such weeks (§8 backlog).
  - The limit applies to manual moves too (R28), until TURN-37 lets a manager allow a 7th shift explicitly.
  Example: week from Monday; A is the only regular, available every day, no reserve. Cottages 1–5 depart Monday to
  Friday and 6 on Saturday, each with an arrival the same day → A cleans one per day (6 shifts). Sunday cottage 7
  departs with an arrival Sunday 16:00 → `WEEKLY_LIMIT` shortfall.
- **R10. Unavailable days.** A housekeeper is never scheduled on a day they are unavailable.
  - Planning takes the housekeepers and their availability for every day of the planning week. Who entered it
    (manager or housekeeper) is not the domain's concern.
  - Missing availability for an **active** housekeeper on any day of the week makes the input **invalid**: it is
    rejected with the list of housekeepers and dates affected. A missing entry is never treated as available or
    unavailable. Inactive housekeepers are not counted and need no availability.
  - Two entries for the same housekeeper and date, an entry for an unknown housekeeper id, two housekeepers with
    the same id, or a housekeeper with both `stableFirst` and `reserve` make the input **invalid** too; the error
    lists them. Entries for dates outside the planning week are ignored.
  - The headcount (R10a) is derived from it: `regular` / `reserve` = active housekeepers without / with `reserve`
    available that day.
  Examples (week from Mon 30 Nov 2026; A and B regular, R reserve):
  - A has no entry for Tue 1 Dec → invalid input "A: 2026-12-01". With every entry present and all three available
    on Monday → Monday's headcount is `{ regular: 2, reserve: 1 }`.
  - B has two entries for Wed 2 Dec and there is an entry for unknown id X on Thu 3 Dec → invalid input listing
    "B: 2026-12-02 (twice)" and "X: unknown housekeeper". An entry for A on Mon 7 Dec (next week) is ignored.
  - Two housekeepers with id A → invalid input "A: duplicate housekeeper id".
- **R10a. Shortfall.** Planning takes a **headcount** for every day of the planning week (housekeepers available,
  integer ≥ 0). A missing day, or a negative or non-integer count, makes the input **invalid**: it is rejected
  with the list of affected dates, never treated as 0. A day given twice is invalid too; dates outside the week are
  ignored. A task in `tasks` that departs outside the planning week makes the input invalid instead of being dropped.
  This check applies to `tasks` only: tasks carried over from the previous week (R5g) are a separate input and are
  expected to have departed before the week starts. (Deriving headcount from `Housekeeper` + `Availability` belongs to R10.)
  **Staff needed on a day** = Σ `requiredCrewSize` of that day's candidates (R5c). Weekend counting: see R5f.
  If staff needed > staff available, the schedule is still produced, and every task that can be neither staffed nor
  deferred is listed in the **shortfall** report — never silently dropped.
  The headcount gives `regular` and `reserve` separately for each day (R10b); the checks above apply to both numbers.
  A day entry without one of the two numbers is invalid too — a missing `reserve` is never treated as 0.
- **R10b. Reserve.** A housekeeper with `reserve` is used only for a task that **cannot be deferred** (R5c), and only
  after all available regular housekeepers under the weekly limit (R9a) have a task. A task that can wait is deferred
  instead of calling the reserve. If no reserve is available either, the task goes to the shortfall (R10a).
  - Order each day: regular housekeepers by R5d priority → defer what can wait → reserve for what cannot wait →
    shortfall.
  - Weekends follow the same rule (R5f): a reserve is called only for a task that cannot wait.
  - With two or more reserves available, the one with the **fewest shifts this week** is called; ties by lowest id.
  - Reserve availability is an input per day like any housekeeper's. An assignment is marked `needsReserveCall` ⇔
    its crew includes a reserve — a call from day planning or the R9a fallback — so the manager confirms it.
  - A weekend alternative (R5h) is a suggestion, not a reserve call.
  Examples:
  - Monday: 5 regulars work, 6 departures; cottage 2 has no arrival today, the other five have arrivals today → five
    cottages get regulars, cottage 2 is deferred to Tuesday. The reserve is not called.
  - Same, but all 6 cottages have arrivals today → five get regulars, the sixth gets the reserve. If no reserve is
    available → shortfall.

### Fairness
- **R11. Even distribution.** R11 decides **which regular housekeepers work** on each day of the planning week; reserves
  are excluded (R10b). Contract hours are ignored in v1 — every shift counts the same. Each day's number of regular
  places is already fixed by day planning (ADR 0004), so this is a balanced-assignment problem over the whole week:
  1. **Bounds.** First maximise the number of staffed regular places, then find the smallest **spread** `U − L`:
     bounds `L ≤ U` such that every regular works at least `min(L, their place days)` and at most `min(U, 6)`
     shifts (R9a), and no day gets more than its count of regular places. A regular's **place days** are the days
     they are available that have at least one regular place — a day with no work never lowers `L` for the team.
     If several bounds have the same smallest spread, the one with the **largest `L`** is used.
  2. **Build.** Fill the week day by day. On each day candidates are tried in priority order: **fewest shifts so
     far** this week, then **longest since their last shift** (no shift yet this week counts as longest), then
     **lowest id**. A candidate is accepted only if the rest of the week can still reach the staffed count and the
     bounds from step 1 (max-flow feasibility check). The result is deterministic and optimal.
  - Saturday and Sunday are part of the same week (R12).
  - A regular place left unfilled because of the 6-shift limit is handled by R9a (reserve if the task cannot wait,
    otherwise `WEEKLY_LIMIT`). In a week starting on Monday this can only happen on Sunday.
  Example: A and B are both available Monday and only A is available Tuesday; cottage 3 departs Monday and cottage 5
  Tuesday, each needing one regular; no other departures that week. Fewest-shifts-first alone would give Monday to A
  (lowest id) and leave Tuesday to A as well → 2 vs 0. R11 gives Monday to B and Tuesday to A → 1 vs 1.
- **R12. Weekend rotation.** A weekend day staffs only tasks that cannot wait until Monday (R5f). Who works it is
  decided by R11 within the same week, like any other day — the regular with the fewest shifts this week comes first.
  Reserves are excluded (R10b). No history across weeks in v1.
  Example: Sunday cottage 7 departs with an arrival Sunday 16:00; A has 4 shifts this week and B has 3, both are
  available and the R11 bounds allow either → B works Sunday.

### Time tracking
- **R13. Own assignment, today only.** A housekeeper can only start a time entry for their own assignment on the current date.
- **R14. One open time entry.** Only one open time entry per housekeeper at a time.
- **R15. UTC storage.** Times are stored in UTC and displayed in Europe/London — durations must be correct across BST ↔ GMT changes.

### Booking import
- **R16. Re-import by booking ref.** A new import is compared with the previous one by the full `externalRef` (RezLynx
  `BookRef`, suffix included: `/1` and `/2` are different bookings). It identifies the booking across imports (ADR 0007).
  Every booking that is not `CANCELLED` in at least one of the imports lands in exactly one list:
  - **unchanged** — in both, with the same arrival, departure and cottage;
  - **changed** — in both, with other dates (arrival, departure or both), another cottage, or both; each kind of change is
    marked separately, and the booking is given as it was and as it is now;
  - **added** — only in the new import;
  - **cancelled** — only in the previous import, although the new export's range lists its stay (R17: at least one night in
    the range, `arrivalDate < to` and `departureDate > from`);
  - **not covered** — only in the previous import, and the new export's range does not list its stay: it is missing for that
    reason alone, so it is not reported as cancelled.
  - The range is an input: the two dates the **new** export was made with (R17). The previous export's dates don't matter.
  - A booking with status `CANCELLED` counts as absent, in either import (as in R1). Status and check-out / check-in times
    are not compared: the export has none.
  - The same ref twice in one import, or a range without a night (`to` is not after `from`), makes the input **invalid**.
  - Each list is ordered by `externalRef` (plain string order), whatever the input order.
  - **Overrides are not touched.** The comparison neither takes nor returns them. They stay with their `bookingRef`, so they
    still act after a date change or a cottage move (R5a). A stay whose new dates the range no longer lists looks cancelled:
    it was moved away, or a guest in house at `from` now leaves on `from`. So a re-import never deletes an override, not
    even for a cancelled booking.
  Example (new export from 1 to 31 Dec 2026): the previous import has A/1 (cottage 3, 4–7 Dec), B/1 (cottage 5, 28 Nov –
  2 Dec) and C/1 (cottage 6, 27 Nov – 1 Dec). The new one has A/1 in cottage 4, 4–8 Dec, and D/1 → A/1 changed (dates and
  cottage), B/1 cancelled (its night of 1 Dec is in the range), C/1 not covered (it leaves on `from`), D/1 added.
- **R17. Export range.** The manager enters the two dates chosen in RezLynx, `from` and `to`. They are an input: the export
  does not state them, and the dates in the file don't show them (a quiet week looks the same as a short export).
  - **Listed.** The export lists a booking when it has at least one night in the range: `arrivalDate < to` and
    `departureDate > from`. So a guest leaving on `from` and a guest arriving on `to` are **not** listed (§8).
  - **Starts too late:** `from` is after week start − 1. Every guest who departs from week start up to and including `from`
    is then not listed, so their cleanings are missing.
  - **Ends too early:** `to` is before week start + 8. The next arrivals are then not all known up to week start + 7, the
    first day after the week, so a clean may be planned too late.
    - Why that day: it is the latest day this week's planning can move a clean to (R5f, R5g). An arrival that day with an
      early check-in (R5a) cannot wait for it. An arrival on a later day always can, so if it is missing, only the order
      among the tasks that can wait may change (R5d, R7a).
    - This holds for a planning week that starts on Monday, and for estimates that fit between `workdayStart` and midnight.
  - **Contradicted `from`:** a booking has `departureDate <= from`, so the export can't have been made with that date. The
    one with the earliest departure is reported; ties by lowest `externalRef`.
  - **Contradicted `to`:** a booking has `arrivalDate >= to`. The one with the latest arrival is reported; ties by lowest
    `externalRef`.
  - A booking without a cottage (R29) counts for both: it is in the export, so its dates prove a wrong `from` or `to` as well.
  - The four findings are independent of each other. They are **warnings**: the input is never rejected for them, and the
    schedule does not change.
  - **Not detected:** a `from` entered too early, a `to` entered too late, or another report type with good dates (§8).
  Example: the week 28 Dec 2026 – 3 Jan 2027 needs `from` = 27 Dec or earlier and `to` = 5 Jan or later. With `from` =
  28 Dec, the departures on Mon 28 Dec are missing (with 30 Dec, those on 28, 29 and 30 Dec). With `to` = 4 Jan, the
  arrivals on Mon 4 Jan are missing.
- **R29. No cottage yet.** A booking that has no cottage in the PMS yet (an empty `RoomID`, §8) does not stop the import. It is
  left out of the imported bookings, so it gets no task, and the rest is planned as usual.
  - **Warning.** Each such booking gives one warning with its `externalRef`, arrival, departure and `RoomType`, in file order,
    before the importer's other warnings. The manager allocates a cottage in the PMS and imports again.
  - **Only an empty value.** Any other `RoomID` that is not a number still rejects the import, and an unknown cottage still
    gives its own warning (§8).
  - **Its other values are still checked.** A date that can't be read, a departure not after the arrival, or a duplicate
    `BookRef` rejects the import, as for any booking. Its dates also count in the check of the export's range (R17).
  - **Side effect on other cottages.** Nobody knows yet which cottage the guest will arrive in. Until it is allocated, that
    cottage's next arrival is missing (R5), so its clean may be planned too late.
  Example (week Mon 7 – Sun 13 Dec 2026): A/1 has cottage 3, 7–10 Dec; B/1 has no cottage, 8–11 Dec, `STABLE` → cottage 3 is
  cleaned on Thursday 10, nothing is planned for B/1, and one warning names B/1 with its dates and `STABLE`.

### Access
Agreed with the manager on 2026-12-26. Who may do what is in the matrix in §5.

- **R18. Signed in and permitted.** A request without a valid session gets **401**. A signed-in user without permission gets
  **403**. Both are checked before the input is validated.
  - Asking for another person's data without permission is 403 whether or not that data exists.
  - Public are only: signing in, accepting an invite (R22) and using a reset link (R22b).
- **R19. Own schedule.** A housekeeper sees her own schedule, as published (R27).
  - She gets the date, cottage, type, time window, the task's flags and the "updated" mark (R27d). Booking refs, the
    shortfall, and a reserve named in a weekend alternative (R5h) are not part of it.
- **R19a. Colleagues' schedules.** Each housekeeper has a toggle, off by default, set by a manager or admin. While it is on,
  she also sees her colleagues' published schedules, with their names. It never shows hours (R20).
- **R20. Own hours only.** A housekeeper sees only her own hours, whatever the toggle (R19a). Managers and admins see
  everyone's. Built in TURN-32.
- **R20a. Past weeks.** A housekeeper sees her own hours for past weeks too (timesheet). Analytics are TURN-48. Built in
  TURN-32.
- **R21. Settings.** Managers and admins change `SchedulingConfig`: the cleaning durations (R4), the default check-out and
  check-in times (R5) and the workday start (R5c). Check-out and workday start are separate settings, although both are
  10:00 today. A change affects only schedules generated afterwards.
- **R22. Invites.** Managers and admins invite users, for any role, admin included; there can be any number of admins. The role
  is fixed in the invite.
  - The app shows the invite as a link, once; the sender passes it on. No email is sent and no address is stored.
  - An unused invite can be cancelled by a manager or admin. A cancelled invite no longer works.
  - **One user per housekeeper.** An invite for a housekeeper who already has a user, active or not, can't be created (409).
    If two unused invites exist for the same housekeeper, only the first one accepted works. The other is refused (409) with
    a clear message that this housekeeper already has a user, not with a database error.
- **R22a. Single use, 7 days.** An invite works once, and only while `now < createdAt + 7 days`. Opening the link does not use
  it, because messaging apps open links to build previews; only submitting the form does.
- **R22b. Password reset.** A manager or admin creates a reset link for an existing user. It works once, and only while
  `now < createdAt + 24 hours`. As in R22a, only submitting the form uses it. Using it ends all of that user's sessions.
  - Why shorter than an invite: it opens an existing account with all its rights and is handed over at once, so a longer
    window only adds risk.
- **R23. Role change.** Managers and admins change the role of an existing user, and activate or deactivate users. A removed
  user is deactivated, not deleted, so the history keeps its names.
  - **Housekeeper link.** Changing a user to `HOUSEKEEPER` requires a link to a Housekeeper; otherwise it is refused and
    the role stays. The database guarantees the same: a user with that role can't be stored without the link.
  - **One role per user.** Someone who sometimes stands in for a manager gets a second, separate manager account in their
    own name. It is deactivated while it is not needed; each activation and deactivation is logged (R24).
  - **Shared logins are not supported.** The logs (R24, R25) must name the real person.
- **R23a. Immediate effect.** A role change applies from the user's next request, without signing in again. Deactivating a user
  ends all their sessions.
- **R23b. Last admin.** The last active admin can't be demoted or deactivated (409), not even when two requests arrive at the
  same time.
- **R23c. Open time entry.** Deactivating a housekeeper's user, or changing its role, is refused (409) while the housekeeper has
  an open time entry (R14), until a manager or admin closes the entry (R25). Built in TURN-32.
- **R24. Access log.** Logged are: an invite sent, accepted or cancelled; a reset link created or used; a role change; an
  activation or deactivation. Each entry stores who, to whom, old role → new role (where there is one) and when. The change
  and its entry are saved together or not at all. Managers and admins read the log.
- **R25. Time correction.** Only managers and admins correct recorded time. Each correction stores who, when, old value → new
  value and a reason, which can't be empty. Adding a missing entry (the housekeeper forgot to press Start) is a correction
  with an empty old value. Recorded time is never deleted. Built in TURN-32.
- **R25a. Visible correction.** The housekeeper sees that her time was corrected: old and new value, who, when and the reason.
  Built in TURN-32.
- **R26. Planning.** Managers and admins import bookings, set time overrides (R5a), enter availability (R10), and generate, edit
  and publish schedules (R27).
- **R26a. Reference data.** Managers and admins edit housekeepers (incl. `stableFirst` and `reserve`) and cottages.

### Publishing and manual moves
- **R27. Draft and published.** Managers and admins work on a **draft**. Housekeepers see only the last **published** version of
  a week, never the draft. A week can be edited and republished at any time, also mid-week.
- **R27a. Past days are frozen.** Republishing never changes a day before today (the current date in Europe/London). Those days
  stay as they were published, and their shifts still count in the week (R9a, R11). Recorded time on a past day changes only
  through a correction (R25).
  - **First published mid-week:** the past days have no published version, so they stay empty, and the week is planned from
    today on.
  - **Known limit:** in such a week R9a and R11 count only the days from today. Work done earlier that week is not in the
    app, so a housekeeper's real week may have more shifts than the plan shows.
- **R27b. Started task stays.** A housekeeper who has pressed Start today can't be left without a task today: such a
  publication is refused. Moving her to another cottage is allowed (R27c). Built in TURN-32.
- **R27c. Time follows the move.** Today's tasks can move to another cottage, whether or not the housekeeper has pressed Start.
  When a republish gives a housekeeper another cottage today, her time entry moves with the task. The move is recorded as a
  time correction (R25): old cottage → new cottage, who published, when, reason "schedule changed". A manager or admin can
  still correct it afterwards. Built in TURN-32.
  Example: H1 has cottage 5 on Tuesday and presses Start. After a new booking she actually works in cottage 3. Later the
  manager changes 5 → 3 and republishes → her time entry is now for cottage 3, with the correction 5 → 3. If she really
  worked in cottage 5, the manager corrects it back.
- **R27d. Updated mark.** After a republish, a housekeeper sees an "updated" mark on each of her days that changed. The first
  publication of a week marks nothing. A mark stays until its day has passed. Push notifications are a later card.
- **R28. Manual move.** A manager or admin can fix a housekeeper to a cottage on a date. Regenerating the schedule keeps the move
  and plans everything else around it. The cottage she had before goes back into planning by the normal rules (another
  housekeeper, deferral R5c, or shortfall R10a), so it is never lost.
  - **A move fits** when its task exists and can be cleaned on that date, the housekeeper is active and available on that
    date, and it is not her 7th shift of the week (R9a; until TURN-37, which will let a manager allow one explicitly).
  - **What counts towards the 7th shift:** only her shifts on frozen past days (R27a) and her other manual moves that week.
    Her automatic shifts don't count, because planning fits them around the moves.
  - **Refused when made.** A move that doesn't fit at the moment it is made, or whose date is before today (R27a), is refused
    (409) with the reason, and not stored.
  - **One move per task.** A second manual move onto the same task is refused (409), whatever the date, as a task is cleaned
    once. Crews (R8, TURN-44) will allow a second housekeeper on the same date.
- **R28a. Move conflict.** A stored move that fitted when it was made and stops fitting later (R28), after a re-import or a
  change of availability, is **never dropped or applied silently**. It stays stored, is not applied, and is listed as a
  conflict.
  - A manager or admin resolves it by changing or removing the move. Until then the week can't be published.
  Example: H1 is moved to cottage 3 on Wednesday. A new import no longer has the departure from cottage 3 → the new draft
  lists the move as a conflict, and publishing is refused until the manager resolves it.

---

## 5. Roles

Each user has exactly one role (R23). ✓ = everyone's · **own** = only her own · – = 403. Without a session every row is 401
(R18).

| Action | Rule | Housekeeper | Manager | Admin |
|---|---|---|---|---|
| See own published schedule | R19, R27 | own | ✓ | ✓ |
| See a colleague's published schedule | R19a | toggle on: ✓, off: – | ✓ | ✓ |
| Set the colleague toggle | R19a | – | ✓ | ✓ |
| See or edit a draft, publish | R26, R27 | – | ✓ | ✓ |
| Move a housekeeper by hand, resolve a move conflict | R28, R28a | – | ✓ | ✓ |
| Import bookings, generate a schedule | R26 | – | ✓ | ✓ |
| Set or remove a time override | R26, R5a | – | ✓ | ✓ |
| Enter availability | R26, R10 | – | ✓ | ✓ |
| Read and change settings | R21 | – | ✓ | ✓ |
| Edit housekeepers and cottages | R26a | – | ✓ | ✓ |
| Send or cancel an invite, any role | R22 | – | ✓ | ✓ |
| Create a password reset link | R22b | – | ✓ | ✓ |
| List users, change a role, activate or deactivate | R23, R23b, R23c | – | ✓ | ✓ |
| Read the access log | R24 | – | ✓ | ✓ |
| Start / stop work (TURN-32) | R13, R14 | own | – | – |
| See own hours, incl. past weeks (TURN-32) | R20, R20a | own | ✓ | ✓ |
| See another person's hours (TURN-32) | R20 | – | ✓ | ✓ |
| Correct recorded time (TURN-32) | R25 | – | ✓ | ✓ |
| See time corrections (TURN-32) | R25a | own | ✓ | ✓ |

**Manager and Admin have the same permissions today.** The only difference is that the last active admin is protected (R23b).
A manager can also invite an admin or change their own role (R22, R23), so the two roles are not a security boundary.

**A reserve signs in as a housekeeper.** There is no separate role: a reserve housekeeper (R10b) has the role `HOUSEKEEPER` and
the same rights as a regular one. The `reserve` flag affects only planning.

---

## 6. Invariants (property-based tests)

For any randomly generated week of bookings and availability, the generated schedule must satisfy:

1. Every task is in exactly one of: staffed on its `plannedDate`, the shortfall report, or `carriedOver`.
   On no day does the staffed tasks' Σ `requiredCrewSize` exceed that day's `regular + reserve`, and on no day does
   `reserveCalls` exceed `reserve`.
2. No housekeeper is assigned on an unavailable day.
3. No housekeeper has more than one task per day.
4. Without a manual override (R8), every task's crew is exactly one housekeeper, whatever the cottage type (R7).
5. No task exists for a non-schedulable or non-existent cottage.
6. Regenerating the schedule keeps all manual overrides.
7. Generation is deterministic: same input → same schedule, including the order of the shortfall report.
8. No task is planned after its deadline; a task that cannot meet it appears in the shortfall/at-risk report.
9. A task is deferred only if, on every day from its `departureDate` up to the day before its `plannedDate`, either
   no **regular** housekeeper was left for it (R5d) or it was a weekend day the task could wait through (R5f). A task with a
   same-day arrival is never deferred.
10. Re-importing the same CSV never removes manager overrides (time overrides, crew overrides). R16 covers the comparison
    only; that stored overrides are still there afterwards can be tested once they are stored (TURN-10; crew: TURN-44).
11. At most one `DEPARTURE` task per cottage per day.
12. Every task's `earliestStart` falls on its `departureDate`.
13. A task without a deadline is never tight. With default check-in/out times and no overrides, `deadline >= earliestStart`
    whenever a deadline exists. (Overrides or booking times may produce a negative window — see invariant 14.)
14. A task is at risk ⇔ it has a deadline and `deadline − windowStart < estimatedMinutes` (`windowStart` = `earliestStart`,
    or `plannedDate + workdayStart` if deferred). A task without a deadline is never at risk; every at-risk task is
    tight; a task with a negative window is at risk; a deferred task is never at risk.
15. `deferred` ⇔ `plannedDate > departureDate`. Planning never changes `departureDate`, `earliestStart` or `deadline`.
16. A task is planned on a Saturday or Sunday only if it cannot wait until the following Monday (R5f). A carried-over
    task's `plannedDate` is the next week's first day (R5g), whatever weekday that is; the next week's planning applies
    R5f to it.
17. A reserve is used on a day only when every available regular housekeeper under the weekly limit (R9a) has a task,
    and only for tasks that cannot be deferred (R10b).
18. `stableFirst` flags never change which tasks are staffed, deferred or in shortfall, nor **who works** on each day:
    the plan with and without them differs only in which cottage each working housekeeper cleans (R7a after R11).
19. On any day, if a task that cannot be deferred goes to the shortfall, no task that could have been deferred was
    staffed that day (R5d).
20. No housekeeper, regular or reserve, has more than 6 shifts in the planning week. On the day of a `WEEKLY_LIMIT`
    task every available regular without a task that day has 6 shifts; if the task cannot wait, so does every
    available reserve without a task that day (R9a).
21. Among regular housekeepers, the number of staffed places is the largest possible within the 6-shift limit, and for
    that number the spread `U − L` is the smallest possible for the given availability and day counts (R11) —
    checked against brute force on small weeks.
22. If every active regular housekeeper is available on every day of the planning week, the most and least loaded
    regular differ by at most 1 shift (R11).
23. If the planning week starts on Monday, `WEEKLY_LIMIT` happens only on Sunday and only for a task that cannot
    wait (R9a, R5f).
24. On any day, a `stableFirst` housekeeper cleans a premium task only if every stable task staffed by regulars that
    day is cleaned by a `stableFirst` housekeeper; no regular without `stableFirst` cleans a stable task that comes
    before, in stable order, a stable task cleaned by a `stableFirst` housekeeper that day; and no reserve cleans a
    stable task that cannot wait while a `stableFirst` regular cleans a premium task that cannot wait (R7a).
25. A weekend alternative appears only on a deferred task planned on Saturday or Sunday. Its date is a weekday from
    `departureDate` up to `plannedDate − 1` within the week; its reserves were available and not assigned that day;
    no earlier such weekday had a free reserve. The alternatives fit together: a reserve is offered at most once per
    weekday, and counting every offered alternative as accepted, no reserve has more than 6 shifts (R9, R9a hold if
    the manager accepts all of them). The schedule is the same with or without alternatives (R5h).
26. `needsReserveCall` ⇔ the crew includes a reserve; a day's `reserveCalls` = that day's assignments with
    `needsReserveCall` (R10b).
27. Within one R5d group on a day, a task that got a housekeeper never comes after one that did not, in R5d order
    (R5d, R9a, R10b).
28. If the planning week starts on Monday, the bookings listed by an export from week start − 1 to week start + 8 are
    enough (R17): compared with all bookings, they give the same tasks (cottage and departure date), the same shortfall,
    and the same `plannedDate` for every task whose next arrival is on or before week start + 7.

---

## 7. Open questions

Resolved:

- [x] **Crews:** one housekeeper per task, any cottage; stable-first and reserve flags → R7, R7a, R10b.
- [x] **Stayovers:** not cleaned → R2.
- [x] **Check-in time:** 16:00 → R5.
- [x] **Capacity:** one cottage per person per day → R9 (derived).
- [x] **Availability:** an input per housekeeper and day; who enters it is not a domain concern → §3, R10
      (housekeepers entering their own: §8 backlog).

- [x] **No same-day arrival:** clean can be deferred when short-staffed, or over the weekend → R5c–R5f.
- [x] **Late checkout / early check-in:** set by the manager in the app → R5a, R5b.
- [x] **Deferral order:** one priority — earliest deadline first, no deadline last, then cottage number → R5d, R5e.
- [x] **How far a task is deferred:** chained to the first day with a free housekeeper, while it still fits → R5c.
- [x] **Weekend:** days off; only tasks that cannot wait until Monday are staffed → R5f.
- [x] **Past the planning week:** carried over into the next week, not shortfall → R5g.

- [x] **Who works each day:** exact even distribution over the week (smallest spread, then fewest shifts so far,
      longest since last shift, lowest id); contract hours ignored in v1 → R11.
- [x] **Stable first vs. fairness:** R11 decides who works, R7a only which cottage; the flag never costs a shift → R7a.
- [x] **Weekend staffing:** same rule as weekdays within the week; no multi-week history in v1 → R12.
- [x] **Weekly rest:** at most 6 shifts per week; otherwise reserve or `WEEKLY_LIMIT` shortfall → R9a.
- [x] **Availability as input:** required for every active housekeeper and day; headcount derived from it → R10.

- [x] **Which cottage:** exact stable order, `stableFirst` before other regulars and before a reserve's stable task,
      premium fairness among the other regulars (manager, 2026-11-27) → R7a.
- [x] **Short-staffed Friday vs. weekend:** the plan may still defer onto the weekend; a free reserve on a weekday is
      offered as an alternative for the manager to choose → R5h.

- [x] **Who sees what:** own schedule by default, colleagues' by a toggle, hours never (manager, 2026-12-26) → R19–R20a.
- [x] **Accounts:** invite and reset links passed on by the sender; one role per user, no shared logins → R22–R23.
- [x] **When housekeepers see a schedule:** draft, then publish; past days are frozen → R27, R27a.
- [x] **Schedule changed after Start:** the time entry follows the task and the move is logged → R27b, R27c.
- [x] **Manual changes:** a move survives regeneration; one that no longer fits is a conflict to resolve → R28, R28a.

Open: none for v1.

---

## 8. Booking source (v1: CSV)

Booking data is imported from the RezLynx **Guest List** report, exported to CSV.
Sample (anonymised): `tests/fixtures/rezlynx-guest-list.sample.csv`.

Which report to export (verified in RezLynx, 2026-12-26):

- **Residents + Predicted.** It lists every booking with at least one night in the range: arrival before the "to" date and
  departure after the "from" date. Guests already in house at the start are listed. A guest leaving on "from" and a guest
  arriving on "to" are not.
- **Checked-out guests stay in it** (verified 2026-12-27). Guests who have checked out are listed, and so are a guest whose
  checkout was not clicked and one who left the day before the export. Only the date rule decides (departure after "from").
- **A cancelled booking disappears from it** (verified 2026-12-27: two exports, before and after; only that row differs).
- Not **Arrivals**: it lists only guests who arrive in the range. Guests already in house are missing, and so are their
  departures. For the week of 28 Dec 2026 it showed no departures on the Monday; Residents showed six.
- Not **Actual**: it lists bookings by status, including stays from weeks ago that were never checked out.
- The Residents CSV has the same 21-column header as the one below.
- For a planning week from Monday to Sunday: "from" = the Sunday before the week or earlier, "to" = the Tuesday after the
  week or later (R17). Two weeks are recommended.

| CSV column | Domain field | Notes |
|---|---|---|
| `BookRef` | `externalRef` | One line per cottage: `XX000900/1`, `/2`, `/3` = one booking, three cottages. More below the table |
| `Arrival` | `arrivalDate` | `dd/MM/yyyy HH:mm:ss`, time is always `00:00:00` → date only |
| `Departure` | `departureDate` | same format |
| `RoomID` | `cottageNumber` | may come as `1` or `1.0` → integer; empty (`""`) while the booking has no cottage (R29) |
| `RoomType` | — | validation only, never stored; the cottage table is the source of truth |
| all others | — | **ignored** |

`BookRef` suffixes (verified on real exports, 2026-12-27):

- One booking for several cottages can share a number, with a suffix per cottage. `/1` to `/10` have been seen, so a suffix can
  have two digits.
- The suffix is **not** the cottage number: `/6` was in cottage 8, `/7` in cottage 7.
- One guest's several cottages can also be separate numbers, each `/1`. So the refs don't show which bookings belong together.
- `GroupedBKLines` was `False` in all of these, so it doesn't show it either.
- **Not verified:** whether `/2` stays `/2` when `/1` is cancelled (ADR 0007, backlog below).

File format (as exported by RezLynx, verified on real exports):

- Encoding **UTF-8 with BOM**, line endings **LF**.
- Header row unquoted; every data value is wrapped in double quotes.
- **The set and order of columns are not fixed.** Exports with 21 and with 23 columns have been seen; the longer one has
  `CreatedDate` and `CreatedBy` after `Infants`. Columns are found by header name, never by position.
- Every data row ends with a **trailing comma** → one extra empty field beyond the header columns.
- Numbers come as plain integers (`"1"`, `"15"`); booleans as `"True"` / `"False"`. Rates have two or three decimals.
- `GDSRef`, `CRSRef1` and `Channel` are empty for direct bookings.
- `RoomType` values, verified on a real export for every schedulable cottage (2026-12-25): `STABLE` for 1–10 is stable;
  `PREMIUM_4` for 11 and 15, and `PREMUIM_3` (RezLynx's own typo) for 12, are premium.

Rules for the importer:

- Strip the BOM before reading the header, otherwise the first column is read as `﻿BookRef`.
- Tolerate the trailing empty field.

- Only `BookRef`, `Arrival`, `Departure` and `RoomID` are required: if one is missing, the import fails with a message
  naming it. Every other column is ignored. A column that is not among the 23 known ones is named in a note; its values
  are not read. An empty file has no header, so all four required columns are missing; a header with no rows is a valid,
  empty export.
- A row whose `Departure` is not after its `Arrival` fails the import, naming the line. (The domain would ignore such a
  booking, R1; the importer rejects it so it is never dropped unseen.)
- The same `BookRef` twice in one file fails the import, naming the ref and its lines. Refs with the same base and a
  different suffix (`XX000900/1`, `/2`) are different lines of one group booking, not duplicates.
- `GuestName` and `CreatedBy` (staff logins) are personal data. They, `CreatedDate`, rates, totals, GDS/CRS refs and channel
  data are **never read or stored** (GDPR, not needed).
- The import returns its bookings together with **warnings** (something to act on) and **notes** (softer, for information).
  - Warning: a booking without a cottage (R29), one per booking, before all others.
  - Warning: a `RoomID` that is not a known cottage (e.g. 13), naming the line, the `BookRef` and the `RoomID`. The booking
    gets no task (R3); the rest of the import goes on.
  - Warning: a known `RoomType` of another category (stable / premium) than the cottage's type, once per cottage and value
    with its lines.
  - Note: an unknown `RoomType` value, once per value with its lines. It is never reported as a mismatch.
  - `RoomType` is checked only for schedulable cottages (not for 14), in the warning and in the note.
  - Note: the export has no `RoomType` column, so the types were not checked.
  - Note: unknown columns, by name.
- Re-importing compares bookings by `BookRef` and never touches manager overrides (R16).
- The report has no status column: a cancelled booking is missing from the next export (verified, ADR 0007). Its absence, in a
  range that lists the stay, is the only signal. R16 decides when a missing booking counts as cancelled.
- **Export range:** the file does not state the dates it was exported with, so the manager enters them. R17 says when they
  are too tight for the week, or contradicted by the file.

Backlog:

- [ ] Carried-over tasks (R5g) keep the deadline from the export they were planned with. When carry-over is stored,
      recalculate it from the newest import, or an arrival that is only in the new export is missed — TURN-10.
- [ ] The change report (R16) says "cancelled or moved" to the manager, not just "cancelled" — TURN-10.
- [ ] A booking that had a cottage and is now without one (R29) is missing from the new import's bookings, so R16 would call it
      cancelled. The change report must say "cottage removed" instead — TURN-10, with the stored imports.
- [x] Check in RezLynx on Residents + Predicted: does a cancelled booking disappear, and is a guest who has already checked out
      still listed? Yes to both (2026-12-27, above), so an export made during the week still has its finished stays.
- [ ] If one cottage of a booking with several is cancelled, the other suffixes may change (not verified). The change report (R16)
      warns the manager about such a booking instead of guessing — TURN-10, with the stored imports.
- [ ] Adapter/API **reports orphan overrides** (R5a): an override whose booking is unknown, cancelled or produces no task
      — e.g. after a re-import changed or removed the booking — is shown to the manager instead of being ignored silently.
- [ ] API **warns** when a `LATE_CHECKOUT` is earlier than the booking/default checkout, or an `EARLY_CHECKIN` is later
      than the booking/default check-in (R5a — likely a typo).
- [ ] API **warns** when saving an override that gives a task a negative window (R5b).
- [ ] Reconcile carried-over tasks (R5g) with actual completion data from time tracking (R13–R15): a task cleaned
      anyway, or cleaned late, should not be carried again.
- [ ] When the manager raises a crew to 2 (R8), the deferral check (R5c) should use the crew-adjusted duration — e.g.
      premium with early check-in 14:00 fits on its arrival day with a crew of 2.
- [ ] API: housekeepers may enter their own availability; a manager entry for the same housekeeper and date wins.
      Deadline Thursday 18:00 for the next week; anyone who has not filled it in is treated as unavailable and the
      manager sees a "not filled in" list.
- [ ] Manual 7th shift (R9a, R28): the manager may explicitly allow a housekeeper a 7th shift, e.g. to resolve a
      `WEEKLY_LIMIT` shortfall — TURN-37.
- [ ] Manager UI allows only planning weeks starting on Monday (R9a, R11: shifts are counted per planning week).
- [ ] Contract hours in the even distribution (R11) — v1 counts every shift equally.
- [ ] Weekend fairness across weeks (R12) — v1 has no multi-week history.
- [ ] Manager UI: choose between the weekend plan and its alternative (R5h); accepting it moves the task to the
      weekday and calls the reserve.
- [ ] Push notifications when a republish changes a housekeeper's day (R27d) — v1 shows only the "updated" mark.
