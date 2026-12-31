# Test strategy

How Turnday is tested, what each level proves, and what is still planned.
Business rules (R1, R5a, …) and invariants (§6, numbered) are defined in [domain-model.md](domain-model.md).
Which tests cover which rule is listed in the generated [traceability matrix](traceability.md).

## Test levels

| Level | What it proves | Tool | Status | Command |
|---|---|---|---|---|
| Static | Types are sound (`strict`, no `any`), lint rules hold, the domain never reads the system clock | TypeScript, ESLint (`strictTypeChecked`, `no-restricted-syntax` for `Date.now()` and argument-less `new Date()`) | exists | `pnpm lint`, `pnpm typecheck` |
| Secrets and guest data | No secret and no RezLynx guest list is committed; fixtures hold only invented guests | gitleaks (`.gitleaks.toml`), Vitest (`fixtures-anonymised.test.ts`) | exists | git hooks and CI; `bash tools/gitleaks/self-test.sh`, `pnpm test` |
| Unit — example | One rule, one concrete scenario with readable dates and times (e.g. "Fri 13 Nov, cottage 5") | Vitest | exists | `pnpm test` |
| Property-based | An invariant from §6 holds for any generated week of bookings and overrides | Vitest + fast-check | exists | `pnpm test` |
| Architecture | `packages/domain` stays pure: no apps, Prisma, NestJS, React or Node built-ins; no cycles; folders depend one way (`time ← tasks, staff ← plan ← assign`, ADR 0005) | dependency-cruiser | exists | `pnpm arch` |
| Traceability | Every rule and invariant is linked to passing tests; uncovered ones are listed | `tools/traceability` (domain, importer and API Vitest JSON reports + domain-model.md) | exists | `pnpm test:matrix` |
| Mutation | Tests actually fail when domain code is changed — no vacuous passes | Stryker (ADR 0002) | planned | — |
| Integration | Adapters work against real input and infrastructure: RezLynx CSV importer on `tests/fixtures/*.sample.csv` (exists); Prisma on PostgreSQL (planned, TURN-10) | Vitest; Testcontainers with TURN-10 | partly | `pnpm test` |
| API | REST endpoints validate input, call the domain and map errors (`POST /api/schedule`) | Supertest on the Nest testing module, no Docker; Testcontainers with TURN-10 | exists | `pnpm test:api` |
| E2E | The manager page works end to end in a browser against the built API (upload → week grid), and its texts have enough contrast (WCAG AA); housekeeper PWA later | Playwright, Chromium only | exists | `pnpm test:e2e` |
| Manual / UAT | The schedule makes sense to a manager for a real-looking week; start/stop works on a phone | Exploratory session with the anonymised sample week | planned | — |

`pnpm verify` (lint + typecheck + arch + unit/property tests) runs in CI on every push and pull request.
CI then runs `pnpm test:matrix` and fails if the committed `docs/traceability.md` differs from the regenerated one.
The `api` and `e2e` CI jobs run `pnpm test:api` and `pnpm test:e2e`; pre-push runs `pnpm test:api` locally.
The `gitleaks` CI job runs the self-test and scans the history and the files.

The matrix reads three test reports: domain, importer and API. Its **Levels** column says where a rule's passing tests are.
`domain` alone does not show that the API applies the rule: `isAllowed` (R19–R26a) is tested, but no endpoint asks it yet.

- **An API test title carries a rule ID only when the test proves that rule** at the API, in the form below. Otherwise it has
  no ID and is listed under "Tests without a rule or invariant", like the importer's tests without one.
- **E2E test titles carry no rule IDs:** the matrix doesn't read their report, so an ID there would credit nothing.

The API-only policy (Monday week start, ADR 0006) has no rule ID and is covered by API tests. The import warnings without a
rule ID (domain-model §8) are covered there and in the importer's tests. The findings of R17 are tested in the domain; their
messages, their place before the other warnings and the two required export dates are tested at the API and E2E levels.

How the E2E tests check the page's design (`tests/e2e`):

- **By role and text, as a screen reader finds it.** A clean is found by its row header (housekeeper) and column header (day)
  with `gridCell` in `week-grid.ts`, so these tests also need the grid to stay a real table.
- **No colour values in a test.** The contrast test (`contrast.ts`) calculates each text's ratio from the computed colours: at
  least 4.5, and 3 for the borders of input fields. The alert test reads the design tokens at run time.
- **A made-up API answer for what the real API can't return yet** (`made-up-schedule.ts`): tight and at-risk cleans, and all
  shortfall reasons. It is typed with the domain's types, so `pnpm typecheck` fails when the domain gets a new reason and it
  has no example here or no sentence on the page. Its shift limit is 5, not R9a's 6, so a number written into the page shows.

## Secrets and guest data

