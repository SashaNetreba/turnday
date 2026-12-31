# Turnday — housekeeping scheduler

Portfolio project: a scheduling and time-tracking app for a small cottage resort.
Bookings come from Guestline RezLynx (CSV export today, API later).
The domain rules are in `docs/domain-model.md` — read it before changing anything in `packages/domain`.

## Architecture (hexagonal / ports & adapters)

Layout (ADR 0005, 0006). Built today: the domain, the RezLynx CSV importer, and a walking skeleton (CSV upload → week
grid) in `apps/api` + `apps/web` with a fixed seed instead of a database.

```
apps/web          React + Vite manager page (upload CSV, pick a week, week grid); housekeeper PWA later
  src/{components,schedule}/, src/styles.css   base components, the week grid and panels, the one stylesheet (ADR 0008)
apps/api          NestJS REST API — thin: validates input, calls the domain, maps errors; seed in src/seed.ts until TURN-10
packages/domain   pure TypeScript business logic — NO framework, NO I/O, NO Date.now()
  src/{time,tasks,staff,plan,assign}/   pipeline steps; src/index.ts is the only public entry point
  src/access/                           who may do what (R19–R26a), beside the pipeline; not enforced by the API yet
  test/{rules,unit,support}/            rule tests, helper unit tests, fixtures
packages/rezlynx-csv  RezLynx Guest List CSV → bookings + import warnings (reads only BookRef, Arrival, Departure, RoomID, and
                      RoomType for a check; RoomType is never stored)
packages/<adapter> later adapters, one workspace package each: Prisma/PostgreSQL, RezLynx API
tests/e2e         Playwright E2E (@turnday/e2e), Chromium only
tools/allure-report  builds the Allure HTML reports, without analytics (ADR 0009)
```

Hard rules:
- `packages/domain` must not import from `apps/*`, Prisma, NestJS, React or Node built-ins (`fs`, `http`). This is enforced by dependency-cruiser in CI — never weaken that config to make a build pass.
- Domain folders depend one way: `time ← tasks, staff ← plan ← assign` (a step may import any lower step; `tasks` and
  `staff` never import each other). `access` imports none of them, and none imports it. Enforced by dependency-cruiser
  (`pnpm arch`, rules `domain-*`, ADR 0005).
- The domain talks to the outside world only through **ports** (interfaces) defined in `packages/domain`. Adapters implement them.
- Time is passed in, never read from the system inside the domain. A `Clock` port is planned; it comes with the
  API/adapters. Store UTC, display Europe/London.
- `apps/web` imports only types from `@turnday/domain` (`pnpm arch`, rule `web-types-only-from-domain`). A value the page needs,
  such as the shift limit (R9a), comes in the API's answer.
- Every business rule in `docs/domain-model.md` has an ID (R1, R5c…). Domain and importer tests reference that ID in their
  name. An API test title carries an ID only when the test proves that rule; E2E titles carry none (`docs/test-strategy.md`).
  The seed's reserve id `R0` looks like a rule ID to the matrix (`H0`–`H4` don't): a title that names it starts with its rule
  ID and a colon (`R18: reserve R0 …`), or doesn't name it.

## Design (web page)

- The reference is `docs/design/mockups/manager-week-v2.png`. `docs/design/README.md` lists where the app differs on purpose:
  update that list in the same commit as the change.
- Plain CSS in `apps/web/src/styles.css`: use its tokens, no colour or font size of your own, no inline styles, no CSS
  framework (ADR 0008). Use the components in `apps/web/src/components` before writing a new one.
- Text needs a contrast of 4.5, input borders 3 (WCAG AA). `tests/e2e/design.e2e.ts` checks the page states listed there: add a
  state when you add a new kind of cell, badge or message.
- Show a visual change as screenshots next to the mockup before asking to commit. Invented fixtures only.

## Commands

- `pnpm install` — install
- `pnpm lint` / `pnpm typecheck` — static checks
- `pnpm test` — unit + property tests (Vitest + fast-check)
- `pnpm arch` — architecture check (dependency-cruiser)
- `pnpm verify` — lint + typecheck + arch + unit/property tests (run before every commit)
- `pnpm test:matrix` — runs the domain, importer and API tests and regenerates `docs/traceability.md`; commit it (CI and
  pre-push fail if it is stale)
- `pnpm build` — builds the packages (`tsc -b`) and the web page (Vite)
- `pnpm dev` — API on :3000 and the Vite dev server (proxies `/api`) in parallel
- `pnpm test:api` — API tests (Supertest on the Nest testing module, no Docker; Testcontainers comes with TURN-10)
- `pnpm test:e2e` — builds, starts API + `vite preview`, runs Playwright. Once per machine:
  `pnpm --filter @turnday/e2e e2e:install` (never `pnpm exec playwright install`). `pnpm test:e2e:ui` opens UI mode.
- `pnpm test:allure` — domain and importer tests with Allure results, for the report; `pnpm test` writes none for them.
- `pnpm report` — builds two Allure HTML reports from `allure-results/`, which these, the API and the E2E tests write (ADR 0009):
  `allure-report/full/` with all attachments, `allure-report/public/` with text attachments only. It fails, and leaves no
  report, if gitleaks finds something or the folder holds more than one run. Upload or publish test output only after
  `tools/gitleaks/scan.sh output <folder>`.
- `pnpm report:local` — deletes `allure-results/`, runs the domain, importer, API and E2E tests, then `pnpm report`, also when
  tests fail.
