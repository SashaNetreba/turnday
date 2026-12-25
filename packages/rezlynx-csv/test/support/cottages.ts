import type { Cottage } from '@turnday/domain';

/** Seed reference data (docs/domain-model.md §3): 1–10 STABLE, 11/12/15 PREMIUM, 14 not schedulable, 13 missing. */
export const cottages: readonly Cottage[] = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((number): Cottage => ({
    number,
    type: 'STABLE',
    schedulable: true,
  })),
  ...[11, 12, 15].map((number): Cottage => ({ number, type: 'PREMIUM', schedulable: true })),
  { number: 14, type: 'STABLE', schedulable: false },
];
