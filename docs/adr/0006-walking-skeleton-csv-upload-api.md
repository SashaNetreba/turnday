# 6. Walking skeleton: CSV upload API without a database

Date: 2026-12-01
Status: Accepted. Since TURN-9 an unknown RoomID is an import warning, not a 400 (domain-model §8), and the importer also
reads RoomType, only to check it. Since TURN-16 the request also needs the export's two dates (`exportFrom`, `exportTo`; R17).
The Allure HTML report deferred here is decided in [ADR 0009](0009-allure-3-report-without-analytics.md) (TURN-13).
The rest still holds.

## Context
Only `packages/domain` exists, so the API and E2E test levels (ADR 0002) have nothing to test, and the risks of
wiring (NestJS with ESM, the domain's `exports` entry, a browser upload) stay hidden until late. Persistence is a
separate card (TURN-10), and the full RezLynx importer, with warnings and re-import, is TURN-9. TURN-38 asks for a thin
end-to-end slice now: upload the anonymised sample CSV, pick a week, see `scheduleWeek`'s result. The slice must keep
the privacy rules (domain-model §8) and the domain boundary (ADR 0001).

## Decision
Build one stateless path: React page → NestJS `POST /api/schedule` (CSV + week start) → importer package → domain →
JSON. Housekeepers, availability, cottages and config come from a fixed seed in `apps/api`, not a database. The
importer is its own workspace package, `packages/rezlynx-csv` (ADR 0005). It uses `csv-parse` and drops every column
except BookRef, Arrival, Departure and RoomID while parsing. Playwright E2E tests live in their own package,
`tests/e2e`. CI uploads the raw Allure results (allure-vitest, allure-playwright) and Playwright's HTML report as
artifacts. The Allure HTML report itself is deferred to TURN-13: the Allure 3 CLI (3.33.0) pulls glob 13 / minimatch 10
with 3 moderate advisories (the fix is only in glob 14, outside its range) and packages under 7 days old.

Two API policies hold for this slice and are not domain rules. The week start must be a **Monday** (else 400); the
domain's `PlanningWeek` stays weekday-free (R1). A RoomID that isn't in the seed cottage table is rejected with a
**400** naming it, so the slice never drops a booking silently; import warnings replace this in TURN-9. For the same
reason the importer rejects a row whose Departure is not after its Arrival, and an exact duplicate BookRef
(domain-model §8).

## Alternatives considered
- Wait for the database (TURN-10) before any API — the first API and E2E tests would come late, together with the
  persistence risk.
- Parse the CSV in the browser and run the domain there — rejected by ADR 0001 (one source of truth on the server),
  and the E2E test would skip the API.
- Hand-written CSV splitting — quoted values can contain commas (guest names in real exports); `csv-parse` handles
  quoting and BOM, and its column mapping drops private columns before any object is built.
- Read all columns and pick the needed ones afterwards — GuestName and rates would still be held in memory, against
  §8 ("never read or stored").
- E2E inside `apps/web` — the tests start both the API and the web app, so they belong to neither.
- Allure 2 (Java CLI) or only Playwright's HTML report — Allure 3 runs on Node, and one report covers both API (Vitest)
  and E2E (Playwright) results.

## Consequences
- Good: API (Supertest) and E2E (Playwright) tests exist and run in CI from now on. Later cards add to them instead
  of setting them up.
- Good: the importer's privacy rule is structural: unneeded columns are never parsed into objects.
- Trade-off: the seed duplicates the reference values (domain-model §3) that the domain test helpers also hold, until
  TURN-10 moves them to the database.
- Trade-off: no state. Every request re-imports the CSV; manager overrides (R5a), carried-over tasks from the previous
  week (R5g) and re-import by BookRef wait for TURN-9 and TURN-10.
- Trade-off: no Allure HTML report until TURN-13; the CI artifacts are the raw results and Playwright's report.
- Trade-off: the Monday-only and unknown-RoomID 400 policies are API behaviour. They are covered by API tests, not by
  the domain traceability matrix.
