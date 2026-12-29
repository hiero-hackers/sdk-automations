# Cross-SDK Service and Label Architecture

Maintainer automation across the C++, Python and JavaScript SDKs as it runs today, and the page the
Python migration reads. Synthesized from twelve per-repository audits frozen 2026-07-17, in git
history; a correction is a new decision row, not an edit.

## 1. The service groups, from the top down

C++ is a hub and spoke off one config file; Python is roughly 40 small workflows; JavaScript has
no lifecycle automation, only Slack notifications, a PR formatting gate and CI (group 6 only).

```mermaid
flowchart TB
    subgraph INTAKE["1. Triage and Intake"]
        A1[New-issue moderation and lock]
        A2[Triage finalize]
        A3[Triage review request]
        A4[GFI-candidate notify]
    end
    subgraph ASSIGN["2. Assignment and Skill Ladder"]
        B1[/assign self-serve/]
        B2[/unassign/]
        B3[Skill prerequisite gates]
        B4[Assignment-limit enforcement]
        B5[Reviewer to assignee]
        B6[Mentor rotation]
    end
    subgraph PRREV["3. PR Quality and Review"]
        C1[PR checks: DCO, GPG, conflict, link]
        C2[Review to status labeling]
        C3[Review-queue state machine]
        C4[Linked-issue sync and enforce]
        C5[Sibling-conflict recheck]
    end
    subgraph LIFE["4. Lifecycle and Inactivity"]
        D1[Inactivity reaper, warn then close]
        D2[Activity ping /working/]
        D3[Inactivity reminders]
    end
    subgraph PROG["5. Recommendation and Progression"]
        E1[Post-merge next-issue recommend]
        E2[Level-up detection]
        E3[Milestone assignment]
    end
    subgraph NOTIFY["6. Notifications"]
        F1[P0 and critical alert]
        F2[Community and office-hours]
        F3[Workflow-failure feedback]
        F4[CodeRabbit AI triggers]
    end
    subgraph ADMIN["7. Admin and Hygiene"]
        G1[Spam-list maintenance]
        G2[Repo-hygiene checks]
    end
```

The repo-hygiene checks (broken links, test-file naming) sit close to CI and are deprioritized.

## 2. The same capabilities, compared across the SDKs

Status: 🟢 both · 🔵 C++ only · 🟣 Python only · ⚪ retired. A blank JS cell means absent.

