# prDashboard — one dashboard comment that tells a contributor what stops their pull request from being ready to review

Not built: phase 6

## What the output looks like

The headline, the line under the greeting, says whose move the pull request is. One row per enabled
check follows, then a review row once a reviewer has requested changes.

> Hey @contributor 👋 Thanks for the PR!
>
> **Waiting on you** — This repository requires all of these checks to pass before review.
>
> ✅ **DCO sign-off** — Every commit carries a sign-off.
>
> ❌ **GPG signature** — These commits have no verified signature:
> `abc1234` fix: handle empty payload
> See the guide: (configured link)
>
> ✅ **Merge conflicts** — This branch merges cleanly.
>
> ✅ **Issue link** — Linked to #1632, #1640.
>
> ❌ **Assignment** — You are not assigned to #1640.

Every check passes, and a reviewer's request for changes has no commit after it:

> Hey @contributor 👋 Thanks for the PR!
>
> **Waiting on you** — A reviewer has requested changes.
>
> ✅ **DCO sign-off** — Every commit carries a sign-off.
>
> ✅ **Merge conflicts** — This branch merges cleanly.
>
> 💬 **Review** — Changes were requested on 2026-11-30. Push a commit that addresses them and this pull request goes back to the reviewers.

After that commit, the headline and the review row change:

> **Waiting on reviewers** — Every check passes.
>
> 💬 **Review** — Changes were requested on 2026-11-30, and commits have been pushed since. Re-request the review so the reviewer knows it is ready for another look.

The other headlines, each alone:

> **Draft** — Every check passes. Mark this pull request ready for review when you want a review.

> **Ready to merge** — This pull request has been marked ready to merge.

> **Still checking** — A check could not run this time. It runs again on the next update to this pull request.

> **Still checking** — The reviews could not be read this time. They are read again on the next update to this pull request.

With `remindReviewers` on, the Waiting on reviewers headline tells the author when the reviewers
are reminded:

> **Waiting on reviewers** — Every check passes. Reviewers are reminded every 14 days it waits.

The reminder is a comment of its own, naming the people the repository listed:

> 👀 @alice, @bob — this pull request has been waiting on reviewers for 14 days. Every check passes, and there has been no review, review request or new commit since 2026-12-05.

The next one, `remindEvery` later, is a new comment — a rewrite notifies nobody — and names its own
window's wait:

> 👀 @alice, @bob — this pull request has been waiting on reviewers for 28 days. Every check passes, and there has been no review, review request or new commit since 2026-12-05.

With nobody listed it opens "👀 This pull request"; with no check enabled it leaves out "Every check
passes, and".

With `authorRecord` on, the dashboard ends with what its author has completed in the repository:

> 📊 **Your contributions here**
> - 4 issues completed: 3 at `skill: beginner`, 1 at `skill: intermediate`

Every completion at one tier; one that carried no skill label; none that carried a tier:

> - 2 issues completed at `skill: beginner`

> - 2 issues completed: 1 at `skill: good first issue`, 1 with no skill label

> - 4 issues completed

With `pullRequests` on as well, the pull requests of theirs merged here, and other people's they
have reviewed:

> 📊 **Your contributions here**
> - 4 issues completed: 3 at `skill: beginner`, 1 at `skill: intermediate`
> - 12 pull requests merged
> - 9 pull requests by others reviewed

A count of zero leaves its bullet out, and a count of one reads "1 pull request merged".

With nothing completed, or a count nobody could read, the paragraph is left out.

A check GitHub could not answer renders undetermined — never pass or fail; with nothing linked, the
assignment check fails and says what to do first:

> ⏳ **Merge conflicts** — GitHub has not said yet whether this branch merges cleanly.

> ❌ **Assignment** — No issue is linked, so we cannot tell whether you are assigned to it. Link the issue this pull request closes to check assignment.

A row names at most twenty commits or issues and counts the rest. Commit shas and subjects are
escaped and `@mentions` broken before rendering (they are attacker-controlled); the guide is the
maintainer's own text. The review row names no reviewer and quotes no review: its date is the
change request's own, as GitHub reports it.

## What the config looks like

Proposed `sdk-automations.yml` block:

```yaml
mode: dry-run # disabled | observe | dry-run | active — rehearse, then arm

capabilities:
  prDashboard:
    enabled: true # explicit true only; anything else is off
    checks: # a check runs only with an explicit enabled: true
      dcoSignoff:
        enabled: true
        guide: "https://github.com/<org>/<repo>/wiki/Signing-Guide" # optional; shown on failure
      gpgSignature:
        enabled: true
        guide: "https://github.com/<org>/<repo>/wiki/Signing-Guide"
      mergeConflicts:
        enabled: true
        guide: "https://github.com/<org>/<repo>/wiki/Merge-Conflicts"
      linkedIssues:
        enabled: true
        guide: "https://github.com/<org>/<repo>/wiki/Linked-Issues"
        assignedIssues: # sub-check — the dependency is the structure
          enabled: true
          guide: "https://github.com/<org>/<repo>/wiki/Assignment"
    applyLabels: [needsRevision, needsReview] # the positions the verdict may set; each mapped below

mappings:
  labels: # read only in label mode
    needsReview: "status: needs review"
    needsRevision: "status: needs revision"
```

A trimmed setup — two checks, comment only (unused sections simply absent). The headline and the
review row are part of the comment and need no setting:

```yaml
mode: active

capabilities:
  prDashboard:
    enabled: true
    checks:
      dcoSignoff:
        enabled: true
      mergeConflicts:
        enabled: true
```

The reviewers' reminder, beside any checks or alone:

```yaml
capabilities:
  prDashboard:
    enabled: true
    remindReviewers:
      enabled: true
      remindEvery: 14d # default 14d — one reminder each time it has waited this long; at least 1d
      notify: [alice, bob] # the people each reminder names; empty names nobody
```

The author's record, beside at least one check:

```yaml
capabilities:
  prDashboard:
    enabled: true
    checks:
      linkedIssues:
        enabled: true
    authorRecord:
      enabled: true # the dashboard ends with what its author has completed here
      pullRequests: true # default false — also their pull requests merged, and others' they reviewed

mappings:
  skills: # the tiers a completed issue is counted at; with none mapped, the total alone
    goodFirstIssue: "skill: good first issue"
    beginner: "skill: beginner"
    intermediate: "skill: intermediate"
```

All five checks, `applyLabels`, `remindReviewers` and `authorRecord` are in the shipped spec. `applyLabels` lists the positions the
verdict may set: a listed position is written at the file's spelling, the default where the file
maps none, and defined in the repository when it lacks the label; one prDashboard never sets
(anything but the two) is reported on the operator surface at every evaluation.
`docs/capabilities.md` is generated from the spec and is always the shipped list.

Rules: a check runs only when its `enabled` is explicitly `true` — the platform's own consent rule,
one level down; omitted or `false` means off, and a kept block with `enabled: false` is a check
parked, not a check running. `assignedIssues` nests inside `linkedIssues`, so its dependency is
structural — anywhere else it is an unknown key. A missing guide renders without the link.
`needsRevision` follows a failing check or a reviewer's standing change request; `needsReview` only
when every enabled check passes, no change request stands and the pull request is marked ready for
review — never on a draft, never while a check or the reviews are undetermined. The label moves
along the workflow map's edge; a pull request the map cannot move (already there, a conflicted
position) keeps its position, and the operator is told. `needsReview` is asked only from no
position or `needsRevision`: a pull request a maintainer moved to `readyToMerge` is theirs, and
neither passing checks nor a change request pulls it back — only a failing check moves it.
`remindReviewers` names people by login, never the author in their own reminder. With no check
enabled it still runs, and no dashboard is posted. `authorRecord` is part of the dashboard: with no
check enabled there is none to carry it. `pullRequests` nests inside it, so the two counts are never
read without the record.

## How it works

A comment containing a dashboard reporting on basic quality checks that a maintainer specifies as
essential, and saying whose move the pull request is. Updates in-place as the PR changes, and on
every hourly sweep — so a base branch that moved, an assignment made on the issue, or a review is
reflected within the hour without a pull request event. Advisory only: it explains, it never closes
and never reminds the author (stale work belongs to the inactivity capability). The one reminder it
posts is to the reviewers, while the wait is theirs.

