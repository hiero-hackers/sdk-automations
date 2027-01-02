# configReport — one comment on a pull request that changes `hammock.yml`, saying what merging it would start, change and stop

## What the output looks like

One comment per pull request, updated in place. When the file parses and GitHub holds a test merge:

> ### `hammock.yml` — what this pull request would mean
>
> The file at `sha256:996880b44c45` parses. Compared with the file on main at `36af1f4`.
>
> Read it carefully: it applies as soon as this pull request merges.
>
> **After this merges the Action closes pull requests or unassigns people where it does not today.**
>
> **Starts**
>
> - **Close** a draft pull request idle for 60 days, after a reminder at 30 days —
>   `inactivity.pullRequests.reapWhen.draft.reap`
> - Lock a new issue's conversation until someone with triage access marks it ready or requests more information —
>   `triageQueue.lockUntilTriaged`
> - Remind the author of a draft pull request idle for 30 days —
>   `inactivity.pullRequests.reapWhen.draft`
>
> **Changes**
>
> - **Unassign** the assignee of an issue with no open pull request, idle for 30 days, after a
>   reminder at 14 days — `inactivity.issues.reap`
>   - was: **Unassign** the assignee of an issue with no open pull request, idle for 60 days, after
>     a reminder at 14 days
> - `assignment.autoAssign.maxOpen`: 2 → 3 _(rehearsed, nothing written)_
> - `principals.maintainerTeam`: unset → hiero-sdk-js-maintainers
> - `since`: 2026-11-04 → unset
>
> **Stops**
>
> - assignment stops writing. It rehearses instead.
> - Assign a commenter who uses this repository's assign command — `assignment.autoAssign`
> - Post a welcome comment on a new issue, saying it is waiting for triage — `triageQueue.welcome`
>
> **Worth checking**
>
> - `assignment.autoAssign.newcomerWelcome` is written without `enabled: true`, so it is off.
> - Something starts writing and the file states no `since`, so the first sweep acts on everything
>   already open. A `since` date leaves older pull requests alone and starts every idle clock that
>   day.
> - triageQueue puts a new issue in the triage queue, but assignment lets it be claimed there.
>   Adding `awaitingTriage` to `capabilities.assignment.autoAssign.notClaimableWhen` holds claims
>   until triage.
>
> **Once merged**
>
> | Capability | State | Why |
> |---|---|---|
> | triageQueue | writing | `active`, from the file |
> | inactivity | writing | `active`, from the file |
> | assignment | rehearsing | `dry-run`, on its own block |
>
> <details>
> <summary>Everything this file does — 2 unchanged</summary>
>
> **What it does**
>
> - **Unassign** the assignee of an issue with no open pull request, idle for 30 days, after a
>   reminder at 14 days — `inactivity.issues.reap`
> - Assign a commenter who uses this repository's assign command — `assignment.autoAssign`
>   _(rehearsed, nothing written)_
>
> **Mode** — active, the most any capability may do
>
> **Capabilities**
>
> - triageQueue — on, active (inherited from the file)
>   - lockUntilTriaged: true
>   - labels it may set
>     - needs triage — awaitingTriage; defined #fbca04 if the repository lacks it
> - assignment — on, dry-run (stated on its block)
>   - autoAssign
>     - enabled: true
>     - maxOpen: 3
>     - newcomerWelcome: off, written without `enabled: true`
>
> **Mappings**
>
> - labels
>   - awaitingTriage: needs triage
>
> **Principals**
>
> - maintainerTeam: hiero-sdk-js-maintainers
>
> </details>
>
> Read on the default branch, this changes nothing until it merges.

The fold is trimmed here: it lists every sentence, every capability with every resolved setting,
`since` where the file states one, and every mapping.

The opening paragraph says what the file was compared with:

| Case | After "The file at `…` parses." |
|---|---|
| a test merge | Compared with the file on main at `36af1f4`. |
| the file on the default branch is rejected | The file on main at `36af1f4` is rejected, so nothing runs today and everything here would start. |
| the default branch has changed the file since the merge was made | either line above, then: main has changed the file since, and this compares with the older one until this branch gets a new commit. |
| a conflict, so no test merge | This branch does not merge cleanly yet, so this describes its own copy of the file and cannot say what would change. |
| GitHub has not judged the merge yet | GitHub has not yet worked out whether this branch merges, so this describes its own copy of the file and cannot yet say what would change. |
| a pull request into another branch | This pull request targets release/1.x, and the file is read on the default branch, so merging it changes nothing the Action does. This describes its own copy of the file. |

The line "Read it carefully: it applies as soon as this pull request merges." follows the opening
wherever merging could change what the Action does. It is left out where nothing would change, for a
pull request into another branch, and on a rejected file.

