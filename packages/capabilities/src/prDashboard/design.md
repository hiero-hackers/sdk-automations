# prDashboard — one dashboard comment that tells a contributor what stops their pull request from being ready to review

Not built: phases 4–6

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
> 💬 **Review** — Changes were requested on 2026-11-30, and you have pushed since. Re-request the review so the reviewer knows it is ready for another look.

The other headlines, each alone:

> **Draft** — Every check passes. Mark this pull request ready for review when you want a review.

> **Ready to merge** — This pull request has been marked ready to merge.

> **Still checking** — A check could not run this time. It runs again on the next update to this pull request.

> **Still checking** — The reviews could not be read this time. They are read again on the next update to this pull request.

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

All five checks and `applyLabels` are in the shipped spec. `applyLabels` lists the positions the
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

## How it works

A comment containing a dashboard reporting on basic quality checks that a maintainer specifies as
essential, and saying whose move the pull request is. Updates in-place as the PR changes, and on
every hourly sweep — so a base branch that moved, an assignment made on the issue, or a review is
reflected within the hour without a pull request event. Advisory only: it explains, it never closes
and never reminds (closing stale work belongs to the inactivity capability).

```mermaid
flowchart LR
    O["pull_request event · hourly sweep"] --> CL{"platform: closed or merged?"}
    CL -->|yes| N0["nothing — the capability is never called"]
    CL -->|no| B{"author a bot?"}
    B -->|yes| N2["nothing — the words are for a person"]
    B -->|no| R["resolve, per enabled check: commitAttestations · mergeability · linkedIssues · assigneesOf"]
    R --> S["each check: pass · fail · undetermined"]
    S -->|"no check determined"| N1["skipped, with the operator told why"]
    S --> V["resolve changesRequestedAt — none · standing · answered · unread"]
    V --> H["the first verdict row that holds"]
    H --> I["postManagedComment — update in place"]
    H -->|"applyLabels lists it"| L["applyMappedLabel — needsRevision or needsReview, with its cause"]
```

One guard is the platform's: a closed or merged item never reaches a capability that has not
declared `closed: true`. One is the capability's own: a bot-authored pull request gets no
dashboard, because the rows ask a person to sign off, link and self-assign. Each check reads its resolver through `platform.resolve` rather than
`ask`, because a read GitHub could not answer is that check's undetermined row, not the whole
dashboard's silence — `mergeable` is `null` for a while after every push. Each undetermined row
puts one explanation on the operator surface; a dashboard with no determined row is skipped
outright (D198).

The review is one more question, `changesRequestedAt`, asked only once a check is determined, so a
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

| Check | Pass | Fail | Undetermined |
|---|---|---|---|
| DCO sign-off | every non-merge commit `signedOff` | failing commits listed | commit list unreadable, or at GitHub's 250 ceiling |
| GPG signature | every commit `verified`, merges included | failing commits listed | commit list unreadable |
| Merge conflicts | `mergeable: true` | `mergeable: false` | GitHub has not resolved it |
| Issue link | ≥1 linked issue, listed | none found | resolver failed |
| Assignment | author assigned to every linked issue | unassigned issues listed, or nothing linked to check against | the links or any assignee list unreadable |

| Declaration | Value |
|---|---|
| `triggers` | `pull_request` (opened, edited, synchronize, reopened, ready_for_review) · `schedule` — the hourly sweep re-evaluates every open pull request; the sweep's own reads are shared, and each pull request costs the resolvers it asks (commits, mergeability, links, one read per linked issue, the reviews list), bounded by the sweep's allowance |
| `facts` / `needs` | a `pullRequest` record with the `readiness` group (draft or ready, and when it was opened), which the `pull_request` producer reads. Not the `review` group: only the sweep reads it, so the change request is a resolver's answer, the same on both triggers |
| `resolvers` | `isAutomationActor` (the author; no request) · `linkedIssues` · `commitAttestations` (read once, for both commit checks and the touch `since` judges) · `mergeability` · `assigneesOf` (one read per linked issue; an ISSUE number) — every read a confirmed matrix row (protocol 6.9) · `changesRequestedAt` (phase 4: the reviews list, the matrix's confirmed List PR reviews row, folded as the sweep folds it) |
| `intents` | `postManagedComment` (`summary`) · `applyMappedLabel` (`needsReview`/`needsRevision`), naming its cause where the edge draws two |
| `requiredMappings` | none — `applyLabels` demands the mapping of each position it lists |
| Permissions | repository: `pull_requests:read`, `issues:read`, `issues:write` · organization: none |

| Phase | Ships | Needs first |
|---|---|---|
| 1 | the dashboard comment — DCO · GPG · merge conflict · linked issue(s) · assigned to all linked issues — built | nothing |
| 2 | labels, opt-in — `needsRevision` if any check fails · `needsReview` when all pass and the PR is marked ready for review — built | nothing |
| 3 | recheck after the base moves — the hourly sweep, not fan-out — built | nothing. A push-triggered recheck (the sweep row made due by a `push` to the base) is the refinement, once the read side's schedule lands; `mergeable` as a fact would make the merge row free on the sweep |
| 4 | the review on the dashboard — the headline, in place of a closing line about the checks alone; the review row; `needsRevision` while a change request stands | **A registry row**: the `changesRequestedAt` resolver, over the reviews read the matrix confirms and the fold the sweep already makes. **One cause on a map edge**: `reviewRequestedChanges` from no position to `needsRevision`, so a reviewed pull request holding no label is not recorded as a failed check. **inactivity's reason order** (`packages/capabilities/src/inactivity/design.md`), so the label moving does not move a reviewed pull request onto the label reason's clock. One more request per pull request per evaluation |
| 5 (candidate) | how long the pull request has waited for a review, and the approvals so far, on the review row; a review request answers a change request as a commit does | the fields `packages/capabilities/proposals/reviews.md` adds to the `review` group and the widened outstanding rule it names — a fact-shape change, and sweep-only, so a resolver's answer here too |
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
| Comment only, no `applyLabels` | the headline and the review row render; no label is asked |
| A maintainer's "Update branch" merge after a change request | answered — headed Waiting on reviewers; nothing closes on it |
| One pull request on a `pull_request` event and on the sweep | one answer — the change request is asked on both |
| A pull request on `inactivity`'s changes-requested ladder | headed Waiting on you here — one rule, core's (D241) |
