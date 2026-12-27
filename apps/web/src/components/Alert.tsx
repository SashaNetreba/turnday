import type { ReactNode } from 'react';

interface AlertProps {
  /** `danger` is announced by screen readers at once (`role="alert"`); keep it for what must not be missed. */
  readonly kind: 'danger' | 'warning' | 'info';
  readonly title?: string;
  /** Larger text and a thick border: for what matters more than the rest of the page. */
  readonly large?: boolean;
  readonly children: ReactNode;
}

/** A message in a coloured box. The words must say what is wrong, so that nothing depends on the colour. */
export function Alert({ kind, title, large = false, children }: AlertProps) {
  return (
    <section
      className={`alert alert--${kind}${large ? ' alert--large' : ''}`}
      role={kind === 'danger' ? 'alert' : undefined}
    >
      {title !== undefined && <h2>{title}</h2>}
      {children}
    </section>
  );
}
