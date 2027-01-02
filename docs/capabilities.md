# Capabilities

A capability is one automation you switch on. 


## The shipped capabilities

<!-- generated: capabilities -->
| Capability | What it does | Wakes on | Needs mapped | Settings keys | May write | Design |
|---|---|---|---|---|---|---|
| `triageQueue` | put a new issue in the triage queue: label it, welcome its author, hold it until triaged | the `issues` webhook | `labels.awaitingTriage` | `welcome`, `lockUntilTriaged`, `confirmUnlock`, `requirements`, `issueHeaderAndFooter` | the `awaitingTriage` label, at your spelling or the default; a comment it keeps up to date; a lock on an issue; an unlock; a header and a footer in an issue's body | [design page](../packages/capabilities/src/triageQueue/design.md) |
| `prDashboard` | one dashboard comment that tells a contributor what stops their pull request from being ready to review | the `pull_request` webhook, a schedule (hourly recheck of every open pull request) | nothing required | `checks`, `applyLabels`, `remindReviewers`, `authorRecord` | a comment it keeps up to date; the `needsRevision`, `needsReview` labels, at your spelling or the default | [design page](../packages/capabilities/src/prDashboard/design.md) |
| `inactivity` | remind about stalled work, then release it | a schedule (hourly stale-assignment sweep) | nothing required | `exemptBlocked`, `exemptMaintainers`, `exemptBots`, `remindAfter`, `reap`, `issues`, `pullRequests` | a comment it keeps up to date; an assignment's release, after a warning; a pull request's closure, after a warning | [design page](../packages/capabilities/src/inactivity/design.md) |
| `configReport` | one comment on a pull request that changes `sdk-automations.yml`, saying what merging it would start, change and stop | the `pull_request` webhook, a schedule (hourly recheck of every open pull request) | nothing required | none | a comment it keeps up to date | [design page](../packages/capabilities/src/configReport/design.md) |
| `assignment` | let a contributor claim work, and release it again | the `issue_comment` webhook | nothing required | `autoAssign`, `unassign` | a comment it keeps up to date; an assignment; an unassignment | [design page](../packages/capabilities/src/assignment/design.md) |
<!-- /generated -->

## Every setting, with its default

<!-- generated: settings -->
### `triageQueue`

```yaml
enabled: true
# mode: dry-run — optional; observe, dry-run, active, never above the file's mode, which a block leaving it out inherits
welcome: false # default — Post a welcome comment on a new issue, saying it is waiting for triage; a requirement below posts it too
lockUntilTriaged: false # default — Lock a new issue's conversation until someone with triage access marks it ready or requests more information — use mappings.labels.ready and mappings.labels.needsInfo to override "status: ready" and "status: needs info". Locking always posts the welcome
confirmUnlock: false # default — Mention the author when needsInfo unlocks the issue or the team marks it ready; does nothing unless lockUntilTriaged is on
requirements: # default — What a triaged issue carries, one opt-in item each, shown as a checklist in the welcome; the checklist never moves the issue
  skill: false # default — Show in the welcome's checklist whether the issue carries exactly one mapped skill label, from mappings.skills; the repository creates those labels
issueHeaderAndFooter: # off until enabled — Write a header above and a footer below the author's text, in the body of an issue that carries exactly one skill label; each key below is a tier from mappings.skills; one someone edited or removed is left as they left it; leave prerequisite numbers to assignment's skillGate, whose reply states them
  enabled: true
  goodFirstIssue: # default — This repository's own words for the issues that mappings.skills.goodFirstIssue labels, whatever that label is called; refused where the file does not map it
    header: [] # none — Lines written above the author's text, replacing the built-in header; an @ in one notifies nobody
    footer: [] # none — Lines written below the author's text, replacing the built-in footer; an @ in one notifies nobody
  beginner: # default — This repository's own words for the issues that mappings.skills.beginner labels, whatever that label is called; refused where the file does not map it
    header: [] # none — Lines written above the author's text, replacing the built-in header; an @ in one notifies nobody
    footer: [] # none — Lines written below the author's text, replacing the built-in footer; an @ in one notifies nobody
  intermediate: # default — This repository's own words for the issues that mappings.skills.intermediate labels, whatever that label is called; refused where the file does not map it
    header: [] # none — Lines written above the author's text, replacing the built-in header; an @ in one notifies nobody
    footer: [] # none — Lines written below the author's text, replacing the built-in footer; an @ in one notifies nobody
  advanced: # default — This repository's own words for the issues that mappings.skills.advanced labels, whatever that label is called; refused where the file does not map it
    header: [] # none — Lines written above the author's text, replacing the built-in header; an @ in one notifies nobody
    footer: [] # none — Lines written below the author's text, replacing the built-in footer; an @ in one notifies nobody
```