| Group | Capability | C++ | Python | JS | Status (C++ vs Python) | Notes |
|---|---|:--:|:--:|:--:|:--:|---|
| 1. Intake | New-issue moderation and lock until approved | | ✅ | | 🟣 | `moderate-new-issues` plus `approved-issues` |
| 1. Intake | Triage finalize (`/finalize`: validate, retitle, promote) | ✅ | | | 🔵 | validated against the central config |
| 1. Intake | Triage review request (ping the triage team on a PR) | | ✅ | | 🟣 | `request-triage-review` |
| 1. Intake | GFI-candidate notification | | ✅ | | 🟣 | `bot-gfi-candidate-notification` |
| 2. Assign | Self-serve `/assign` with eligibility gates | ✅ | ✅ | | 🟢 | C++ uses central limits; Python uses per-tier handlers plus the spam list |
| 2. Assign | `/unassign` | ✅ | ✅ | | 🟢 | C++ reverts the status label; Python is assignee-only |
| 2. Assign | Skill-ladder prerequisite gating | ✅ | ✅ | | 🟢 | C++ uses `skillPrerequisites` (beginner needs 2 closed GFI, intermediate 3 closed beginner, advanced 3 closed intermediate); the same skill label also drives the GFI cap and the `/finalize` title and body rewrite, so it is far more than a recommendation hint; Python uses the advanced and intermediate guards, which unassign on a fail |
| 2. Assign | Assignment-limit enforcement | ✅ | ✅ | | 🟢 | C++ uses `maxOpenAssignments` and `maxGfiCompletions`; Python uses spam-list caps |
| 2. Assign | Reviewer becomes PR assignee | | ✅ | | 🟣 | `on-review` |
| 2. Assign | Mentor rotation on assignment | | ✅ | | 🟣 | chained inside the GFI handler, via `mentor_roster.json` |
| 3. PR | PR quality checks (DCO, GPG, conflict, issue-link) plus a dashboard | ✅ | partial | | 🟢 | C++ has a unified dashboard; Python only enforces the linked issue, by closing the PR |
| 3. PR | PR formatting gate (conventional title plus assignee present) | | | ✅ | | JS-only and active (`pr_check.yml`, `statuses: write`); Python had `bot-conventional-pr-title.js` but it is archived/dead code; C++ folds checks into its dashboard instead |
| 3. PR | Auto-assign the PR author | ✅ | | | 🔵 | part of PR Open Checks |
| 3. PR | Review result becomes a status label | ✅ | | | 🔵 | the fork-safe relay sets `needs revision` |
| 3. PR | Review-queue state machine (`queue:*`) | | ✅ | | 🟣 | `review-sync` on a `*/30` cron |
| 3. PR | Linked-issue label sync (issue and PR) | | ✅ | | 🟣 | the fork-safe relay, additive only |
| 3. PR | Linked-issue enforcement (close PRs with no linked issue) | | ✅ | | 🟣 | C++ checks and labels for this but never closes |
| 3. PR | Sibling-conflict recheck on merge | ✅ | | | 🔵 | re-evaluates the other open PRs |
| 4. Life | Inactivity reaper (warn, then close or unassign) | ✅ | ✅ | | 🟢 | C++ warns at 5 days and acts at 7; Python acts at 21 days with no warning |
| 4. Life | Activity ping `/working` (resets the timer) | | ✅ | | 🟣 | read by the reaper and the reminder |
| 4. Life | Inactivity reminders (issue with no PR, inactive PR) | | ✅ | | 🟣 | comment-only, a step before unassigning |
| 5. Prog | Post-merge next-issue recommendation | ✅ | ✅ | | 🟢 | both walk a skill ladder |
| 5. Prog | Level-up detection and congratulation | ✅ | ✅ | | 🟢 | |
| 5. Prog | Milestone assignment on merge | ✅ | | | 🔵 | on the linked issues or the PR |
| 6. Notify | Generic event-to-Slack notifications (issue, PR, comment, merge, release opened) | | | ✅ | | JS-only; six read-only notifiers to one Slack channel; C++ and Python have no generic open-event Slack feed, only targeted alerts |
| 6. Notify | P0 or critical issue alert | | ✅ | | 🟣 | on `priority: critical` |
| 6. Notify | Community and office-hours reminders | | ✅ | | 🟣 | fortnightly crons |
| 6. Notify | Workflow-failure feedback on a PR | | ✅ | | 🟣 | reacts to 7 named CI checks; a notification service, not CI itself; matches the 7 by exact workflow-name string, so a rename silently breaks it |
| 6. Notify | CodeRabbit AI plan and review triggers | | ✅ | | 🟣 | matches the goals.md idea that AI should be complementary |
| 7. Admin | Spam-list maintenance | | ✅ | | 🟣 | hourly cron plus a tracking issue |
| 7. Admin | Slash-command dispatcher (one shared parser) | ✅ | | | 🔵 | architectural; Python dispatches per workflow instead |
| 7. Admin | Repo-hygiene checks (broken links, test naming) | | ✅ | ✅ | 🟣 | Python: per-PR and monthly link plus test-naming; JS: a scheduled link check only (`broken-links.yaml`), no tracking issue |
| Retired | Merge-conflict bot, auto-draft, draft explainer and reminder, missing or unassigned linked issue, verified commits, conventional title, standalone GFI-notify and mentor | | archived | | ⚪ | the 10 files in Python's `workflows/archive/` |

The JavaScript SDK implements three rows, all outside the lifecycle core: a PR formatting gate
(title plus assignee), generic event-to-Slack notifications, and a scheduled link check.

## 3. The end-to-end maintainer-automation flow

C++ is `▣`, Python is `◆`, and both is `●`.