With nothing compared, **What it does** stands where the three lists stood, and the fold holds the
file alone:

> **What it does**
>
> - **Unassign** the assignee of an issue with no open pull request, idle for 60 days, after a
>   reminder at 30 days — `inactivity.issues.reap` _(rehearsed, nothing written)_
> - Post a welcome comment on a new issue, saying it is waiting for triage — `triageQueue.welcome`
>   _(rehearsed, nothing written)_
>
> **Once merged**
>
> | Capability | State | Why |
> |---|---|---|
> | triageQueue | rehearsing | `dry-run`, from the file |
> | prDashboard | off | written without `enabled: true` |
> | inactivity | rehearsing | `observe`, on its own block |
> | assignment | off | `enabled: false` |

A comparison that finds no difference says so in one line, and a close or a release that only
moves gets the second heads-up:

> Nothing the Action does would change.

> **After this merges the Action closes pull requests or unassigns people on a different clock.**

When the file does not parse, nothing is compared:

> ### `hammock.yml` — what this pull request would mean
>
> The file at `sha256:2e2637a3a3f5` is rejected, so the App would read no configuration from it at
> all — one error anywhere rejects the whole document.
>
> - line 20 — capabilities.triageQueue.annouce: capability "triageQueue": unknown setting "annouce"
>   \(it declares: confirmUnlock, lockUntilTriaged, welcome\)
> - line 32 — capabilities.inactivity.remindAfter: must be a duration: a whole number
>   of hours or days, written "4h" or "14d"
>   - and 3 places that inherit it
>
> Read on the default branch, this changes nothing until it merges.

The backslashes are the escaping, verbatim. A message that opens with the path it carries is printed
without it (D77).

## What the config looks like

```yaml
mode: dry-run # disabled | observe | dry-run | active — rehearse, then arm

capabilities:
  configReport:
    enabled: true # explicit true only; reads no settings
```

The spec is empty and no mapping is required: what the comment says is decided by the pull
request's file. The mode ladder judges it like any other write.

## How it works

Acts on: open pull requests that change `hammock.yml` at the repository root, or
`sdk-automations.yml`, the file's earlier name. Never acts on:
closed or merged pull requests (D59), pull requests that leave the file alone, and the file itself.

**The pull request's file is a report input only.** Whoever opened the pull request wrote it, a
fork included. It goes through the parser the default branch goes through, text over 64 KB is
refused unparsed (D284), and it never becomes the repository's configuration. **The comment is a
comment, not a check run.** It blocks nothing; `checks: write` stays withheld.

```mermaid
flowchart LR
    O["pull_request event, or the sweep"] --> R["ask: configAtHead"]
    R --> T{"touched hammock.yml, or its earlier name?"}
    T -->|no| N1["nothing"]
    T -->|yes| M{"a test merge onto the default branch?"}
    M -->|yes| C["compare the merged file with the one it was merged onto"]
    M -->|"no: a conflict, or not judged yet"| D["describe the pull request's own copy"]
    C --> P["postManagedComment — update in place"]
    D --> P
```

**What is compared (D283).** GitHub keeps a test merge of a mergeable pull request. One GraphQL
request reads the file in that merge and in the merge's own first parent, so the two files are one
consistent pair and the difference is the pull request's alone (protocol 6.19). GitHub keeps an old
merge after the base moves; the request also reads the file's blob at the default branch's tip, and
a blob that differs is the "has changed the file since" line. The same request asks GitHub's
verdict. GitHub judges a merge when first asked, so the first answer after a push to either branch
is `UNKNOWN` with no merge: the read asks once more five seconds later, and a verdict still unknown
gets its own line, never the conflict's (D286). The sweep reaches a pull request whose event GitHub refused (D256), and
the comment is dated as `prDashboard`'s is (D255).

**The file's two names.** The file is `hammock.yml`, or `sdk-automations.yml` where a commit holds
no `hammock.yml`. Each side of the merge is the first of the two present there, so a pull request
that renames the file is compared with the file under its old name, and an edit to
`sdk-automations.yml` beside a `hammock.yml` reports no change. The old name is a second read of
the same merge, made only where `hammock.yml` is missing from a side.

**The sentences.** A flag that is `true` and a block that is enabled each give one sentence: the
first clause of the setting's own `doc`. `inactivity` writes its own, because its sentence needs the
level and both clocks; a capability that declares a clock-triggered destructive operation must. Its
close and release are the grave sentences: the verb is bold and they are listed first.

