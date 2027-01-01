# Troubleshooting

Every decision carries a code, and so does every write that did not land.

## Reading a run

A run's job summary lists each item's decisions and effects by code. For `capabilityExempted`, its
**Left alone by an exemption** table names the rule that applied. A failed run names the event that
failed. GitHub can delay or skip a scheduled run, and emails a scheduled run's failure to whoever
last edited the workflow file.

## A pull-request run never started

A pull-request run that ends as **Startup failure**, with no job, was refused by GitHub: on a
public repository `pull_request_target` needs an Actions policy. The next sweep still handles the
pull request. To stop the failed runs, remove the trigger or allow the event
([Installing](installing.md#pull-requests)).

## It did nothing on purpose

Nothing to fix.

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

The act was approved and the call did not land. The sweep meets the effect again, except where the
row says a person or your file has to move.

| Code | In plain terms |
|---|---|
| `sweepRequestCap` | The run's allowance for one of GitHub's pools — the detail names which — was spent, so the act was held back until that window resets |
| `sweepWriteCap` | This run had fewer of one sweep's writes left than the act takes, so the whole act was held back; the next scheduled run decides it again |
| `partlyApplied` | Part of the act landed and the rest did not; the detail names both, and why. Nothing finishes it later, so look at the item: a label move may have left two position labels, or an act may be missing its comment |
| `identityMissing` | The approved effect carried no managed-comment identity to post under — a defect; please open an issue with the code |
| `labelUnmapped` | Your file maps no label to the position this capability wants, or to the one being displaced; the App never guesses a label name |
| `itemUnreadable` | The item could not be read at apply time, so the live re-check could not run; re-tried each sweep |
| `externalsUnavailable` | The apply-time facts — grants, kill switch, human ordering — could not be built; re-tried each sweep |
| `writeConflict` | GitHub refused the call as conflicting with the item as it stands: nothing landed |
| `writeForbidden` | GitHub refused the call outright: nothing landed, and a `permissionMissing` refusal is the grant you can fix |
| `writeRetryLater` | GitHub asked for a wait, or this hour's content-creation ceiling was reached; nothing more is sent this run |
| `writeUnknown` | Whether the call landed could not be established; the next sweep reads the item as GitHub holds it |
| `writeUnsupported` | The platform has no confirmed endpoint for this write yet; the intent stands and is re-tried each sweep |
| `postconditionUnconfirmed` | GitHub accepted the call, but the read-back did not confirm the state it should have left behind |
| `commentBudget` | Three comments opening with the App's marker had already been created on this item in the last day, so this one was held back until tomorrow; a comment it rewrites in place never counts. A comment counts by its marker, whoever wrote it, so another workflow's comment under the same login does not ([Installing](installing.md#another-token)) |
| `headerFooterRefused` | The issue's header and footer for its skill tier could not be written, so the body was left as it stands: the markers already in it cannot be read, the result would pass GitHub's limit on a body, or your words for the tier are blank, too long or hold one of the App's markers. Fix the body or your `issueHeaderAndFooter` lines; the next skill label move tries again |

## It should never happen

A defect in a capability or the platform, never in your configuration. Please open an issue with
the code.

`wrongEntryPoint` · `preventiveGateUnavailable` · `invalidTimestamp` · `wrongActionClass` ·
`noWarning` · `warningRequestMismatch` · `invalidDestructivePlan` · `graceBelowFloor`

## It never got as far as deciding

Records of a run that finished without deciding anything. The cause is the file or the event, not
the work.

| Kind | In plain terms |
|---|---|
| `configRejected` | Your `sdk-automations.yml` did not parse or did not validate; the errors are named in [Every way the file can be wrong](configuration.md#every-way-the-file-can-be-wrong), and redelivering the same event cannot repair a file |
| `modeUnsupported` | Not recorded by the Action, which decides `active` as `dry-run` until writes are armed ([Installing](installing.md#arming-writes)) |
| `repositoryMismatch` | The event named a different repository than the one the workflow runs in, so nothing about it was read |
