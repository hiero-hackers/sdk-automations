<p align="center">
  <img src="design/brand/wordmark.svg" alt="Hammock" width="100%">
</p>
<p align="center"><b>Triage, issue claims, pull request checks and stalled-work reminders in one GitHub Action, all reading the same picture of the repository.</b></p>
<p align="center"><a href="https://github.com/hiero-hackers/sdk-automations/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/hiero-hackers/sdk-automations/actions/workflows/ci.yml/badge.svg"></a> <a href="https://github.com/hiero-hackers/sdk-automations/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://github.com/hiero-hackers/sdk-automations/actions/workflows/codeql.yml/badge.svg"></a> <a href="https://scorecard.dev/viewer/?uri=github.com/hiero-hackers/sdk-automations"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/hiero-hackers/sdk-automations/badge"></a> <a href="https://github.com/hiero-hackers/sdk-automations/releases"><img alt="Release" src="https://img.shields.io/github/v/release/hiero-hackers/sdk-automations?include_prereleases&sort=semver"></a> <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/License-Apache%202.0-blue.svg"></a> <a href="https://discord.com/invite/hyperledger"><img alt="Discord" src="https://img.shields.io/badge/Discord-Hiero%20on%20LFDT-5865F2?logo=discord&logoColor=white"></a></p>
<p align="center"><a href="docs/installing.md">Install</a> · <a href="docs/">Docs</a> · <a href="docs/capabilities.md">Capabilities</a> · <a href="design/architecture.md">Architecture</a> · <a href="CONTRIBUTING.md">Contributing</a> · <a href="SECURITY.md">Security</a></p>

Hammock is a GitHub Action that takes the repetitive contributor-facing work off a repository's
maintainers through one `hammock.yml` and on`hammock.workflow`. [ Installation Guide](docs/installing.md).

Maintainers can accept default features or switch on the features a
repository wants. It writes nothing until explicitly enabled, and a preview helps you confirm before merging.

