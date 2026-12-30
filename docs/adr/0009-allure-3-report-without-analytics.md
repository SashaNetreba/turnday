# 9. Allure 3 HTML report, published without analytics

Date: 2026-12-30
Status: Accepted

## Context
API and E2E tests write raw Allure results, but nobody can read them without a report. ADR 0006 left the report out because
the Allure 3 CLI (3.33.0) brought open advisories and packages under 7 days old. Version 3.34.1 uses glob 15: with our
overrides its dependencies are at least 7 days old and bring no advisory that the repo doesn't already have (one, moderate,
in minimatch). The repo is public, so CI artifacts and a GitHub Pages site are public too. The generated report loads Google
Analytics, and 3.34.1 has no option to turn that off. Failed E2E tests attach traces: zip files with the page's content, its
network traffic and screenshots.

## Decision
A workspace package, `tools/allure-report`, builds the report with the Allure 3 CLI from the API, E2E, domain and importer
tests, also when tests fail. It removes the analytics code, and fails if an external script is left or an expected test suite
has no results. It builds two reports, each one self-contained HTML file:
- **Full report**, with all attachments: a CI artifact, for debugging.
- **Public report**, on GitHub Pages, from `main` only: no traces, videos or screenshots, because gitleaks can't check them
  inside the HTML. Only text attachments stay. A check fails if the public report holds any other attachment.

Nothing from a test run is uploaded or published before gitleaks has scanned it, with the rules of `.gitleaks.toml`. A finding
fails the job. The scan covers the raw results as well as both reports: gitleaks opens a trace that is a zip file, but not one
embedded in the HTML.

## Alternatives considered
- Allure 2 — needs Java in CI and on each machine.
- Only Playwright's HTML report — covers E2E only. It stays as a CI artifact for debugging failures.
- Report as a CI artifact only — hard to reach: a download needs a GitHub login, and the artifact expires after 14 days.
- Keep the analytics — every visitor's IP address goes to Google, which ADR 0008 already avoids for fonts.
- Scan only the generated report — misses a secret inside a trace.
- One report with all attachments, also on Pages — anyone could open traces and pictures that no check has read in that form.
- No attachments in any report — a failed E2E test is hard to debug without its trace.
- Publish only when all tests pass — the page would show an old green report while `main` is red.
- Trends across runs — the history has to be stored between CI runs; not worth it for this project.

## Consequences
- Good: one public page shows what is tested and whether it passes, for all product test levels.
- Good: the report makes no request to Google, and a check fails if an Allure update adds an external script.
- Good: the public page holds only text, which gitleaks can read.
- Trade-off: removing the analytics depends on Allure's generated HTML. An update can break it; the check then fails the build.
- Trade-off: a failed test on the public page shows its error but no trace. The trace is in the CI artifact, for 14 days.
- Trade-off: gitleaks reads text, not pictures. A secret or a guest name visible only in a screenshot is not found in the CI
  artifacts, which any GitHub user can download. The tests use only invented fixtures, and review has to keep it that way.
- Trade-off: the CLI adds over 100 development packages to keep up to date.
