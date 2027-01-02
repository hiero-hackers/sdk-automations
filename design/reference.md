# Reference

Every table is generated from the code by `pnpm contracts`.

## 1. Facts

| Kind | Groups |
|---|---|
| `issue` | `locked`, `skills`, `assignees`, `links`, `command` |
| `pullRequest` | `assignees`, `links`, `review`, `readiness` |

## 2. Producers

| Producer | Kind | position | locked | skills | assignees | links | review | readiness | command |
|---|---|---|---|---|---|---|---|---|---|
| `issues` | `issue` | read | read | read | unread | unread | — | — | read |
| `issue_comment` | `issue` | read | read | read | unread | unread | — | — | read |
| `pull_request` | `pullRequest` | read | — | — | unread | unread | unread | read | — |
| `sweep` | `issue` | read | read | read | read | read | — | — | unread |
| `sweep` | `pullRequest` | read | — | — | read | read | read | read | — |

## 3. Resolvers

| Resolver | Input | Output |
|---|---|---|
| `linkedIssues` | `item` | `ItemRef[]` |
| `isAutomationActor` | `login` | `boolean` |
| `commitAttestations` | `item` | `CommitAttestation[]` |
| `mergeability` | `item` | `boolean` |
| `assigneesOf` | `item` | `string[]` |
| `openAssignments` | `login` | `{ item, meanings }[]` |
| `completedAssignments` | `login` | `{ item, skills }[]` |
| `configAtHead` | `item` | `ConfigAtHead` |
| `changesRequested` | `item` | `Date | null` |
| `reviewActivity` | `item` | `ReviewActivity` |
| `contributionCounts` | `login` | `ContributionCounts` |
| `noticesOn` | `item, capability` | `{ login, body }[]` |

## 4. Intents

| Operation | Desired | Idempotency | Action class | Permission |
|---|---|---|---|---|
| `postManagedComment` | `kind`, `topic`, `body`, `mention` | `nonIdempotent` | `humanFacingOutput` | `issues:write` |
| `applyMappedLabel` | `meaning`, `cause` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `assign` | `login` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `unassign` | `login` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `releaseAssignment` | `login` | `idempotent` | `clockTriggeredDestructive` | `issues:write` |
| `closePullRequest` | `reason` | `idempotent` | `clockTriggeredDestructive` | `pull_requests:write` |
| `lockIssue` | `reason` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `unlockIssue` | `reason` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `frameIssueBody` | `tier`, `header`, `footer` | `idempotent` | `reversibleStateChange` | `issues:write` |

## 5. Meanings

| Meaning | Flow | Capability-writable | Set by |
|---|---|---|---|
| `awaitingTriage` | issue | yes | `triageQueue` |
| `needsInfo` | issue | yes | — |
| `ready` | issue | yes | — |
| `inProgress` | issue | yes | — |
| `needsReview` | pull request | yes | `prDashboard` |
| `needsRevision` | pull request | yes | `prDashboard` |
| `readyToMerge` | pull request | yes | — |
| `blocked` | both | **no — human authority only (D79)** | — |

## 6. The workflow map

```mermaid
stateDiagram-v2
    [*] --> awaitingTriage: intakeObserved
    awaitingTriage --> ready: triageCompleted
    awaitingTriage --> needsInfo: informationRequested
    needsInfo --> ready: triageCompleted
    needsInfo --> [*]: humanClosed
    ready --> inProgress: contributorAssigned
    inProgress --> ready: lastContributorUnassigned, reclaimCompleted
    awaitingTriage --> [*]: humanClosed
    ready --> [*]: humanClosed, linkedMergeClosed
    inProgress --> [*]: humanClosed, linkedMergeClosed
```

```mermaid
stateDiagram-v2
    [*] --> needsReview: checksPassed
    [*] --> needsRevision: checksFailed, reviewRequestedChanges
    needsReview --> needsRevision: checksFailed, reviewRequestedChanges
    needsRevision --> needsReview: revisionResolved
    needsReview --> readyToMerge: reviewPolicySatisfied
    readyToMerge --> needsReview: approvalInvalidated
    readyToMerge --> needsRevision: checksFailed
    needsReview --> [*]: humanClosed, merged
    needsRevision --> [*]: humanClosed, merged
    readyToMerge --> [*]: humanClosed, merged
```

## 7. Refusal codes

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

## 8. Record-only codes

| Code | Raised when |
|---|---|
| `observation` | The request's class is `observation`. |
| `beforeSince` | The intent's `touchedAt`, or its occasion where it states none, predates the file's `since`: the effect is recorded, not applied. Never judged against the item's `updated_at`. |
| `modeRecordsOnly` | The capability's mode is `observe` or `dry-run`: its block's own `mode`, or the file's where the block states none. |

## 9. Settings constructors

| Constructor | Reads | Absent reads as |
|---|---|---|
| `flag({ default })` | a boolean | `default` |
| `duration({ default })` | a length of time, written 4h or 14d | `default` |
| `duration({ inherits })` | a length of time, written 4h or 14d | `inherited` |
| `count({ default })` | a whole number, zero or more | `default` |
| `text({ optional: true })` | a string | `null` |
| `text({ optional: false })` | a string | `problem` |
| `meanings()` | a list of mapped label meanings | `empty` |
| `logins()` | a list of GitHub logins | `empty` |
| `texts()` | a list of one-line texts | `empty` |
| `section(fields)` | a plain group of fields with no consent of its own | `default` |
| `block(fields)` | an enabled-block | `parked` |
