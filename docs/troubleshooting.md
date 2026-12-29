# Troubleshooting

> The Action is pre-1.0 and running in a pilot. A repository adopts it with two files; these pages describe what it does today.

Every decision the App makes carries a code, and so does every write that did not land; every code
is in the first four tables below. The most common question — "why didn't it act here?" — is almost
always answered by the first table: the App prefers doing nothing over doing something you didn't
ask for. The last table is for the records it writes when it never got as far as a decision.

*The test suite locks the code membership and severity grouping on this page against the implementation
on every commit. The plain-language explanations still require review.*

## Reading a run

An Action run writes a job summary that lists each item's decisions and effects with the codes
below. For `capabilityExempted`, check the last table to see which rule applied.
If a run fails, the summary names the event that failed. GitHub can delay or skip a
scheduled run, so a reminder or release may arrive late.

## A pull-request run never started

A run of the workflow on a pull request that ends as **Startup failure**, with no job, was refused
by GitHub before the Action ran: on a public repository `pull_request_target` needs an Actions
policy, and the run's own page says so. The pull request is still handled, by the next sweep. To
stop the failed runs, remove the trigger or allow the event, as
[Installing](installing.md#pull-requests) describes.

## It did nothing on purpose

Nothing to fix — this is your configuration, or our caution, behaving as specified.

| Code | In plain terms |
|---|---|
| `killSwitch` | The intent-level emergency gate is on; returned intents are refused after capability evaluation |
| `modeDisabled` | Your file says `disabled`; enabled capabilities may be evaluated, but every screened intent is refused |
| `beforeSince` | The pull request was neither opened nor pushed to since the `since` date in your file, so the action is recorded, not applied. The job summary counts these per capability. A push brings it into coverage on the next run; a label or an edit does not. To cover older pull requests, move `since` earlier or remove it |
| `modeRecordsOnly` | The capability runs in `observe` or `dry-run` — its block's own `mode`, or your file's when the block states none, and the message says which. Both record the action instead of applying it, and `dry-run` also names what it would have done in a `wouldApply` line beside this one |
| `observation` | It was only ever a read; there was nothing to apply |
| `capabilityDisabled` | The capability is `enabled: false` (or absent) in your file |
| `itemBlocked` | A human marked the item `blocked`, so the App keeps its hands off |
| `itemClosed` | The issue or pull request is closed or merged; the App stops there |
| `newerHumanChange` | Someone edited the item after the App decided — your edit wins |
| `preconditionStale` | The authoritative current state was unavailable, conflicted, or no longer matched the requested precondition, so the App stopped |
| `graceRunning` | The App warned, and is waiting out exactly the grace it announced before it acts |
| `activityCancelled` | Activity during the warning period cancelled the destructive action |

## It needs something from you

| Code | What to do |
|---|---|
| `permissionMissing` | The installation lacks a permission; the message names the exact grant |
| `humanOrderingUnknown` | The App could not tell whether a human acted after it, so it chose not to act — usually a delivery gap; if it persists, tell us |

## It decided, and the write did not land

These are the applier's own codes, below any verdict: the act was approved and the call did not
land. Nothing is lost — the sweep meets the effect again — except where the row says a person or
your file has to move.

| Code | In plain terms |
|---|---|
| `leaseHeld` | A live worker holds this effect's lease, so this pass did nothing; the next one asks again |
| `sweepRequestCap` | The run's allowance for one of GitHub's pools — the detail names which — was spent, so the act was held back until that window resets |
| `sweepWriteCap` | This tick had spent the writes one sweep may send, so the act was held back; the next tick decides it again |
| `rowUnreadable` | The ledger's bytes for this call could not be read, so the call is closed and nothing was resent |
| `ledgerInconsistent` | The ledger holds a history the App cannot read as one effect; clearing it is a person's job |
| `configurationChanged` | Your `sdk-automations.yml` changed after this effect started, so nothing more was sent under the file it began under |
| `identityMissing` | The approved effect carried no managed-comment identity to post under — a defect; please open an issue with the code |
| `labelUnmapped` | Your file maps no label to the position this capability wants, or to the one being displaced; the App never guesses a label name |
| `itemUnreadable` | The item could not be read at apply time, so the live re-check could not run; re-tried each sweep |
| `externalsUnavailable` | The apply-time facts — grants, kill switch, human ordering — could not be built; re-tried each sweep |
| `writeConflict` | GitHub refused the call as conflicting: nothing landed and nothing will, so the effect is settled |
| `writeForbidden` | GitHub refused the call outright; the effect is settled, and a `permissionMissing` refusal is the grant you can fix |
| `writeRetryLater` | GitHub asked for a wait, or this hour's content-creation ceiling was reached; the call stays open and a later pass resumes it |
| `writeUnknown` | Whether the call landed could not be established; nothing is resent until a read of GitHub settles it |
| `writeUnsupported` | The platform has no confirmed endpoint for this write yet; the intent stands and is re-tried each sweep |
| `postconditionUnconfirmed` | GitHub accepted the call, but the read-back did not confirm the state it should have left behind |
| `commentBudget` | Three comments opening with the App's marker had already been created on this item in the last day, so this one was held back until tomorrow; a comment it rewrites in place never counts. A comment counts by its marker, whoever wrote it, so another workflow's comment under the same login does not ([Installing](installing.md#another-token)) |

## It should never happen

These indicate a defect in a capability or the platform — never in your configuration. If you see
one, please open an issue with the code.

`wrongEntryPoint` · `preventiveGateUnavailable` · `invalidTimestamp` · `wrongActionClass` ·
`noWarning` · `warningRequestMismatch` · `invalidDestructivePlan` · `graceBelowFloor`

## It never got as far as deciding

These are not decision codes. They are the kinds of record the App stores when it finishes a delivery
without deciding anything, so no capability, item or intent is named in them — the cause is the file
or the delivery, not the work.

| Kind | In plain terms |
|---|---|
| `configRejected` | Your `sdk-automations.yml` did not parse or did not validate; the errors are named in [Every way the file can be wrong](configuration.md#every-way-the-file-can-be-wrong), and redelivering the same event cannot repair a file |
| `modeUnsupported` | Not recorded by the Action, which decides `active` as `dry-run` until writes are armed ([Installing](installing.md#arming-writes)) |
| `repositoryMismatch` | The event named a different repository than the one the workflow runs in, so nothing about it was read |
