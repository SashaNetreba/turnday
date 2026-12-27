# 8. Plain CSS with design tokens, and self-hosted Inter

Date: 2026-12-27
Status: Accepted

## Context
The web app had no stylesheet: browser defaults and one inline style. All screens from now on (login, schedule, team, bookings,
time reports, the housekeeper's phone) are built from the mockups in `docs/design/`, so they need shared colours, sizes and
components first (TURN-51). The mockups load Inter from Google Fonts, which sends each visitor's IP address to Google. The
app is small, has one developer, and its dependencies follow a 7-day rule.

## Decision
One plain stylesheet, `apps/web/src/styles.css`, linked from `index.html` and bundled by Vite. Its first part defines the
design tokens as CSS variables named by role (text, border, danger, …), and everything below uses only those. React components in
`apps/web/src/components/` give the classes their markup and roles. Inter comes from the npm package
`@fontsource-variable/inter`, pinned to an exact version, and is served from our own site.

## Alternatives considered
- Tailwind — a build plugin and a vocabulary of its own for a handful of components; the mockups are plain CSS already.
- CSS modules — scoped class names solve a clash this app doesn't have, and split the styles over many files.
- CSS-in-JS or inline styles — no hover, focus or media queries inline; a library adds runtime code.
- A component library (MUI, Radix) — would have to be restyled to match the mockups, with many transitive packages.
- Google Fonts — a request to a third party on every visit.
- Font files copied into the repo — works, but nobody would notice updates; Dependabot covers the package.

## Consequences
- Good: a colour changes in one place, and the E2E tests can compare an element with a token instead of a fixed colour.
- Good: an E2E test measures the contrast of all text on the page's main states against WCAG AA (4.5), and another fails if
  the page requests anything from another server.
- Trade-off: class names are global. Components use one prefix each (`.button`, `.alert`) to avoid clashes; no tool checks it.
- Trade-off: nothing stops a colour written outside the tokens; review has to catch it.
- Trade-off: the contrast test sees only the states it opens. A new screen has to be added to it.
