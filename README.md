# Turnday

Housekeeping scheduler and time tracker for small cottage resorts — built as a portfolio project
around a clean, test-first architecture.

> Status: early development — domain logic plus a walking skeleton (CSV upload → week grid), no database yet.

## What it does

Built:

- Upload a RezLynx Guest List CSV export on a web page, enter the export's dates, pick a week (Monday), and see the week
  as a grid: housekeepers in rows, days in columns, each clean with its cottage, time window and flags. Every day says how
  many of its cleans are covered. Shortfalls (with the reason) and cleans carried over to next week are in the grid and in
  panels beside it. Staff and cottages come from a fixed seed for now (ADR 0006).
- Shows a red alert above everything else when bookings have no cottage in RezLynx yet: they are not planned, and one of them
  no longer stops the import (R29).
- Shows import warnings above the schedule: export dates that are too tight for the week or don't match the file (R17), a
  booking in an unknown cottage, or a room type that doesn't match the cottage table. Softer notes cover unknown room types
  and columns.
- Compares two imports by BookRef: unchanged, changed (dates, cottage), added, cancelled. Built and tested in the domain
  (R16); the app uses it once imports are stored.
- Turns a week of bookings into cleaning tasks with time windows (checkout → next check-in, manager overrides).
- Plans each day by headcount: a clean that still fits before the next arrival waits for a later day when the team
  is short, or over the weekend; reserves are called only for cleans that cannot wait; what still fails is reported.
- Assigns named housekeepers fairly over the week (even spread, at most 6 shifts, stable-first preference).

Planned:

- A database (bookings, staff, availability), re-import by BookRef in the app, manager overrides in the UI.
- Housekeepers start/stop work from their phone; managers see planned vs actual time.

## Exporting from RezLynx

The schedule is only as good as the export. In RezLynx, open the Guest List report and choose:

| Setting | Value | Week of 28 Dec 2026 – 3 Jan 2027 |
|---|---|---|
| Report type | **Residents**, **Predicted** (not Arrivals, not Actual) | |
| From | the Sunday before the week, or earlier | 27 Dec or earlier |
| To | the Tuesday after the week, or later; two weeks recommended | 5 Jan or later, e.g. 11 Jan |

Export to CSV, then enter the same two dates on the page. RezLynx lists guests with at least one night between the dates, so a
guest leaving on the "from" date or arriving on the "to" date is not in the file. The page warns when a date is too tight for
the week. It can't notice an Arrivals export: that one leaves out guests already in house, and so their cleanings (R17,
[domain model §8](docs/domain-model.md)).

## Getting started

Requires Node >= 22.18 and pnpm (via `corepack enable`).

```sh
pnpm install
pnpm verify   # lint + typecheck + architecture check + unit tests
pnpm dev      # API on :3000 + web page on Vite's dev server; upload tests/fixtures/rezlynx-guest-list.sample.csv
```