```mermaid
flowchart LR
    O["pull_request event · hourly sweep"] --> CL{"platform: closed or merged?"}
    CL -->|yes| N0["nothing — the capability is never called"]
    CL -->|no| B{"author a bot?"}
    B -->|yes| N2["nothing — the words are for a person"]
    B -->|no| R["resolve, per enabled check: commitAttestations · mergeability · linkedIssues · assigneesOf"]
    R --> S["each check: pass · fail · undetermined"]
    S -->|"no check determined"| N1["skipped, with the operator told why"]
    S --> V["resolve changesRequested — none · standing · answered · unread"]
    V --> H["the first verdict row that holds"]
    H --> I["postManagedComment — update in place"]
    H -->|"authorRecord on"| A["resolve completedAssignments, and contributionCounts with pullRequests on — the author's record"]
    A --> I
    H -->|"applyLabels lists it"| L["applyMappedLabel — needsRevision or needsReview, with its cause"]
    H -->|"Waiting on reviewers, remindReviewers on"| W{"paused, conflicted, or held at needsRevision?"}
    W -->|yes| N3["nothing"]
    W -->|no| Q["resolve reviewActivity — the reviewers' clock"]
    Q -->|"the wait has reached a window"| M["postManagedComment — that window's reminder, a notice"]
```

One guard is the platform's: a closed or merged item never reaches a capability that has not
declared `closed: true`. One is the capability's own: a bot-authored pull request gets no
dashboard, because the rows ask a person to sign off, link and self-assign. Each check reads its resolver through `platform.resolve` rather than
`ask`, because a read GitHub could not answer is that check's undetermined row, not the whole
dashboard's silence — `mergeable` is `null` for a while after every push. Each undetermined row
puts one explanation on the operator surface; a dashboard with no determined row is skipped
outright (D198).

The review is one more question, `changesRequested`, asked only once a check is determined, so a
skipped evaluation never pays for it. Its answer and the commits already read give one of three states, by the rule
`inactivity` reads (D241), so the two never disagree about whose wait a pull request is:

| Review | When | Review row |
|---|---|---|
| none | no reviewer's latest approval, change request or dismissal is a change request | absent |
| standing | one is, and no commit is newer than it | changes requested on its date; push a commit |
| answered | one is, and a commit is newer than it | pushed since; re-request the review |

Any newer commit answers a change request, a maintainer's "Update branch" merge included, so the
headline can say Waiting on reviewers before the author has acted. That errs toward the reviewers,
and nothing here closes on it.

The first verdict row that holds gives the headline and the position together:

| # | Holds when | Headline | Position asked | Cause |
|---|---|---|---|---|
| 1 | an enabled check fails | Waiting on you | `needsRevision` | `checksFailed` |
| 2 | the pull request holds `readyToMerge` | Ready to merge | none — a maintainer's step is theirs | — |
| 3 | a change request stands | Waiting on you | `needsRevision` | `reviewRequestedChanges` |
| 4 | a check is undetermined, or the reviews could not be read | Still checking | none — unknown is never a pass (D51) | — |
| 5 | the pull request is a draft | Draft | none | — |
| 6 | otherwise | Waiting on reviewers | `needsReview` | `checksPassed` from no position · `revisionResolved` from `needsRevision` |

The reviewers' reminder follows row 6 alone (D278). While it holds, and the pull request is not
paused, conflicted or held at `needsRevision`, the capability asks `reviewActivity` last, so a pull
request waiting on its author never pays for it, and reads core's `reviewersClock`:

| Clock | Starts at the newest of | Read from |
|---|---|---|
| waiting on reviewers | the opening · a ready-for-review mark · a review request · a submitted review by anyone but the author or a bot · a commit · the file's `since` (D255) | `readiness` · `reviewActivity` · `commitAttestations` |

A review restarts the clock and never stops it, so no branch rule is read: an approved pull request
nobody merged is still waiting. A commit restarts it as it restarts `inactivity`'s, so reviewers are
not reminded about time the author spent fixing a check. A window opens every `remindEvery` after
the clock's start. A reminder's topic and occasion are its window's opening
instant (D190): two sweeps inside one window build the same effect, and a restarted clock opens a
new comment. A pull request reached several windows in earns the current one alone. A wait nobody
could read reminds nobody (D51), and the dashboard is still posted. A check fixed without a commit
— an issue linked in the description, an assignment, `blocked` lifted — leaves the clock where it
was, so the first reminder can come sooner than `remindEvery` after the fix.

The author's record is asked for only once a dashboard is being posted (D279). `completedAssignments`
answers for the author, the read the skill gate asks, and core's `tallyCompletions` counts each
issue once at the hardest tier it carries (D272), so the paragraph, the gate and the claim
confirmation cannot disagree. A completion is an issue closed as completed with the author assigned.
Tiers print easiest first, and issues with no skill label last. Nothing completed leaves the
paragraph out, and so does a count nobody could read (D51): the operator is told, and the verdict,
the label and the reminder are unchanged. It states counts: no title, no threshold, and it notifies
nobody.

