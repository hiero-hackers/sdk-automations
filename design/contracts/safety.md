# Safety Engine Contract

## 1. Action classes

| Class | Gate | Today's treatment |
|---|---|---|
| `observation` | `evaluateWrite` | Recorded, never applied. Needs no permission and no consent. |
| `humanFacingOutput` | `evaluateWrite` | The general rules decide. |
| `reversibleStateChange` | `evaluateWrite` | The general rules decide. |
| `clockTriggeredDestructive` | `evaluateDestructive` | Refused at the general gate — the warning and grace gates cannot be decided from one request (D52). |
| `immediatePreventive` | none | Refused everywhere until a request proves an immediate explanation and a simple maintainer reversal (D54). |

The engine derives a request's class from `INTENT_OPERATIONS`; a capability cannot declare or
elevate it. The warning-and-grace path a destructive act takes is
[`../guides/grace.md`](../guides/grace.md).

## 2. Precedence

Order is contract (D39, D52). Only the kill switch changes an outcome; the rest decide which code
is reported.

1. **Preflight**, before either gate: kill switch, then the authoritative precondition.
2. **Gate policy**: `evaluateWrite` refuses the two classes it does not own; `evaluateDestructive`
   refuses anything that is not clock-triggered destructive, then runs its own gates in order —
   recorded warning, warning-to-request match, plan validity, grace floor, grace elapsed, cancelling
   activity.
3. **General rules**, shared by both gates, in the order `GENERAL_RULES` lists them: observation,
   capability enabled, permissions, item open, item paused, human ordering known, timestamps valid,
   no newer human change, mode not disabled, mode not record-only. Both mode rules judge the
   requesting capability's effective mode, never the file's alone (`docs/configuration.md`).
4. Nothing objected — `apply`.

## 3. Refusal codes

<!-- generated: refusal-codes -->
| Code | Raised by | Meaning |
|---|---|---|
| `killSwitch` | intent preflight | An operator closed the gate; every returned intent is refused, including observation-class intents. Capability and resolver evaluation has already occurred (D117). |
| `wrongEntryPoint` | `write.ts` | A clock-triggered destructive request arrived at the general gate. |
| `preventiveGateUnavailable` | `write.ts` | The immediate-preventive class has no gate yet. |
| `capabilityDisabled` | general rules | The repository did not enable this capability. |
| `permissionMissing` | general rules | The installation lacks a grant the request requires. |
| `itemClosed` | general rules | The observed item is closed; a closed item accepts no capability write. Reported ahead of `itemBlocked`, because closure is terminal where a pause is not. |
| `itemBlocked` | general rules | A mapped `blocked` meaning pauses capability writes for this item. |
| `preconditionStale` | preflight | The authoritative precondition is unavailable, conflicted, or no longer holds. |
| `newerHumanChange` | general rules | A human changed the item at or after the cause; ties go to the human. |
| `humanOrderingUnknown` | general rules | Ordering evidence could not be established, which is a conflict and never an absence. |
| `invalidTimestamp` | general rules | The observation or human-change timestamp is not a finite time. |
| `modeDisabled` | general rules | The repository mode is `disabled`. |
| `wrongActionClass` | `destructive.ts` | A non-destructive request arrived at the destructive gate. |
| `noWarning` | `destructive.ts` | No recorded warning; a destructive action never occurs on first observation. |
| `warningRequestMismatch` | `destructive.ts` | The warning authorizes a different capability, target, change, or causal observation. |
| `invalidDestructivePlan` | `destructive.ts` | The plan carries a non-finite value, or a warning predating its observation or shorter than the full grace period. |
| `graceBelowFloor` | `destructive.ts` | The grace period is below `MIN_GRACE_HOURS`. |
| `graceRunning` | `destructive.ts` | The grace period has not fully elapsed. |
| `activityCancelled` | `destructive.ts` | The affected person provided qualifying activity during the grace period. |
<!-- /generated -->

*Severity: `packages/core/src/report/convert.ts`.*

**A person with repository permission may put an item wherever they like, and automation yields to
them.** Three rows are that one rule:

- `newerHumanChange`: a human change at or after the intent's cause wins, and a tie goes to the
  human. Ties are judged in whole seconds, the granularity GitHub dates a human change to (D221).
- `humanOrderingUnknown`: unavailable ordering is a conflict and never an absence. A webhook's
  delivery time is not evidence, because deliveries are delayed and reordered (D51).
- `invalidTimestamp`: a cause the platform cannot date cannot be compared with a human's.

The App owns only the exact values its mappings name, never every value under a prefix such as
`status:`. An unrelated or unknown label is left alone rather than repaired, and a position no
capability can prove is safe to change is a conflict that changes nothing.

## 4. Record-only codes

<!-- generated: record-only-codes -->
| Code | Raised when |
|---|---|
| `observation` | The request's class is `observation`. |
| `beforeSince` | The intent's `touchedAt`, or its occasion where it states none, predates the file's `since`: the effect is recorded, not applied. Never judged against the item's `updated_at`. |
| `modeRecordsOnly` | The capability's mode is `observe` or `dry-run`: its block's own `mode`, or the file's where the block states none. |
<!-- /generated -->

## 5. Which document rule maps to which code

Rules 6–10 cannot be decided from a single request and belong to
[`../guides/write-operations.md`](../guides/write-operations.md) §7.

| Rule | Code when it objects |
|---|---|
| 1 — the repository enabled the capability, and the capability's effective mode is active: its block's own `mode`, or the file's where the block states none | `capabilityDisabled`, `modeDisabled`, `modeRecordsOnly` |
| 2 — the installation has the required permission | `permissionMissing` |
| 3 — the capability supplied a dated cause and claimed state | `invalidTimestamp` |
| 4 — mutable preconditions rechecked before the write | `preconditionStale` |
| 5 — a newer human change is a conflict, and so is unknown ordering | `newerHumanChange`, `humanOrderingUnknown` |
| closure, pause and kill switches | `itemClosed`, `itemBlocked`, `killSwitch` |
| class routing | `wrongEntryPoint`, `preventiveGateUnavailable`, `wrongActionClass` |