To commit, also install [gitleaks](https://github.com/gitleaks/gitleaks) (`brew install gitleaks`): the git hooks fail without it.

API and end-to-end tests:

```sh
pnpm test:api                             # Supertest, no Docker
pnpm --filter @turnday/e2e e2e:install    # once per machine: Playwright's Chromium
pnpm test:e2e                             # builds, starts API + vite preview, runs Playwright
pnpm test:e2e:ui                          # the same in Playwright's UI mode
pnpm report:local                         # runs domain, importer, API and E2E, then builds the Allure report: allure-report/full/index.html
```

## Repository layout

```
apps/
  api/                 NestJS REST API: POST /api/schedule (CSV, export dates, week start), seed staff/cottages (ADR 0006)
  web/                 React + Vite manager page: upload, week picker, week grid; one stylesheet with design tokens (ADR 0008)
packages/
  domain/              pure TypeScript business logic, no framework, no I/O
    src/
      time/            local dates and times, planning week
      tasks/           bookings, cottages, config → cleaning tasks (R1–R5b, R6)
      staff/           housekeepers, availability
      plan/            headcount per day, day planning (R5c–R5g, R10–R10b)
      assign/          who cleans what (R5h, R7a, R9–R12)
      access/          who may do what (R19–R26a); beside the pipeline, not enforced by the API yet
      index.ts         the only public entry point
    test/
      rules/           rule tests, file named by the rule IDs it covers
      unit/            helpers without a rule ID (max-flow)
      support/         fixtures: bookings, weeks, teams
  rezlynx-csv/         RezLynx Guest List CSV → bookings + import warnings; reads only BookRef, Arrival, Departure, RoomID,
                       and RoomType for a check
  <adapter>/           planned: Prisma/PostgreSQL, RezLynx API (ADR 0005)
tests/
  e2e/                 Playwright end-to-end tests (Chromium)
  fixtures/            anonymised RezLynx sample export
tools/
  traceability/        builds docs/traceability.md (rule → tests)
  allure-report/       builds the Allure HTML reports: full, and text-only for publishing (ADR 0009)
  claude-hooks/        Bash guard for Claude Code
  gitleaks/            scan for secrets and guest data (hooks, CI) and the self-test of its rules
```

Domain folders depend one way: `time ← tasks, staff ← plan ← assign` (a step may import any lower step; `tasks` and
`staff` never import each other). `access` stands apart: it imports none of them, and none imports it. `pnpm arch`
(dependency-cruiser) fails on an import against these rules.

## Docs

- [Domain model and business rules](docs/domain-model.md)
- [Test strategy](docs/test-strategy.md) and the generated [traceability matrix](docs/traceability.md) (rule → tests)
- [Test report](https://sashanetreba.github.io/turnday/) of the latest `main` (Allure): domain, importer, API and E2E tests
- [Design mockups](docs/design/README.md), and where the app differs from them on purpose
- Architecture decisions:
  - [0001 — Hexagonal architecture with a pure domain package](docs/adr/0001-hexagonal-architecture.md)
  - [0002 — TypeScript end to end, Vitest + Playwright](docs/adr/0002-typescript-and-test-stack.md)
  - [0003 — Wall-clock local time in the domain](docs/adr/0003-wall-clock-time-in-domain.md)
  - [0004 — Plan days by headcount before assigning people](docs/adr/0004-plan-days-before-assigning-people.md)
  - [0005 — Domain folders by pipeline step, tests outside src, adapters as packages](docs/adr/0005-domain-folder-layout.md)
  - [0006 — Walking skeleton: CSV upload API without a database](docs/adr/0006-walking-skeleton-csv-upload-api.md)
  - [0007 — BookRef identifies a booking across imports](docs/adr/0007-bookref-identifies-a-booking.md)
  - [0008 — Plain CSS with design tokens, and self-hosted Inter](docs/adr/0008-plain-css-tokens-and-self-hosted-inter.md)
  - [0009 — Allure 3 HTML report, published without analytics](docs/adr/0009-allure-3-report-without-analytics.md)

## How this was built

Turnday is built with [Claude Code](https://claude.com/claude-code). I own the requirements, the domain rules, the
architecture decisions, the test design and the review; Claude Code writes most of the code and tests under those rules, and I review every change.

Every change goes the same way: **plan → doc → red → green → `pnpm verify` → commit approved by me**.
The plan is agreed first, the rule is written into the domain model with its ID, a failing test is shown before the code,
`pnpm verify` must exit 0, and nothing is committed without my explicit yes.

The working agreement lives in the repo:

- [CLAUDE.md](CLAUDE.md) — architecture boundaries, commands, privacy rules and how we work.
- [.claude/skills](.claude/skills) — repeatable workflows: adding a domain rule, running the quality gate, writing an ADR.
- [.claude/settings.json](.claude/settings.json) — what Claude Code may run without asking, what needs approval
  (e.g. `git commit`), and what is denied (e.g. `git push`, reading real guest exports or `.env`).
- [lefthook.yml](lefthook.yml) — git hooks enforce the gate: lint, typecheck, unit tests and a gitleaks scan before every
  commit; `pnpm verify`, `pnpm test:api`, a fresh traceability matrix and a history scan before every push. E2E runs in CI.
- [.gitleaks.toml](.gitleaks.toml) — blocks secrets and real RezLynx guest lists, in the hooks and in CI. A
  [self-test](tools/gitleaks/self-test.sh) proves on every CI run that the rules still catch bad samples.
- [.claude/hooks](.claude/hooks) — a guard that blocks the usual ways to push, bypass the hooks or write repo files from
  the shell in Claude Code's Bash commands, so that I review file changes as edits. It exists because permission rules
  only match text: `git -C . push` slips past a `git push *` deny rule. It is no sandbox.
- [docs/test-strategy.md](docs/test-strategy.md) — test levels, principles and the test naming convention.

Dependency updates come via Dependabot ([.github/dependabot.yml](.github/dependabot.yml)) and go through the same CI
gate as every other change.
