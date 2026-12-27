import type { ReactNode } from 'react';

/**
 * Every manager page: the black header with the menu, and the page below it. The menu shows only screens that exist, so
 * a new screen adds its own link. Plain links, not a list: the mockup has none, and E2E tests count the page's lists.
 */
export function PageShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="shell-header">
        <span className="shell-brand">Turnday</span>
        <nav className="shell-menu" aria-label="Main menu">
          <a href="/" aria-current="page">
            Schedule
          </a>
        </nav>
      </header>
      <main className="shell-main">{children}</main>
    </>
  );
}
