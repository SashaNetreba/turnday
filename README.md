# Turnday

Housekeeping scheduler and time tracker for small cottage resorts — built as a portfolio project
around a clean, test-first architecture.

> Status: early development.

## What it does

Built (domain logic in `packages/domain`, no UI or API yet):

- Turns a week of bookings into cleaning tasks with time windows (checkout → next check-in, manager overrides).
- Plans each day by headcount: a clean that still fits before the next arrival waits for a later day when the team
  is short, or over the weekend; reserves are called only for cleans that cannot wait; what still fails is reported.
- Assigns named housekeepers fairly over the week (even spread, at most 6 shifts, stable-first preference).

Planned:

- RezLynx CSV import, a manager UI and a REST API.
- Housekeepers start/stop work from their phone; managers see planned vs actual time.

## Getting started

Requires Node >= 22.18 and pnpm (via `corepack enable`).

```sh
pnpm install
pnpm verify   # lint + typecheck + architecture check + unit tests
```

## Repository layout

```
apps/
  api/                 NestJS REST API (stub)
  web/                 React manager UI + housekeeper PWA (stub)
packages/
  domain/              pure TypeScript business logic, no framework, no I/O
    src/
      time/            local dates and times, planning week
      tasks/           bookings, cottages, config → cleaning tasks (R1–R5b, R6)
      staff/           housekeepers, availability
      plan/            headcount per day, day planning (R5c–R5g, R10–R10b)
      assign/          who cleans what (R5h, R7a, R9–R12)
      index.ts         the only public entry point
    test/
      rules/           rule tests, file named by the rule IDs it covers
      unit/            helpers without a rule ID (max-flow)
      support/         fixtures: bookings, weeks, teams
  <adapter>/           planned: Prisma/PostgreSQL, RezLynx CSV importer (ADR 0005)
tests/fixtures/        anonymised RezLynx sample export
tools/
  traceability/        builds docs/traceability.md (rule → tests)
  claude-hooks/        Bash guard for Claude Code
```

Domain folders depend one way: `time ← tasks, staff ← plan ← assign` (a step may import any lower step; `tasks` and
`staff` never import each other). `pnpm arch` (dependency-cruiser) fails on an import against that direction.

## Docs

- [Domain model and business rules](docs/domain-model.md)
- [Test strategy](docs/test-strategy.md) and the generated [traceability matrix](docs/traceability.md) (rule → tests)
- Architecture decisions:
  - [0001 — Hexagonal architecture with a pure domain package](docs/adr/0001-hexagonal-architecture.md)
  - [0002 — TypeScript end to end, Vitest + Playwright](docs/adr/0002-typescript-and-test-stack.md)
  - [0003 — Wall-clock local time in the domain](docs/adr/0003-wall-clock-time-in-domain.md)
  - [0004 — Plan days by headcount before assigning people](docs/adr/0004-plan-days-before-assigning-people.md)
  - [0005 — Domain folders by pipeline step, tests outside src, adapters as packages](docs/adr/0005-domain-folder-layout.md)
  - [0006 — Walking skeleton: CSV upload API without a database](docs/adr/0006-walking-skeleton-csv-upload-api.md)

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
- [lefthook.yml](lefthook.yml) — git hooks enforce the gate: lint and typecheck before every commit, `pnpm verify` and a
  fresh traceability matrix before every push.
- [.claude/hooks](.claude/hooks) — a guard that blocks `git push` and hook bypasses in Claude Code's Bash commands. It
  exists because permission rules only match text: `git -C . push` slips past a `git push *` deny rule.
- [docs/test-strategy.md](docs/test-strategy.md) — test levels, principles and the test naming convention.

Dependency updates come via Dependabot ([.github/dependabot.yml](.github/dependabot.yml)) and go through the same CI
gate as every other change.