Pre-1.0, piloting on [hiero-hackers/analytics](https://github.com/hiero-hackers/analytics) and [hiero-hackers/sdk-automations](https://github.com/hiero-hackers/sdk-automations).

## What Hammock offers

Hammock offers a full suite of contributor automations all in one place:

| Feature | Config key | What a repository gets |
|---|---|---|
| [New issue triage](#new-issue-triage) | `triageQueue` | new issues labelled for triage, with an optional welcome and a lock until triaged |
| [Claiming issues](#claiming-issues) | `assignment` | contributors claim and release issues with a comment, within the limits the repository sets |
| [Pull request dashboard](#pull-request-dashboard) | `prDashboard` | one comment per pull request saying what stops it being ready to review, and optionally a label |
| [Stalled work reminders](#stalled-work-reminders) | `inactivity` | a reminder on stalled assignments and pull requests, then, where enabled, their release |

Every feature is off until enabled as declared in [The Schema](docs/automations.schema.json).

The docs call a feature a capability:
[Learn More About Capabilities ](docs/capabilities.md) and [View Setup Examples](docs/examples/).

## Why one Action, not several

Hammock offers a configurable, one-stop-shop for contributor facing automations. By combining a full suite of automations, capabilities can read shared state and thus enable more comprehensive features.


```mermaid
flowchart LR
    opened(["Issue opened"]) -->|"New issue triage"| ready(["Ready for work"])
    ready -->|"Claiming issues"| claimed(["Claimed"])
    claimed -->|"the contributor opens a pull request"| open(["Pull request open"])
    open -->|"Pull request dashboard: whose move it is"| merged(["Reviewed and merged"])
    claimed -.->|"Stalled work reminders: remind, then release"| ready
    open -.->|"Stalled work reminders: remind, then close"| claimed
```

## Working Examples

Config key `triageQueue`. Every new issue a person opens gets the triage label. A repository can
add a welcome, a checklist of what triage still owes, and a lock on the conversation until someone
with triage access adds the ready label. It can also write a header and footer into an issue that
carries one skill label, telling a contributor how to work on an issue of that level.

```mermaid
flowchart LR
    O(["Issue opened"]) --> L["Triage label added"]
    L --> W["Welcome comment, if asked"]
    W --> K["Conversation locked, if asked"]
    K --> T{{"A maintainer adds the ready label"}}
    T --> U["Unlocked, and the author told, if asked"]
    S(["One skill label on the issue"]) --> H["Header and footer written into the issue, if asked"]
```

<p align="center"><img src="docs/readme-triage.png" alt="A triage welcome comment on a locked issue, with a checklist saying the team sets one skill label" width="760"></p>

## Claiming issues

Config key `assignment`. A contributor comments the repository's assign command, `/assign` below,
and is assigned or told why not and what to do next. Every check after the first is optional. Their
own unassign command releases the claim. A maintainer who assigns through GitHub is never gated or
undone.

```mermaid
flowchart TD
    C(["/assign on an issue"]) --> H{"Already assigned to someone else?"}
    H -->|yes| R1["Refused: already claimed"]
    H -->|no| D{"Marked not claimable, such as blocked or awaiting triage?"}
    D -->|yes| R2["Refused: names the mark, and what to wait for"]
    D -->|no| Q{"Carries a mark the repository requires, such as ready?"}
    Q -->|no| R3["Refused: names the mark it needs"]
    Q -->|yes| T{"Is its skill level open to this contributor?"}
    T -->|no| R4["Refused: how many completed issues open it, and the level open now"]
    T -->|yes| M{"Under the limit on open claims?"}
    M -->|no| R5["Refused: at the limit"]
    M -->|yes| W["Assigned, with a confirmation and a welcome for a newcomer"]
```

> Hi @alice, this issue is at the `skill: intermediate` tier, which opens here after 3 completed
> `skill: beginner` issues. You have completed 1 so far. Issues at the `skill: beginner` tier are
> open to you.

## Pull request dashboard

Config key `prDashboard`. One comment per pull request, kept up to date, whose headline says whose
move it is. The checks are DCO sign-off, a verified signature, merge conflicts, a linked issue and
the author's assignment to it, each switched on separately. A repository can also have it set
needs-revision and needs-review labels, remind reviewers of a pull request that has waited on them,
and tell the author how many issues they have completed here.

<p align="center"><img src="docs/readme-dashboard.png" alt="A dashboard comment on a pull request: merge conflicts pass, the issue link check fails" width="760"></p>

```mermaid
flowchart LR
    P(["Pull request opened or updated"]) --> C{"Does an enabled check fail?"}
    C -->|yes| Y["Waiting on you: each failing check, with its fix"]
    C -->|no| R{"A reviewer's change request with no commit since?"}
    R -->|yes| Y
    R -->|no| D{"Still a draft?"}
    D -->|yes| F["Draft: mark it ready when you want a review"]
    D -->|no| V["Waiting on reviewers"]
```

## Stalled work reminders

Config key `inactivity`. An hourly sweep follows two kinds of stalled work: an assigned issue with
no open pull request, and a pull request left in draft, under a change request, or marked for
revision. Each gets one reminder. Only where the repository switched release on does the issue's
assignee then get unassigned, or the pull request closed. Anything marked blocked is left alone.

```mermaid
flowchart LR
    S(["Quiet past the reminder time, 30 days by default"]) --> R["Reminder: the reason, the fix and the date"]
    R --> A{"A commit, or a /working comment?"}
    A -->|yes| Z["The clock starts again"]
    A -->|no| E{"Release switched on, and the date reached?"}
    E -->|no| N["Nothing more"]
    E -->|yes| X["Unassigned, or closed, with a comment saying why"]
```

> Hi @alice, we found no open pull request linked to your issue after 30 days. Still
> working on it? Comment `/working` to let us know development is active, otherwise this
> assignment will be released on **2026-09-21**.

## Config change preview

Config key `configReport`. A pull request that changes `hammock.yml` gets one comment
listing what merging it would start, change and stop, a close or an unassignment first:

> **After this merges the Action closes pull requests or unassigns people where it does not today.**
>
> **Starts**
>
> - **Close** a draft pull request idle for 60 days, after a reminder at 30 days —
>   `inactivity.pullRequests.reapWhen.draft.reap`

## Try it before it writes

Add the two files [Installing](docs/installing.md) shows. Nothing changes on GitHub until the file
says `active` and the workflow sets `arm-writes: "true"`.

```mermaid
flowchart LR
    A["Add the two files, at dry-run"] --> B["Read each run's summary: what it would change, and why"]
    B --> C["Arm writes, with only the config change preview active"]
    C --> D["Switch on one feature per pull request, reading its preview first"]
```

## Safe by construction

- The configuration is read from the default branch; a run never checks out a contributor's code.
- Every decision is recorded with its reason, and a refusal carries a [code](docs/troubleshooting.md) that explains it.
- Before a write, GitHub is read again to check nothing changed; after it, to check the write landed.
- A release or a close comes only after a public warning and its grace period.

---
Apache-2.0 · [Code of Conduct](CODE_OF_CONDUCT.md) · [AI policy](AI_POLICY.md) · DCO sign-off required