| Under | A line is |
|---|---|
| **Starts** | a sentence only the merged file has, or one a capability moving to `writing` begins to write; a capability's change of state |
| **Changes** | a sentence whose words differ, with the one it replaces; a setting, `since`, mapping or principal whose value differs, old then new. Prose settings read `reworded` |
| **Stops** | a sentence only the file before has, or one a capability leaving `writing` stops writing |

A sentence under a capability that only rehearses is marked. The first heads-up is given when a
grave sentence begins to be written, the second when one only changes.

**The state table.** One row per capability the file writes, in the file's order.

| State | Why |
|---|---|
| `writing` | the mode is `active`, from the file or on its own block |
| `rehearsing` | the mode is `observe` or `dry-run`, from the file or on its own block |
| `off` | `enabled: false`; written without `enabled: true` (D285); or the file's mode is `disabled` |

`arm-writes` is a workflow input, which the file cannot show, so the table says what the file
permits. A nested block written without `enabled` is listed under **Worth checking**.

**Length.** The fold is cut first and always closed; everything above it is cut only when it alone
is too long. A cut body ends with a notice.

**The rejection.** Errors are listed by line, whole-document ones first and unplaceable ones last.
An error that an enclosing level's error caused is folded under it and counted (D147).

**Every string that came from either file is rendered inert**, by `inert()`: keys, spellings,
values, and the parser's messages. The tree is a nested list and never a fenced block, since a fence
shows the escaping and a block scalar can close one.

| Declaration | Value |
|---|---|
| `triggers` | `pull_request`, and the schedule (D256) |
| `facts` / `needs` | one `pullRequest` record with `readiness`, for the day it was opened |
| `resolvers` | `configAtHead`: the file list, then one GraphQL read where the file is touched (a second where GitHub had not judged the merge), then the contents read where there is no merge. `commitAttestations` dates the newest commit |
| `intents` | `postManagedComment` (`summary`) |
| `requiredMappings` | none |
| Permissions | repository: `pull_requests:read`, `contents:read`, `issues:write` · organization: none |

## Verified by

| Scenario | Proves |
|---|---|
| A pull request that leaves the file alone | nothing is said, and no comment is asked for |
| A pull request that renames `sdk-automations.yml` to `hammock.yml` | compared with the file under its old name, not with no file |
| An edit to `sdk-automations.yml` beside a `hammock.yml` | `hammock.yml` is read on both sides, in one read |
| The resolver could not answer | the platform explains it under this capability's name, never a pass (D51) |
| A merged pull request | the capability is never woken and the resolver never asked (D59) |
| A swept pull request | the same comment a delivered one gets |
| A file whose `since` is after the last touch | recorded as `beforeSince`, nothing approved |
| A comment added, a default written out | "Nothing the Action does would change." |
| A flag switched on; a flag removed | one sentence under Starts; one under Stops; the other two say nothing |
| A release moved from 60 to 30 days | the sentence under Changes with `was:`, and the second heads-up |
| An inherited clock changed | each sentence it moves, once, and no value line |
| A number, a list, prose, `since`, a mapping changed | one value line each, old then new; prose reads `reworded` |
| A block's `mode: dry-run` deleted | the state line and every sentence under Starts, unmarked |
| A block given a lower mode, switched off, or deleted | the state line and every sentence under Stops |
| A release that begins; one under a capability moving to writing | the first heads-up, and the sentence listed first |
| A release that is only rehearsed, stops, or is unchanged | no heads-up |
| Something starts writing and the file states no `since` | the backlog line; a file that states one gets none |
| The pull request adds the file; deletes it | everything under Starts; everything under Stops |
| The file on the default branch is rejected | the opening says so, and everything is under Starts |
| The default branch changed the file after the merge was made | the opening says the comparison is the older one |
| A conflict; a merge GitHub has not judged yet; a pull request into another branch | the own copy described, each with its own reason, nothing compared |
| A verdict unknown, then a merge, a conflict, or unknown again | one more ask after the gap and never a third; the second answer stands |
| A file that differs, conflicts or is not judged; one that changes nothing, targets another branch, or is rejected | the line to read it before merging under the opening; left out |
| The test merge and the file list disagree | unread, never an absent file (D51) |
| A block written without `enabled` | `off` with its reason in the table; a nested one under Worth checking |
| `triageQueue` and `autoAssign` on, `awaitingTriage` not held | the Worth checking line names the key |
| A capability that closes or releases on a clock | it is among those that word their own sentences |
| A large file | the fold cut and closed, the notice, the body in bounds |
| A rejected file; five errors from one bad value | each error by line; the cascade folded and counted |
| Text holding `@everyone`, `</details>` and a pipe | inert in the lists, the table and the fold |
| `dry-run` | the comment is named as `wouldApply` and nothing is written |
