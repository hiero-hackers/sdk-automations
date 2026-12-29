/** What one firing of the sweep may spend, and how long it may decide from a stored read. */

/** How many writes one firing may send before it carries the rest to the next (D167, D192). */
export const SWEEP_WRITE_CALLS = 20;

/** How long a change settles before the item is decided from a read (`2026-09-15T15-18-19-663Z`). */
export const REVIEW_SETTLE_MS = 60_000;

/** How long a stored read may be decided from, whatever `updated_at` says (`2026-09-15T15-24-19-397Z`). */
export const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60_000;
