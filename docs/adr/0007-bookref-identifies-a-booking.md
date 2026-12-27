# 7. BookRef identifies a booking across imports

Date: 2026-12-25
Status: Accepted

## Context
The manager imports the RezLynx Guest List again whenever bookings change. The app must tell a changed booking from a
new one, or manager overrides (R5a), which are stored per booking, would be lost or land on the wrong stay. The export
has no change log, no status column and no statement of the dates it covers. It does have `BookRef`, and a `RoomMoves`
flag. What each does when a booking changes was checked on real exports taken before and after each change; only the
result is recorded here:

| Change in RezLynx | `BookRef` | Other findings | Verified |
|---|---|---|---|
| Departure date changed | same | — | 2026-12-23 |
| Moved to another cottage before arrival | same | `RoomMoves` stayed `False` | 2026-12-23 |
| Whole stay moved to other dates | same | — | 2026-12-23 |
| Booking cancelled | row gone from the next export | no status column; other rows unchanged | 2026-12-25, 2026-12-27 |

Which bookings an export lists depends on the report type (verified 2026-12-26, TURN-16):

| Report | Lists |
|---|---|
| Residents + Predicted | every booking with at least one night in the range: arrival < "to" and departure > "from" |
| Residents + Actual | bookings by status, including stays from weeks ago that were never checked out |
| Arrivals | only guests who arrive in the range; guests already in house, and their departures, are missing |

All checks used the RezLynx Guest List report. The changes in the first table (23–25 Dec) were checked on report type
Arrivals; the listing rule for Residents + Predicted on 26 Dec. The app expects Residents + Predicted (domain-model §8,
R17). The `BookRef` findings don't depend on the report type.

Checked on Residents + Predicted on 2026-12-27 (TURN-50):

- **Cancellation:** a cancelled booking disappears. Of two exports, before and after, only that row differs. There is no status
  column, so absence in the range is the only signal (R16).
- **Checked-out guests** stay in the export, and so do a guest whose checkout was not clicked and one who left the day before
  the export. So a missing booking has not simply checked out: only the date rule decides (departure > "from").
- **Suffixes:** one booking for several cottages can share a number, with suffixes `/1` to `/10` seen. The suffix is not the
  cottage number (`/6` in cottage 8, `/7` in cottage 7). One guest's several cottages can also be separate numbers, each `/1`.
  `GroupedBKLines` was `False` in all of these.

## Decision
The full `BookRef`, suffix included, is the identity of a booking across imports. Two imports are compared by it in a pure
domain function (R16). A cottage move is found by comparing `RoomID`, never by `RoomMoves`. The caller gives the two dates
of the new export, and only a missing booking that this range lists (at least one night in it) counts as cancelled. Until
2026-12-26 the whole stay had to be inside the range, because the filter's rule was not known.

## Alternatives considered
- Cottage + dates as identity — each of the first three changes would look like a cancellation plus a new booking, and
  the overrides would lose their booking.
- `RoomMoves` to find cottage moves — it stayed `False` on a verified move.
- Every missing `BookRef` is cancelled — last week's departures would be reported as cancelled as soon as the next export
  starts later.
- Read the range from the dates in the file — the first and last dates depend on which bookings exist, not on the range
  the manager chose.
- Compare in the CSV adapter — the comparison needs only bookings, and a later RezLynx API adapter must not import the
  CSV one.

## Consequences
- Good: overrides keyed by `BookRef` still apply after a date change or a cottage move.
- Good: the comparison is pure, so it is tested without a database. Storing the previous import comes with TURN-10.
- Good: a cancelled stay that crosses the start or the end of the range is found, not left as "not covered".
- Trade-off: a stay whose new dates the range doesn't list also disappears from the export, so it is reported as cancelled
  if the range lists its previous dates. At the edges one day is enough, e.g. a guest in house on the "from" date who now
  leaves that day. That is why a re-import never deletes overrides: if the `BookRef` comes back, they apply again.
- Trade-off: `BookRef` identifies a booking, not a cleaning task. When several bookings collapse into one task (R1), the
  task carries the lowest ref, which changes if that booking is cancelled. Crew overrides (R8, TURN-44) must allow for it.
- Not verified: whether `/2` stays `/2` when `/1` of the same booking is cancelled. If the suffixes shift, overrides would land
  on another cottage's stay. The import comparison in TURN-10 (PR 9) will warn the manager in that case instead of guessing.
