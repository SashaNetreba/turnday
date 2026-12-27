import type { ReactNode } from 'react';

interface BadgeProps {
  /** `code` is for a code of the system, such as NO_STAFF; `neutral` for what needs no attention. */
  readonly kind: 'tight' | 'at-risk' | 'reserve' | 'seventh' | 'neutral' | 'code';
  readonly children: ReactNode;
}

/** A short label on a clean. The words carry the meaning, not the colour. */
export function Badge({ kind, children }: BadgeProps) {
  return <span className={`badge badge--${kind}`}>{children}</span>;
}
