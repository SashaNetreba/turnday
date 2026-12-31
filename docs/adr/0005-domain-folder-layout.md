# 5. Domain folders by pipeline step, tests outside src, adapters as packages

Date: 2026-12-01
Status: Accepted

## Context
`packages/domain/src` grew flat: 22 source files, 17 test files, a 1,300-line `test-fixtures.ts` and a smoke test
side by side. The code already follows a pipeline: bookings become cleaning tasks, days are planned by headcount
(ADR 0004), then people are assigned. Nothing stopped an earlier step from importing a later one, and the flat
listing hid that order. CLAUDE.md also planned the adapters in a root `infrastructure/` folder, outside the pnpm
workspace layout that `packages/*` and `apps/*` already use.

## Decision
Group domain source by pipeline step — `time/`, `tasks/`, `staff/`, `plan/`, `assign/` — with one direction:
`time ← tasks, staff ← plan ← assign` (a step may import any lower step; `tasks` and `staff` never import each other).
dependency-cruiser enforces the direction. `src/index.ts` stays the only public entry point. Tests move to
`packages/domain/test/` (`rules/` for rule tests, `unit/` for helper tests, `support/` for fixtures split by topic).
Adapters become workspace packages under `packages/*`, not a root `infrastructure/` folder.

Added 2026-12-30 (TURN-10): `access/` (who may do what, R19–R26a) is not a pipeline step. It stands beside the pipeline: it
imports no other domain folder, and none imports it (dependency-cruiser rule `domain-access-is-separate`).

## Alternatives considered
- Keep `src/` flat — the dependency direction stays a convention nobody checks.
- Folders by kind (entities, services) — a file's folder says nothing about where it may import from; every rule
  touches every folder.
- Tests next to the code in each folder — the folders would mix product and test code again, and the build and
  coverage need exclusion lists again.
- Root `infrastructure/` for adapters — a second layout next to `packages/*`; each adapter needs its own
  `package.json` and dependencies anyway.

## Consequences
- Good: an import against the pipeline (e.g. `plan → assign`) fails `pnpm arch`.
- Good: build and coverage include `src/` only, with no exclusion list; fixtures are split into bookings, weeks and teams.
- Trade-off: placement follows imports, not only the rule name. `derive-headcount` (R10) lives in `plan/` because it
  returns the `Headcount` type of day planning; `weekend-alternative` (R5h) lives in `assign/` because it uses the
  weekly shift limit of the assignment step.
- Trade-off: tests import from `../../src/…`, and one test (R5h) reaches past `index.ts` into `assign/`.