- **gitleaks** runs through `tools/gitleaks/scan.sh`: staged changes in pre-commit, the local branches' history in pre-push,
  history and files in the CI job `gitleaks`. It uses the default secret rules plus two for the RezLynx Guest List: its
  header and its rows. The script fails if gitleaks is missing or git can't read the repo.
- **The self-test** (`tools/gitleaks/self-test.sh`, first in the CI job) builds bad samples with an invented guest at run time
  and expects each rule to catch them. If a rule stops matching, CI goes red. No bad sample is stored in the repo.
- **The fixture test** covers what gitleaks doesn't: `tests/fixtures/*.sample.csv` is exempt from the two guest list rules, so
  the test checks every guest name and staff login (`CreatedBy`) against a fixed list of invented ones, and that booking
  refs, rates and GDS/CRS refs are invented too. A fixture must have one of the two known headers (21 or 23 columns,
  domain-model §8); with any other header it fails. It also rejects document and spreadsheet files anywhere else. It reads the staged version of each file and
  reports file, line and column, never the value, because CI logs are public.
- **Not detected, so review must catch it:** a guest name typed into code or text, a screenshot that shows real guests, a
  binary export renamed to another extension, and rows pasted without their header from an export whose columns come in
  another order (the row rule expects BookRef, guest name, folio, arrival, departure; a whole file is caught by its header).

## Reports

- API (allure-vitest) and E2E (allure-playwright) tests write raw Allure results to `allure-results/`. Domain and importer tests
  do so only with `pnpm test:allure` (`ALLURE_RESULTS=1`), so git hooks and mutant runs write none for them. CI uploads them
  as artifacts, together with Playwright's HTML report (and traces on failure), kept 14 days. The CI job `report` builds the
  Allure report from them, also when tests failed, and uploads the full one as `allure-report`.
- CI uploads test output only after `scan.sh output` or `pnpm report` found nothing in it, because artifacts of a public repo
  are public. `ci-uploads.test.ts` reads the workflows and fails if an upload doesn't wait for its scan.
- `pnpm report` (`tools/allure-report`, ADR 0009) builds two self-contained pages from `allure-results/`:
  `allure-report/full/` with all attachments, for debugging, and `allure-report/public/` with text attachments only, for
  publishing. The CI job `pages` publishes the public one at <https://sashanetreba.github.io/turnday/> after each push to
  `main`, also when tests failed.