With `pullRequests` on, `contributionCounts` answers two more counts from one GraphQL request of
three searches (D280): the author's pull requests merged here, and other people's pull requests that
carry a review the author submitted, whatever the review said. The third search is a control, the
author's own pull requests here. Search answers 0 for what it cannot see, a missing grant included,
so a control of 0 is unread and never a zero. A first pull request evaluated before search has
indexed it reads that way, and the next sweep prints the counts. Each half of the record stands
alone: one that could not be read is left out with an operator line, and the other still prints.
The request is one GraphQL point for each pull request evaluated, on a sweep too: nothing keeps the
answer between two pull requests.

| Check | Pass | Fail | Undetermined |
|---|---|---|---|
| DCO sign-off | every non-merge commit `signedOff` | failing commits listed | commit list unreadable, or at GitHub's 250 ceiling |
| GPG signature | every commit `verified`, merges included | failing commits listed | commit list unreadable |
| Merge conflicts | `mergeable: true` | `mergeable: false` | GitHub has not resolved it |
| Issue link | ≥1 linked issue, listed | none found | resolver failed |
| Assignment | author assigned to every linked issue | unassigned issues listed, or nothing linked to check against | the links or any assignee list unreadable |

| Declaration | Value |
|---|---|
| `triggers` | `pull_request` (opened, edited, synchronize, reopened, ready_for_review) · `schedule` — the hourly sweep re-evaluates every open pull request; the sweep's own reads are shared, and each pull request costs the resolvers it asks (commits, mergeability, links, one read per linked issue, the reviews list, the author's closed list, one GraphQL point for the author's counts), bounded by the sweep's allowance |
| `facts` / `needs` | a `pullRequest` record with the `readiness` group (draft or ready, and when it was opened), which the `pull_request` producer reads. Not the `review` group: only the sweep reads it, so the change request is a resolver's answer, the same on both triggers |
| `resolvers` | `isAutomationActor` (the author; no request) · `linkedIssues` · `commitAttestations` (read once, for both commit checks and the touch `since` judges) · `mergeability` · `assigneesOf` (one read per linked issue; an ISSUE number) — every read a confirmed matrix row (protocol 6.9) · `changesRequested` (the reviews list, the matrix's confirmed List PR reviews row, folded as the sweep folds it) · `reviewActivity` (the same list and the item timeline's ready marks and review requests; asked only for a pull request waiting on reviewers) · `completedAssignments` (the author's closed, assigned issues, matrix row List issues; asked only with `authorRecord` on and a dashboard to post; one list per author, charged once however many pull requests they have open) · `contributionCounts` (three searches in one GraphQL request, matrix row Count one person's pull requests, protocol 6.17; asked only with `pullRequests` on and a dashboard to post; one point per pull request) |
| `intents` | `postManagedComment` (`summary`; `notice` for a reminder, its topic the window's opening) · `applyMappedLabel` (`needsReview`/`needsRevision`), naming its cause where the edge draws two |
| `requiredMappings` | none — `applyLabels` demands the mapping of each position it lists |
| Permissions | repository: `pull_requests:read`, `issues:read`, `issues:write` · organization: none |

| Phase | Ships | Needs first |
|---|---|---|
| 1 | the dashboard comment — DCO · GPG · merge conflict · linked issue(s) · assigned to all linked issues — built | nothing |
| 2 | labels, opt-in — `needsRevision` if any check fails · `needsReview` when all pass and the PR is marked ready for review — built | nothing |
| 3 | recheck after the base moves — the hourly sweep, not fan-out — built | nothing. A push-triggered recheck (the sweep row made due by a `push` to the base) is the refinement, once the read side's schedule lands; `mergeable` as a fact would make the merge row free on the sweep |
| 4 | the review on the dashboard — the headline, in place of a closing line about the checks alone; the review row; `needsRevision` while a change request stands — built (D270) | nothing. It added the `changesRequested` resolver, the cause `reviewRequestedChanges` from no position to `needsRevision`, and inactivity's reason order (`packages/capabilities/src/inactivity/design.md`). One more request per pull request per evaluation, free on a sweep that already read the reviews |
| 5 | the reviewers' reminder — `remindReviewers`, a new comment per window, and the headline's line for the author — built (D278) | nothing. It added the `reviewActivity` resolver and core's `reviewersClock`. Naming the reviewers GitHub requested, teams, approval counts and a review request answering a change request stay in `packages/capabilities/proposals/archived/reviews.md` |
| 7 | the author's record — `authorRecord`, the dashboard's last paragraph: issues completed, by tier; with `pullRequests`, pull requests merged and others' reviewed — built (D279, D280) | nothing. It added core's `tallyCompletions`, which the skill gate's `highest` moved beside, and the `contributionCounts` resolver. Titles, thresholds and a note to maintainers stay in `packages/capabilities/proposals/archived/advancement.md` |
| 6 (candidate) | approved, a merge row, and `readyToMerge` as a position the verdict may set | lab protocol 6.11 run with the Action's token: what GitHub reports as the review decision where no branch rule requires review. Then the rule that keeps a maintainer's own `readyToMerge` |

## Verified by

| Scenario | Proves |
|---|---|
| Redelivered event | one dashboard, updated, never duplicated |
| Human edits the comment | the next evaluation restores the dashboard: the body is the platform's (D145), so the edit does not survive |
| Hostile commit message | renders inert |
| `mergeable` never resolves | undetermined shown, headed Still checking, no label |
| >250 commits (REST cap) | both commit checks undetermined, not pass |
| Two commit checks enabled | the commits are read once |
| Opened and last pushed to before the file's `since` | both intents recorded `beforeSince`; no dashboard, no label (D255) |
| A push after `since` | the pull request is covered from then on, by delivery and by sweep |
| Commits unreadable | dated from its opening alone, which can only hold back more; the operator is told |
| A dashboard posted before `since` was set | not refreshed until the next push |
| Merge commit without a sign-off | exempt from DCO, judged for a signature |
| No enabled check could run | nothing posted; the operator sees each reason and the skip; the reviews are never asked |
| Assignment with nothing linked | fails, saying to link the issue first; asks no assignee read |
| Missing `issues:write` | `forbidden`, not retried |
| Newer human label change | `conflict`; the human change survives |
| Draft PR | dashboard posts, headed Draft; `needsReview` is never written |
| A disabled check | its section is absent — not shown as pass |
| A repository that enables no check | the capability is silent, and asks no resolver |
| A configured guide | it renders on that check's failure and nowhere else |
| A check the App does not run | the file is refused at that check's own path, not ignored |
| Failing check later fixed | dashboard updates; label swaps `needsRevision` → `needsReview` |
| `assignedIssues` outside `linkedIssues` | unknown key, reported — the nesting is the dependency |
| >20 failing commits | twenty named, the rest counted |
| Bot-authored pull request | silent; nothing else is asked |
| Base branch moves after the dashboard | the next sweep rechecks the merge row within the hour |
| Author assigned to the linked issue after the dashboard | the next sweep updates the assignment row; no pull request event is needed |
| Sweep and delivery both evaluate one pull request | one dashboard: the managed identity is per item, and a matching body is `already` |
| An issue linked twice, or a pull request among the links | one assignee read per issue; nothing read for the pull request |
| Any check fails, `needsRevision` listed | the position moves to `needsRevision` along the map's edge |
| Every check passes on a ready pull request, no change request standing | headed Waiting on reviewers; `needsReview`; from `needsRevision`, by `revisionResolved` |
| A position the map cannot move | left alone; the operator is told |
| Maintainer moved it to `readyToMerge`, every check passes | left alone, headed Ready to merge; a failure still moves it to `needsRevision` |
| Assignee login differs from the author's in case | counted as assigned |
| `applyLabels` names a position the file does not map | set at its default spelling (D203) |
| `applyLabels` names no meaning | the file is refused |
| `applyLabels` names a position never set | reported; the listed ones still set |
| A reviewer requests changes, every check passes | headed Waiting on you; `needsRevision` by `reviewRequestedChanges`; the review row names the date |
| A commit newer than the change request | headed Waiting on reviewers; `needsReview` by `revisionResolved`; the review row says pushed since |
| A commit dated the same instant as the change request | still standing — only a newer commit answers (D241) |
| The reviewer later approves, or their review is dismissed | no review row; the verdict is the checks' alone |
| A review comment with no decision | no review row — a comment decides nothing |
| A check fails and a change request stands | `needsRevision` by `checksFailed`; the failing row and the review row both show |
| A change request stands on a pull request holding no position | `needsRevision` by `reviewRequestedChanges`, never recorded as a failed check |
| A draft with a change request standing | `needsRevision` — the wait is the author's either way |
| `readyToMerge` and a change request stands | the position is left alone; the review row still shows the request |
| The reviews cannot be read, every check passes | headed Still checking; no `needsReview`; the operator is told |
| The reviews cannot be read, a check fails | `needsRevision` all the same |
| A change request, and the commits cannot be read | headed Still checking — nobody can say whether it was answered |
| No check could be determined | skipped; the reviews are never asked |
| Comment only, no `applyLabels` | the headline and the review row render; no label is asked |
| A maintainer's "Update branch" merge after a change request | answered — headed Waiting on reviewers; nothing closes on it |
| One pull request on a `pull_request` event and on the sweep | one answer — the change request is asked on both |
| A pull request on `inactivity`'s changes-requested ladder | headed Waiting on you here — one rule, core's (D241) |
| Waiting on reviewers, quiet for `remindEvery` | one reminder naming `notify`, dated at its window's opening; `reviewActivity` asked last |
| Quiet an hour short of `remindEvery` | nothing |
| `notify` empty, or holding only the author | the reminder names nobody; the author is never named |
| A ready mark, a review request, a review or a commit inside `remindEvery` | nothing — each restarts the clock |
| A reviewer answered `remindEvery` ago and nothing followed | the reminder — a review restarts the clock and never stops it |
| The author replied inline, creating a review of their own | the clock is not restarted |
| Quiet 13, 14 and 21 days on a weekly clock | the first window, then the second, then the third alone — each its own comment |
| Two sweeps inside one window | one effect — the same topic, body and idempotency key |
| A draft, a failing check, a standing change request, `readyToMerge`, `needsRevision`, `blocked` | nothing, and `reviewActivity` never asked |
| A check undetermined, or a conflicted position | nothing |
| `reviewActivity` or the commits unreadable | no reminder, an operator line, the dashboard still posted |
| Quiet began before the file's `since` | the clock starts at `since` (D255) |
| `remindReviewers` off, or absent | nothing asked for it, and the headline unchanged |
| No check enabled, `remindReviewers` on | the reminder alone — no dashboard, no label, no skip |
| A bot-authored pull request | nothing |
| `remindEvery` under a day, or a `notify` entry that is no login | rejected with the file |
| The reminder beside `inactivity` on one sweep | the reviews list and the timeline are each charged once |
| `authorRecord` on, three completed at one tier and one at the next | the dashboard ends with the record: the total, both tiers, easiest first |
| A completed issue carrying two tiers | counted once, at the harder (D272) |
| A completed issue with no skill label | in the total, named after the tiers |
| No completed issue carries a tier, or the repository maps none | the total alone |
| Every completion at one tier | the tier named in the sentence, no breakdown |
| An issue closed as not planned, or still open | not counted — the read's rule, which is the skill gate's |
| Nothing completed | no paragraph |
| The completed issues unreadable | no paragraph, an operator line; the verdict and the label unchanged |
| `authorRecord` off, or absent | nothing asked for it |
| A bot's pull request, no check enabled, or no check that could run | nothing asked for it |
| The count rises between sweeps | the same comment rewritten in place; unchanged, nothing written |
| Two pull requests by one author in one run | the closed list is charged once |
| `pullRequests` on | two more bullets after the completed issues: pull requests merged, and others' reviewed |
| A count of one | "1 pull request merged", "1 pull request by others reviewed" |
| Merged or reviewed is zero | that bullet left out, the other kept |
| Nothing completed, pull requests counted | the paragraph opens at the pull requests |
| All three counts zero | no paragraph, and no operator line |
| The pull request counts unreadable | the completed issues alone, and an operator line |
| The completed issues unreadable, the counts read | the two pull request bullets alone, and an operator line |
| Neither readable | the dashboard without the paragraph, an operator line for each |
| `pullRequests` off, or absent | the counts never asked for |
| Search sees no pull request by the author | unread, not zero: the control (D280) |
| The token lacks `issues:read` or `pull_requests:read` | the request never leaves the process |
| One pull request with `pullRequests` on | one GraphQL request, one point, beside the closed list |
| A key inside `authorRecord` other than `pullRequests`, or `pullRequests` not true or false | rejected with the file |
