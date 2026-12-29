# Candidate Hiero Contribution Workflow Profile

## 1. Why this is a profile

This is one workflow profile, not the App's universal state model. A repository may use it whole,
or enable individual capabilities with a smaller set of meanings.

## 2. Candidate internal meanings

| Meaning | Entity | Purpose |
|---|---|---|
| `awaitingTriage` | Issue | A maintainer has not finished classifying the issue. |
| `ready` | Issue | The issue is available for a contributor to claim. |
| `inProgress` | Issue | At least one contributor is assigned and working on the issue. |
| `needsReview` | Pull request | The pull request is ready for maintainer review. |
| `needsRevision` | Pull request | The contributor needs to respond to review or mechanical feedback. |
| `readyToMerge` | Pull request | The repository's review policy is satisfied. |
| `blocked` | Either | A maintainer has paused automation for the item. |

These names are internal identifiers, not required GitHub label strings.

Closure is not a meaning: the App reads it from GitHub's own fields and never writes it as a label.
It is recorded as a reason (`merged`, `closedByHuman` or `completedByLinkedMerge`) alongside the
position, never instead of it (§5.1).

### 2.1 Current capability interactions

| Meaning | Writer | Used by |
|---|---|---|
| `awaitingTriage` | `triageQueue` | `triageQueue` |
| `ready` | A person | `triageQueue` |
| `inProgress` | None | None |
| `needsReview` | `prDashboard` | `prDashboard`, `inactivity` |
| `needsRevision` | `prDashboard` | `prDashboard`, `inactivity` |
| `readyToMerge` | A person | `prDashboard` |
| `blocked` | A person | Core safety, `inactivity` |

`prDashboard` writes positions only when `applyLabels` includes them. `inactivity` releases an
assignment or closes a pull request without rewriting a position label (§5.1). Any move into or out
of `inProgress` belongs to the capability that owns assignment; that rule is documentation only.

### 2.2 Rules for adding a capability

Before a capability reads or writes a position, its design adds itself to the table above and
answers:

1. Which entity carries the position?
2. Is the capability producing it, consuming it, or merely refusing to act there?
3. Which exact edge and cause authorize a write?
4. Does another capability already own that edge?
5. What happens for a conflicting position, a human `blocked` label, and a newer human change?

One automatic edge has one owner. A second capability may consume the result but must not produce
the same transition. Handoffs use positions already present in the observation; capabilities do not
call one another. More than one mapped position is a conflict no capability repairs.

The rule is enforced for moves into a position: a capability sets only the meanings its
declaration's `labels` names (`undeclaredMeaning` otherwise), no meaning may be declared by two
capabilities, and the Writer column names exactly those writers (D220). Moving an item out of a
position needs no ownership: `prDashboard` may move a person's `readyToMerge` to `needsRevision`.

## 3. Example Hiero mappings

| Meaning | Example label |
|---|---|
| `awaitingTriage` | `status: awaiting triage` |
| `ready` | `status: ready for dev` |
| `inProgress` | `status: in progress` |
| `needsReview` | `status: needs review` |
| `needsRevision` | `status: needs revision` |
| `readyToMerge` | `status: ready to merge` |
| `blocked` | `status: blocked` |

These are the C++ SDK's current spellings. A repository may map `blocked` to an existing label,
but cannot replace that meaning with a different policy concept or have normal event processing
create an arbitrary new label.

## 4. Candidate issue flow

```mermaid
stateDiagram-v2
    [*] --> awaitingTriage: A new issue is observed and triageQueue is enabled.
    awaitingTriage --> ready: A maintainer completes triage.
    ready --> inProgress: A contributor is assigned.
    inProgress --> ready: The last contributor unassigns or an approved reclaim completes.
    awaitingTriage --> [*]: A human closes the issue.
    ready --> [*]: A human closes the issue or a linked merge completes it.
    inProgress --> [*]: A human closes the issue or a linked merge completes it.
```

A repository that enables assignment without `triageQueue` may map or create `ready` by hand, and
one that does not enable assignment needs no issue flow. The assignment capability keeps the
assignee state and the mapped meaning consistent; multiple assignees remain a policy question for
the assignment specification.

## 5. Candidate pull request flow

```mermaid
stateDiagram-v2
    [*] --> needsReview: Enabled checks pass.
    [*] --> needsRevision: An enabled check fails.
    needsReview --> needsRevision: A check fails or a review requests changes.
    needsRevision --> needsReview: New evidence shows that the problem is resolved.
    needsReview --> readyToMerge: The repository's review policy is satisfied.
    readyToMerge --> needsReview: The approval stops counting.
    readyToMerge --> needsRevision: A check fails after approval.
    needsReview --> [*]: The pull request merges or a person closes it.
    needsRevision --> [*]: The pull request merges or a person closes it.
    readyToMerge --> [*]: The pull request merges or a person closes it.
```

A repository may choose a smaller policy, such as a dashboard that maps and writes no workflow
label. The arrows into `needsRevision` and out of `readyToMerge` are D48's.

### 5.1 Closure and reopening

Closing is not a position and reopening is not a transition.

- Closing records why (§2) and leaves every position label untouched: the App owns only the values
  its mappings name ([`safety.md`](safety.md) §3) and does not clean up labels on close.
- Reopening clears the closure and restores nothing else, so the item comes back where it was.
- A merged pull request can never reopen. GitHub enforces it and the profile refuses it.
- `closePullRequest`, the clock-triggered destructive act `inactivity` requests once its grace has
  run (`design/guides/grace.md`), has no closure reason of its own: a pull request the App closed
  reads back as `closedByHuman`.
- No operation closes an issue.

## 6. Issue and pull request links

A capability declares when it reads across the link between a pull request and an issue, and which
link mechanism it uses. Closing references are the candidate default, matching GitHub's
close-on-merge. The App does not write an issue label merely because a linked pull request changed
state: a cross-entity write requires a separate declared operation and maintainer approval.

## 7. Human edits

Human changes are authoritative ([`safety.md`](safety.md) §3). There is no automatic repair: more
than one mapped position is a conflict that changes nothing. A coherence check must not touch
unrelated labels or force a repository to adopt the full profile, and a stricter policy is
configured, explained and tested as a policy of its own.

## 8. Optional skill policy

| Internal rung | Example label |
|---|---|
| `goodFirstIssue` | `skill: good first issue` |
| `beginner` | `skill: beginner` |
| `intermediate` | `skill: intermediate` |
| `advanced` | `skill: advanced` |

The skill ladder is an optional assignment policy, not part of the platform taxonomy. A repository
that enables it decides the rung mappings, prerequisite counts, completion rules, and whether
credit is repository-local or organization-wide.

## 9. Native fields and other representations

Priority, effort, review queue and similar facts use GitHub-native fields where those meet the
repository's needs and the required permissions are acceptable. A resolver may hide the
representation from capabilities, but the repository chooses and configures the authoritative
source. The App does not copy arbitrary issue labels onto pull requests, and creates no shared
namespace unless an enabled profile requires and validates it.
