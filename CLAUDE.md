# Turnday — housekeeping scheduler

Portfolio project: a scheduling and time-tracking app for a small cottage resort.
Bookings come from Guestline RezLynx (CSV export today, API later).
The domain rules are in `docs/domain-model.md` — read it before changing anything in `packages/domain`.

## Architecture (hexagonal / ports & adapters)

Target layout (ADR 0005). Today only `packages/domain` is built; `apps/*` are empty stubs and no adapter package exists yet.

```
apps/web          React + Vite (manager UI + housekeeper mobile PWA)
apps/api          NestJS REST API — thin: validates input, calls the domain, maps errors
packages/domain   pure TypeScript business logic — NO framework, NO I/O, NO Date.now()
  src/{time,tasks,staff,plan,assign}/   pipeline steps; src/index.ts is the only public entry point
  test/{rules,unit,support}/            rule tests, helper unit tests, fixtures
packages/<adapter> adapters, one workspace package each: Prisma/PostgreSQL, RezLynx CSV importer, (later) RezLynx API
```

Hard rules:
- `packages/domain` must not import from `apps/*`, Prisma, NestJS, React or Node built-ins (`fs`, `http`). This is enforced by dependency-cruiser in CI — never weaken that config to make a build pass.
- Domain folders depend one way: `time ← tasks, staff ← plan ← assign` (a step may import any lower step; `tasks` and
  `staff` never import each other). Enforced by dependency-cruiser (`pnpm arch`, rules `domain-*`, ADR 0005).
- The domain talks to the outside world only through **ports** (interfaces) defined in `packages/domain`. Adapters implement them.
- Time is passed in, never read from the system inside the domain. A `Clock` port is planned; it comes with the
  API/adapters. Store UTC, display Europe/London.
- Every business rule in `docs/domain-model.md` has an ID (R1, R5c…). Tests reference that ID in their name.

## Commands

- `pnpm install` — install
- `pnpm lint` / `pnpm typecheck` — static checks
- `pnpm test` — unit + property tests (Vitest + fast-check)
- `pnpm arch` — architecture check (dependency-cruiser)
- `pnpm verify` — lint + typecheck + arch + unit/property tests (run before every commit)
- `pnpm test:matrix` — regenerates `docs/traceability.md`; commit it (CI and pre-push fail if it is stale)
- Planned, scripts not added yet: `pnpm test:api` (Supertest + Testcontainers, needs Docker), `pnpm test:e2e` (Playwright)

## How we work

- Test first for domain logic: write the failing test, then the code.
- Small commits, Conventional Commits (`feat(domain): …`, `test(importer): …`, `docs(adr): …`).
- Significant technical decisions get an ADR in `docs/adr/` (use the `/adr` skill).
- Prefer plain functions and small types over classes in the domain.
- No `any`. `strict: true` in every tsconfig.
- Run repo tools with `pnpm exec <tool>` (or a `pnpm` script), never `npx`.
- Git hooks (`lefthook.yml`) and a Claude Code Bash guard (`.claude/hooks/guard-bash.js`) enforce the gate and block
  push. Never bypass them (`--no-verify`, `commit -n`, `LEFTHOOK=0`, `core.hooksPath`, `lefthook uninstall`).
- The guard also blocks commands that discard work (git reset, restore, checkout, switch -f, clean, stash drop/clear,
  branch -D); ask the user to run them in their own terminal. Switch branches with `git switch`. It blocks Bash
  writes into `.git/` and into the files the gate depends on (`.claude/`, `lefthook.yml`, `.github/`, …): change
  those with the Edit tool, which asks the user.

## Before every commit

- Show the red run (the new test failing for the right reason) and the green run.
- For verification steps (grep, `pnpm test:matrix`, test counts) show the command output, not only the conclusion.
- Report every deviation from the approved plan before asking to commit — even when it is an improvement.
- Show `git status --short`, and name the files explicitly in `git add` (no `git add .` / `-A`).
- If an existing test's expected value changes, justify the new value from the rule (inputs, window, estimate),
  not from what the code returned.
- Don't claim a guarantee ("can't drift", "always", "never") unless a check enforces it — name that check.
- Wait for the user's explicit "yes" before `git commit`.

## After the last commit

- Never offer to push. After the last commit, prepare the PR text with a "Known gaps" section. Claim only what
  happened: "each feat commit had a red run", not "each commit".
- Known gaps are only for what can't be done in this branch: the feature isn't built yet, the work is on a separate
  agreed card, or it needs the owner's decision. For anything else, fix it now. When a plan says "no test" or "Known
  gap", name the reason from this list, and propose the test or fix in the same message. Every Known gap names where
  and when it will be closed.

## Privacy — non-negotiable

- Real RezLynx exports contain guest names. They never enter the repo. Only `tests/fixtures/*.sample.csv` (anonymised) is committed.
- The importer must never read or store `GuestName`, rates, totals, GDS/CRS refs.
- Seed data uses fictional housekeeper names.
- No secrets in code; config via `.env` (git-ignored). `.env.example` will be added with the first env variable
  (`.gitignore` already has the `!.env.example` exception).
