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

Pre-1.0, piloting on [hiero-hackers/analytics](https://github.com/hiero-hackers/analytics) and [hiero-hackers/hammock](https://github.com/hiero-hackers/sdk-automations).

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

Everything
shown is something a repository switches on in `hammock.yml` and can configure.

### New issue triage

**New issues can receive a `status: triage` label** when can lock a conversation or block assignment until `status: ready`.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/triage-dark.webp"><img src="docs/readme/triage-light.webp" alt="A new issue: the triage label is added, a welcome comment lists the skill label the team still has to set, and the conversation is locked" width="760"></picture></p>

**Each issue can be automatically edited to fit a skill level.** Once an issue has one skill label, Hammock
writes a header and a footer around the author's text, which can be configured.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/issue-guide-dark.webp"><img src="docs/readme/issue-guide-light.webp" alt="An issue whose text now sits between a beginner-level header and a four-step guide to claiming it and opening a pull request" width="760"></picture></p>

A beginner issue gets the beginner heading and the `how to work on this` footer.

### Claiming issues

**Contributors can claim issues.** Can be done automatically via `/assign` once the issue is `status: ready`. There are optional guards a maintainer can set, such as maximum assignment limits.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/claim-triage-dark.webp"><img src="docs/readme/claim-triage-light.webp" alt="A contributor comments /assign on an issue still in triage and is told it cannot be claimed until the team finishes triage" width="760"></picture></p>

**A contributor can progress and be limited to the level of skill they have mastered.** A repository can set how many completed issues
of one level are required to be able to assign to the next. 

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/claim-level-dark.webp"><img src="docs/readme/claim-level-light.webp" alt="A claim on an intermediate issue is refused: the level opens after three completed beginner issues, the contributor has one, and the open beginner issues are linked" width="760"></picture></p>

**New contributors can be welcomed with documents and helpful URLs shared.** 

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/claim-welcome-dark.webp"><img src="docs/readme/claim-welcome-light.webp" alt="A contributor is assigned after commenting /assign; the confirmation gives their progress to the next level and a newcomer welcome with three pointers" width="760"></picture></p>

A claim is also refused, with the reason and the next step, on an issue that is already assigned
or marked blocked, and for a contributor at the repository's limit on open claims.

### Pull request dashboard

**A dashboard helps maintainers and contributors keep track of PR progress.** 

A simple checklist declaring what needs to pass to be `status: ready to review`. Repositories can opt in to check for GPG, DCO signing and etc. The contributor learns what they need to fix without human feedback. 

The PR dashboard can also state key facts about the contributor's history in this repository.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/dashboard-dark.webp"><img src="docs/readme/dashboard-light.webp" alt="A dashboard comment headed Waiting on you: sign-off, merge and issue-link checks pass, the signature and assignment checks fail with a guide each, and the author's completed issues and merged pull requests are listed" width="760"></picture></p>

**When the wait is on the reviewers, they are the ones reminded.** A pull request that passes
every check and then sits with no review, review request or new commit brings a reminder to the
people the repository names, every 14 days unless it sets another interval.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/reviewers-dark.webp"><img src="docs/readme/reviewers-light.webp" alt="A comment telling a named reviewer that a pull request has waited on reviewers for 14 days with every check passing" width="760"></picture></p>

### Stalled work reminders

**Stalled work is optionally reminded and cleaned-up later.** An hourly sweep looks
for assigned issues with no open pull request as well as assigned issues without recent activity.

Assigned contributors can push a `/working` comment to restart the clock. 

Unassigning and closing happen only where a repository asks for them.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/stalled-issue-dark.webp"><img src="docs/readme/stalled-issue-light.webp" alt="A reminder that an assignment will be released on a named date unless the contributor comments /working, then the unassignment nine days later with a comment saying why" width="760"></picture></p>

### Config change preview

**A settings change explains what the github action is being configured to do.** A pull request that changes `hammock.yml`
gets one comment illustrating changes.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/config-preview-dark.webp"><img src="docs/readme/config-preview-light.webp" alt="A comment on a pull request that changes hammock.yml: it warns that merging starts unassigning people, lists what starts and what changes, and shows which capabilities would be writing" width="760"></picture></p>

---
Apache-2.0 · [Code of Conduct](CODE_OF_CONDUCT.md) · [AI policy](AI_POLICY.md) · DCO sign-off required
