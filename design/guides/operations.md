# Operations — what runs today

> **What runs, and who can stop it.** The Action runs in a repository's own workflow: one run per
> event, and one per scheduled sweep. Nobody hosts or operates anything, so the controls are the
> repository's own. Measured answers live in [`../findings/`](../findings/).

## 1. The records

- The run is the record: its job summary says what was decided and why, and its log carries every
  event. Both are kept for as long as the repository keeps workflow runs.
- The store lives in memory for one run and is gone at exit. Only the sweep's cursor is carried to
  the next run, as an artifact the workflow uploads (D248).
- A warning that promises an action is carried in the managed comment's marker, so a later run
  reads it from GitHub.
- **Repository comments are user-facing output, never the operational audit record.**

## 2. Pacing

- **The adapter is the only component handling rate-limit and retry behaviour.**
- **Capabilities never implement a private retry loop.**
- The adapter records primary and secondary rate-limit headers, one slot per pool.
- It uses conditional reads where supported and paginates every list operation.
- It paces writes and applies bounded backoff.
- A run spends one allowance: each pool's own reported limit, in GitHub's units and over GitHub's
  window (D192, D193).
- `SWEEP_WRITE_CALLS` caps one sweep's writes at 20 (D167), and `CONTENT_CREATION_HOURLY` caps one
  run's new comments at 400.
- It stops retrying when GitHub's response says waiting is required, and after a secondary limit
  it sends nothing at all until the wait has passed (D224).
- Measured budgets (Q10):
  [`../findings/endpoint-permission-matrix.md`](../findings/endpoint-permission-matrix.md).

## 3. Kill switches

| Switch | Stops | How |
|---|---|---|
| Workflow | every run | disable the workflow or remove its file ([Installing](../../docs/installing.md#turning-it-off)) |
| Arming | every write | `arm-writes` absent or `"false"`: `active` is decided as `dry-run` |
| Repository mode | one repository's approved effects | the file's `mode`, or one block's own (D236) |
| Capability | one capability, leaving others alone | `capabilities.<name>.enabled: false` or omission |
| Item-level pause | every capability write on an item | mapped `blocked` meaning → `itemBlocked` |

- A mode or capability change takes effect at the next run that reads the file.
- The item pause is global to all capabilities rather than profile-selective (D117).
- The `killSwitch` refusal stays in the engine's vocabulary; nothing in the Action sets it (D257).

## 4. Before the App writes to a repository it does not own

- Old and new automation must never write the same managed state at the same time (Q7).
- Every pilot repository needs an inventory first: old triggers · permissions · state writes ·
  effect writes · how the old writer is disabled · how the change is rolled back.
- A migration mapping may translate old labels or fields into internal meanings. It stays specific to
  that repository and never becomes universal platform policy.
- A renamed mapped label stops that capability's label work and is reported; the App does not
  recreate the old label, guess the new name, or change existing items.