### `prDashboard`

```yaml
enabled: true
# mode: dry-run — optional; observe, dry-run, active, never above the file's mode, which a block leaving it out inherits
checks: # default — The quality checks this repository runs — each one off until it is enabled
  dcoSignoff: # off until enabled — Say so when a commit carries no Signed-off-by trailer
    enabled: true
    # guide: "…" — optional; A page explaining how to sign commits, shown to the contributor when this check fails
  gpgSignature: # off until enabled — Say so when a commit has no verified signature
    enabled: true
    # guide: "…" — optional; A page explaining how to sign commits, shown to the contributor when this check fails
  mergeConflicts: # off until enabled — Say so when the branch does not merge cleanly
    enabled: true
    # guide: "…" — optional; A page explaining how to resolve merge conflicts, shown to the contributor when this check fails
  linkedIssues: # off until enabled — Say so when a pull request references no issue
    enabled: true
    # guide: "…" — optional; A page explaining how to link an issue, shown to the contributor when this check fails
    assignedIssues: # off until enabled — Say so when the author is not assigned to every linked issue
      enabled: true
      # guide: "…" — optional; A page explaining how to get assigned, shown to the contributor when this check fails
applyLabels: [] # none — The positions the dashboard may set: needsRevision on any failure or while a reviewer's change request stands, needsReview when every check passes on a pull request that is ready for review
remindReviewers: # off until enabled — Remind reviewers, in a new comment, about a pull request that has waited on them
  enabled: true
  remindEvery: 14d # default — How long a pull request waits on reviewers, with no review, review request or new commit, before each reminder
  notify: [] # none — The people each reminder names; with none listed it names nobody
authorRecord: # off until enabled — Tell the author, on the dashboard, how many issues they have completed here
  enabled: true
  pullRequests: false # default — Also count the pull requests the author has had merged here, and other people's they have reviewed
```

### `inactivity`

```yaml
enabled: true
# mode: dry-run — optional; observe, dry-run, active, never above the file's mode, which a block leaving it out inherits
exemptBlocked: true # default — Leave anything carrying the blocked meaning alone — no reminder, no release
exemptMaintainers: [] # none — Logins never reminded or released, and whose pull requests are never closed
exemptBots: false # default — Leave pull requests a bot opened alone — a bot assignee is never reminded either way
remindAfter: 30d # default — Silence before a reminder, for every ladder and reason that sets none of its own
reap: # default — The release clock every ladder and reason inherits — consent is each acting level's own
  after: 60d # default — Silence before release — an issue is unassigned, a pull request closed
issues: # off until enabled — Run the ladder on assigned issues that have no open pull request
  enabled: true
  remindAfter: 30d # inherited from the level above — Silence before this level's reminder, taken from the level above when unset
  reap: # off until enabled — Release what this level reminded about — absent or off means remind and never act
    enabled: true
    after: 60d # inherited from the level above — Silence before this level's release, taken from the level above when unset
pullRequests: # off until enabled — Run the ladder on pull requests, linked to an issue or not
  enabled: true
  remindAfter: 30d # inherited from the level above — Silence before this level's reminder, taken from the level above when unset
  reap: # default — The release clock every reason below inherits — consent is each reason's own
    after: 60d # inherited from the level above — The release clock this ladder's reasons inherit, taken from the capability default when unset
  reapWhen: # default — The pull-request states the ladder applies in — one outside them is left alone
    draft: # off until enabled — Pull requests GitHub is holding as drafts — no mapping needed
      enabled: true
      remindAfter: 30d # inherited from the level above — Silence before this level's reminder, taken from the level above when unset
      reap: # off until enabled — Release what this level reminded about — absent or off means remind and never act
        enabled: true
        after: 60d # inherited from the level above — Silence before this level's release, taken from the level above when unset
    changesRequested: # off until enabled — Pull requests a reviewer asked for changes on, with no commit since — no mapping needed
      enabled: true
      remindAfter: 30d # inherited from the level above — Silence before this level's reminder, taken from the level above when unset
      reap: # off until enabled — Release what this level reminded about — absent or off means remind and never act
        enabled: true
        after: 60d # inherited from the level above — Silence before this level's release, taken from the level above when unset
    needsRevision: # off until enabled — Pull requests carrying your needsRevision label, where a quality failure moves fast
      enabled: true
      remindAfter: 30d # inherited from the level above — Silence before this level's reminder, taken from the level above when unset
      reap: # off until enabled — Release what this level reminded about — absent or off means remind and never act
        enabled: true
        after: 60d # inherited from the level above — Silence before this level's release, taken from the level above when unset
```