```mermaid
flowchart TD
    O((Issue opened)) --> MOD["◆ Moderate and lock (pending-review)"]
    MOD --> APPR["◆ Approve, then unlock"]
    APPR --> TRI["▣ /finalize: validate and promote\n(awaiting triage to ready for dev)"]
    TRI --> POOL{{ready for dev pool}}
    O -. "C++ has no moderation step" .-> TRI
    POOL --> ASSIGN["● /assign: eligibility, skill ladder, limits\n(ready for dev to in progress)"]
    ASSIGN --> WORK["● Contributor works\n◆ /working resets the inactivity timer"]
    WORK -->|stalls| REAP["● Inactivity reaper\n▣ warn at 5 days, close at 7   ◆ 21 days, no warning\nunassign and reset the status"]
    REAP --> POOL
    WORK --> PR((PR opened))
    PR --> CHECK["▣ PR checks set needs review or needs revision\n◆ linked-issue enforcement closes a PR with no issue"]
    CHECK --> QUEUE["◆ Review-queue sync\njunior to committers to maintainers to ready-to-merge"]
    CHECK --> REVIEW["▣ Review submitted sets needs revision\n◆ reviewer becomes assignee"]
    REVIEW --> QUEUE
    QUEUE --> MERGE((PR merged))
    MERGE --> CLEAN["▣ Strip status:* and assign a milestone (C++)\n◆ Python: merged PRs simply drop out of the queue sync"]
    CLEAN --> RECO["● Recommend the next issue and check for a level-up"]
    RECO --> POOL
```

The label-level state machines behind these stops, and the map of how the services depend on each
other through shared state, are in the per-repository audits.

## 4. A normalized view of the labels that exist today

The label strings that exist across the two SDKs, the same idea in one row.

| Namespace | Values across both SDKs | Where the two SDKs differ |
|---|---|---|
| `status:` (work lifecycle) | `awaiting triage`, `ready for dev`, `in progress`, `blocked`, `needs review`, `needs revision`, `ready-to-merge` | C++ owns the issue and PR status set; Python adds `status: ready-to-merge` (hyphenated) from its review queue |
| `skill:` (the ladder) | `good first issue`, `beginner`, `intermediate`, `advanced` | Python also has the bare `beginner` (drift C), the title-case `Good First Issue` (drift D), and `Good First Issue Candidate` |
| `priority:` | `critical`, `high`, `medium`, `low` | Python also carries `Priority: Critical` (drift B) |
| `queue:` (review routing) | `junior-committer`, `committers`, `maintainers` | Python-only |
| `notes:` (bookkeeping) | `automated`, `spam`, `spam-list-update`, `broken markdown links`, `mentor-duty` | Python-only, mostly inline literals |
| `lifecycle:` (intake gate) | `pending-review`, `approved` | Python-only |
| `meta:` | `open to community review`, `discussion` | Python-only |

The four drift sets, and where the two spellings diverge:

| Drift | What exists today | Where they differ |
|---|---|---|
| A | `Good First Issue Candidate` and `good first issue candidate` | constant and template vs the workflow gate's casing; `contains()` matches either |
| B | `priority: critical` and `Priority: Critical` | two casings, both accepted via `||` |
| C | `skill: beginner` and bare `beginner` | namespaced vs bare, in one triage branch |
| D | shared `GOOD_FIRST_ISSUE_LABEL` and a hand-typed copy | defined once vs duplicated inline |

C++ has one config file and never types a label by hand, so it has zero drift; Python's drift comes
from the same idea being written in scattered places.

**Open questions** for maintainers: which classifications should be GitHub native tags or fields
rather than labels (`priority` already is one, `effort` may follow); whether `status:` and the
`lifecycle:` intake gate should be one namespace; whether `notes:` and `meta:` should be one; and
what each label should do (drive automation, signal to humans, or both).

## Appendix Z: out of scope (a non-goal)

CI, build, release and security stay as native Actions per repo (`goals.md`, Non-goals). In both
SDKs these workflows touch no labels.