- `brew install gitleaks` — once per machine; without it the pre-commit and pre-push hooks fail. The version
  and checksum CI uses are pinned in `tools/gitleaks/version.env` (Dependabot doesn't update it): bump both by hand, to a
  release at least 7 days old. The hooks warn, without failing, if the local version differs.
- `bash tools/gitleaks/self-test.sh` — proves the rules still catch bad samples; run it after changing `.gitleaks.toml`
  or `tools/gitleaks/` (CI runs it every time).

## How we work

- Test first for domain logic: write the failing test, then the code.
- Small commits, Conventional Commits (`feat(domain): …`, `test(importer): …`, `docs(adr): …`).
- Significant technical decisions get an ADR in `docs/adr/` (use the `/adr` skill).
- Prefer plain functions and small types over classes in the domain.
- No `any`. `strict: true` in every tsconfig.
- Run repo tools through `pnpm` scripts, never `npx` or `pnpx`. Those two, `pnpm exec` and `pnpm dlx` (with any options)
  and a bare `pnpm <tool>` such as `pnpm prettier` ask first: ask rules in `.claude/settings.json`, checked by
  `guard.test.ts`. A new dependency that installs a command needs its own ask rules; the same test fails without them.
- One plain command per Bash call: no `cd`, loops or `bash -c` when separate calls will do. Every part of a compound
  command must be allowed, or the whole line waits for approval.
- If a script stops because `node_modules` is out of date (`verifyDepsBeforeRun: error` in `pnpm-workspace.yaml`), run
  `pnpm install --frozen-lockfile`.
- Run mutants only in a copy of the repo in the scratchpad, never in the repo itself:
  - Copy every tracked and new file, including `pnpm-lock.yaml` and `pnpm-workspace.yaml`, but no git-ignored ones
    (`node_modules`, `.env`, `private/`). Run `git init` in the copy: `prepare` installs the git hooks there.
  - Run `pnpm install --frozen-lockfile --offline` inside the copy. If it fails, stop and ask the user.
  - Never symlink or share the repo's `node_modules`: pnpm then installs through the link and changes the repo's packages.
  - Run the tests unmutated first (the control). If the control isn't green, the mutant results don't count.
- Git hooks (`lefthook.yml`) and a Claude Code Bash guard (`.claude/hooks/guard-bash.js`) enforce the gate and block
  push. Never bypass them (`--no-verify`, `commit -n`, `LEFTHOOK=0`, `core.hooksPath`, `lefthook uninstall`).
- The guard also blocks commands that discard work (git reset, restore, checkout, switch -f, clean, stash drop/clear,
  branch -D); ask the user to run them in their own terminal. Switch branches with `git switch`. It blocks Bash
  writes into `.git/` and into the files the gate depends on (`.claude/`, `lefthook.yml`, `.github/`, …): change
  those with the Edit tool, which asks the user. Deleting or moving them is blocked too, also with `git rm`, `git mv`
  or node and python code.
- `rm`, `mv`, `cp` and `unlink` on repo files ask the user: by an ask rule, or by the guard where no rule matches
  (`bash -c`, `find -exec`, `xargs`, `/bin/rm`, a script file outside the repo). `find … -exec rm` and
  `find … -delete` are blocked when a start path is or contains protected files (`find . …`): the guard can't tell which
  files `find` will match. Start in a narrower folder.
- Change repo files with the Edit or Write tool, or with a package script (`pnpm format`, `pnpm test:matrix`), never
  from the shell. The guard blocks the usual ways to write one: redirections, heredocs, `tee`, `sed -i`, `perl -i`,
  `dd`, `truncate`, `rsync`, `install`, `patch`, `git apply`, git's `--output`, and node, python or shell code, also in
  a script file outside the repo.
  - Write logs and other output to the scratchpad, with absolute paths.
  - If the guard can't tell where a write goes or can't read a script, it asks the user (in auto mode it blocks). That
    includes every perl, ruby or awk script file outside the repo: the guard doesn't read those languages.
  - The guard catches habits and mistakes; it is no sandbox. "Not detected" in `tools/claude-hooks/src/guard.ts` lists
    known ways past it, also for `git push` and the hooks. Not being blocked is no permission.

## Before every commit

- Show the red run (the new test failing for the right reason) and the green run.
- A change in `apps/` or `packages/rezlynx-csv` also shows `pnpm test:api`; a change in `apps/web` also `pnpm test:e2e`.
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
- Two checks enforce this: gitleaks (`.gitleaks.toml`, in pre-commit, pre-push and CI) and
  `packages/rezlynx-csv/test/fixtures-anonymised.test.ts` (fixture content; no documents or spreadsheets outside the fixtures).
- If gitleaks blocks a commit: never bypass it, and don't paste the file's content anywhere. The output names the file,
  line and rule.
  - Real guest data: the user unstages the file (`git restore --staged <file>`) and moves it out of the repo.
  - A secret: remove it from the code, and replace it with a new one if it was ever pushed.
  - A false positive: narrow the rule in `.gitleaks.toml` with the user's OK and add a self-test case. No `gitleaks:allow`
    comments (ignored) and no `.gitleaksignore`.
- If pre-push or CI finds it, the data is already in a commit; deleting the file later doesn't remove it. Stop and tell the
  user: the history must be rewritten, and after a push it counts as published.
- The importer must never read or store `GuestName`, `CreatedBy` (staff logins), rates, totals, GDS/CRS refs.
- Seed data uses fictional housekeeper names.
- No secrets in code; config via `.env` (git-ignored). `.env.example` will be added with the first env variable
  (`.gitignore` already has the `!.env.example` exception).