- `pnpm report` fails, and leaves no report behind, if
  - the domain, importer, API or E2E tests have no results,
  - a test has more than one result: `allure-results/` then holds several runs, and `pnpm report:local` clears it first,
  - gitleaks finds a secret or guest data in the raw results or in the built pages,
  - a page loads anything from another server (Allure's page has Google Analytics; the tool removes it),
  - the public page holds a file that isn't text, by its name or its content: a trace, a screenshot, a video.
- Its tests run the real Allure CLI on made-up results, so an Allure update that changes the page fails them. Three plant a fake
  secret or a control and run the real gitleaks, also in the CI job `verify`; without gitleaks they fail.
- **Not detected:** a secret visible only in a picture. The full report and the raw results can hold screenshots.
- `eslint-plugin-react-hooks` was dropped because 9 of its transitive packages were under 7 days old; it can come back
  later under the 7-day rule.

## Principles we follow

- **Doc first.** A rule is written or changed in `docs/domain-model.md` (with its ID) before any test or code. A rule that
  must hold for every schedule also gets an invariant in §6.
- **Red before green.** The test is written first and run; it must fail for the right reason before the code is written.
- **A property test per invariant.** Every invariant in §6 gets a fast-check property; example tests pin the concrete cases.
- **Determinism.** The domain never reads the clock (time is passed in; a `Clock` port is planned and comes with the
  API/adapters), so the same input gives the same output. Example tests use fixed dates. fast-check runs without a
  fixed global seed, so each run explores new inputs; when a property fails, fast-check prints the seed and path, and
  the failure is replayed with them.
- **Vacuous-pass check by mutation.** A green test only counts if it can go red: after green, the code under test is
  deliberately broken and the test must fail. Today this is done by hand; Stryker will automate it (planned).
  - **One mutant per rule criterion, in the real code.** Each criterion of a rule (each condition, tie-break or
    exception in its text) is proven only by a mutant that removes that criterion from the domain code and turns a
    test red. A red run against a stub or a not-yet-written function does not count.
    - A mutant counts only if the test fails on the rule it names. Read the failure message: if it fails through an
      unrelated check (e.g. a shift counter instead of "the schedule is unchanged"), the criterion is not proven —
      add a direct assertion or say so in Known gaps.
  - **Properties must fail 10/10.** A property test is run alone 10 times against its mutant and must fail every time.
    If it does not, the generator gets a focused branch for the boundary (e.g. the last day of the week, a check-in at
    14:29 / 14:30 / 14:31) until it does.
  - **Check which function a property runs.** A property only covers the code its arguments reach: a property on
    `planWeek` does not see what `scheduleWeek` does afterwards (assignment, R9a, R7a, R5h). Before citing a property as
    coverage, check what it calls, and prove it with a mutant in that function.
- **Success only by exit code.** A check passes when its exit code is 0 — never by reading or grepping its output.
- **Changed expectations are justified from the rule.** If an existing test's expected value changes, the new value is
  derived from the rule (inputs, window, estimate) and shown in review, not copied from what the code returned.

## Test naming convention

Tests reference rule and invariant IDs **in the test title**, so the traceability matrix can match them reliably.

| Kind | Form | Example |
|---|---|---|
| Example test, one rule | `R<id>: <behaviour>` | `R5a: a LATE_CHECKOUT beats the booking checkoutTime` |
| Example test, several rules | `R<id> / R<id>: <behaviour>` | `R1 / R2 / R3: RezLynx sample week 13–19 Nov 2026` |
| Property test | `invariant <n> / R<id>: <property>` | `invariant 12 / R5: earliestStart is always on the departure date` |

- Only the IDs **before the first colon** count. The prefix must consist of IDs alone, separated by ` / ` or `,`.
  The text after the colon is the behaviour: mentioning another rule there (`R6: … (R8 raises it later)`) gives R8
  no coverage, so the matrix can't show coverage a test doesn't have.
- A title whose prefix is not only IDs credits nothing and is listed as non-conforming (`prefix is not only IDs`).
  Watch out for times: in `R5f Monday check-in 14:30 waits`, the first colon is inside `14:30`. Times belong after the
  colon: `R5f: a Monday check-in at 14:30 waits`.
- A title with IDs but no colon credits nothing and is listed as non-conforming (`IDs but no colon prefix`).
- The seed's reserve id `R0` looks like a rule ID to the matrix; the regulars' ids `H0`–`H4` don't. A title that names `R0`
  starts with its rule ID and a colon (`R18: reserve R0 …`), or doesn't name it (`the seed team of 5 regulars and 1 reserve`).
- Rule IDs are whole tokens: `R5` never matches `R5a`, and `R5a` never matches `R5`.
- Invariants are written `invariant <n>` (lowercase), once per invariant: `invariant 11 / invariant 12`, never
  `invariants 11, 12`, `Invariant 11` or `inv 11`. Such near misses are reported as non-conforming.
- IDs in a `describe` title are context for the reader and are never counted.
- A test that references an ID that doesn't exist in `domain-model.md` makes `pnpm test:matrix` fail.
- Tests without any ID (e.g. the max-flow unit tests in `test/unit/`) are allowed, and they are listed in the matrix.

## Traceability is not adequacy

The matrix shows **traceability, not test quality**. A passing test named `invariant 11: …` counts as covering
invariant 11 even if its assertions are weak or check nothing. The matrix answers "is every rule linked to a test?",
not "would these tests catch a bug?". Test quality is checked by the vacuous-pass check above and, once it is set up, by
mutation testing (Stryker).

Only **passing** tests count. Skipped and todo tests are listed separately and don't count as coverage.

## How to run

Requires Node **>= 22.18** (`engines` in `package.json`, enforced by `engine-strict`): `pnpm test:matrix` runs a
TypeScript file directly with Node's built-in type stripping. `.nvmrc` stays on `22` so CI gets the latest 22.x patches.

| Level | Command | Notes |
|---|---|---|
| Everything required before a commit | `pnpm verify` | lint + typecheck + arch + unit/property tests |
| Lint / types | `pnpm lint`, `pnpm typecheck` | |
| Unit + property tests | `pnpm test` | all workspace packages |
| One domain test file | `pnpm --filter @turnday/domain test test/rules/R5a.time-overrides.test.ts` | no `--` before the file: with it, every file runs |
| Domain coverage | `pnpm --filter @turnday/domain test:coverage` | line/branch coverage, not mutation |
| Architecture | `pnpm arch` | |
| Traceability matrix | `pnpm test:matrix` | runs the domain, importer and API tests, writes `docs/traceability.md`; commit the result |
| Importer (integration on the sample) | `pnpm --filter @turnday/rezlynx-csv test` | also part of `pnpm test` |
| API | `pnpm test:api` | Supertest, no Docker |
| E2E | `pnpm test:e2e` | once per machine first: `pnpm --filter @turnday/e2e e2e:install` |
| E2E, interactive | `pnpm test:e2e:ui` | Playwright UI mode, same API + `vite preview` servers |
| Allure report | `pnpm report:local` | deletes old results, runs domain, importer, API and E2E, builds both reports; `pnpm report` only builds them |
| Mutation, Prisma integration | — | planned, see the table above |