### `configReport`

No settings. `configReport` declares no keys, so its block holds `enabled`, a `mode` if it states one, and nothing else.

### `assignment`

```yaml
enabled: true
# mode: dry-run — optional; observe, dry-run, active, never above the file's mode, which a block leaving it out inherits
autoAssign: # off until enabled — Assign a commenter who uses this repository's assign command — needs mappings.commands.assign
  enabled: true
  claimableOnlyWhen: [] # none — An issue is claimable only while it carries one of these meanings; empty allows any open issue except needsInfo and configured exclusions
  notClaimableWhen: [] # none — An issue carrying any of these meanings is not claimable, whatever claimableOnlyWhen says
  capIgnores: [] # none — An open assignment carrying any of these meanings does not count toward maxOpen
  maxOpen: 2 # default — How many open assignments in this repository a person may hold before a claim is refused; 0 means uncapped
  skillGate: # off until enabled — Open a skill tier only to someone who has completed enough issues of the tier below in this repository — needs mappings.skills
    enabled: true
    beginner: 0 # default — Completed issues of the mapped tier below that open a beginner issue; 0 leaves it open
    intermediate: 0 # default — Completed issues of the mapped tier below that open an intermediate issue; 0 leaves it open
    advanced: 0 # default — Completed issues of the mapped tier below that open an advanced issue; 0 leaves it open
    linkOpenIssues: false # default — Link the refusal to this repository's open, unassigned, claimable issues at the tier the commenter can claim
    showProgress: false # default — Say on the claim confirmation how many issues the claimer has completed of the number the next tier asks for
  newcomerWelcome: # off until enabled — Welcome, on the claim confirmation, a claimer who has completed no issue in this repository
    enabled: true
    resources: [] # none — Lines listed under the welcome, in the order written: pages to open first, where to ask; an @ in one notifies nobody
unassign: # off until enabled — Release the commenter's own assignment when they use this repository's unassign command — needs mappings.commands.unassign
  enabled: true
```
<!-- /generated -->

## How the App wakes

**Webhooks.** GitHub POSTs one delivery per event; the App verifies it, records it, and evaluates
every enabled capability that declared that event. Nothing happens for an event no capability
declared.

**The schedule.** Every hour the App sweeps every open issue and pull request and evaluates the
scheduled capabilities against each one, with the clocks a webhook cannot carry: how long an
assignment has been quiet, whether a linked pull request is open, when the last review landed. A
contributor resets their own clock by typing the mapped `working` command in a comment, or by
pushing.

Both paths end the same way: a report per delivery naming every decision and why, and — in
`active` — the writes. In `dry-run` the report names each write the App would have made
instead. [Troubleshooting](troubleshooting.md) lists every code a report can carry.
