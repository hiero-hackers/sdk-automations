# notifications — ping the right people when a configured label arrives

Archived (D282): no repository has asked for it. Hiero's priority is a native field, not a label.
Reopen for individual users if a repository asks. Count managed comments for deduplication.
See [protocol 6.11, question 4](../../../dev/lab/protocols/6.11-review-facts-fields-labels-mentions.md#question-4-action-mentions).
Use a username in personal repositories. An optional `org/team` needs separate delivery evidence.

In a personal repository, the Action used the default `GITHUB_TOKEN` to post one or two
individual mentions in a single comment. All addressed users reported GitHub inbox alerts
on both issues and PRs. Nobody reported alerts for the plain control comments.
PR comments returned 403 with `issues: write` alone and succeeded after adding `pull-requests: write`.

In both trials, recipients marked the PR read and saw it become unread again after a new
comment repeated the mentions. Existing subscriptions could explain the repeat alerts.
Keep one comment per subscription per item to avoid duplicate alerts.
Delivery to organization teams remains untested.

## What the output looks like

One ping per subscription per item, ever:

> @example-maintainer — 🚨 this issue was marked **priority: critical**.

> @example-triage — ⚠️ this issue was marked **priority: high**.

## What the config looks like

```yaml
capabilities:
  notifications:
    enabled: true
    subscriptions: # alert name → who gets pinged
      critical:
        notify: maintainer
      high:
        notify: triage

mappings:
  alerts: # repo-defined alert names → the label that carries each
    critical: "priority: critical"
    high: "priority: high"

principals:
  maintainer: "example-maintainer"
  triage: "example-triage"
```

The same schema in a repository that spells its priorities its own way:

```yaml
capabilities:
  notifications:
    enabled: true
    subscriptions:
      p0:
        notify: maintainer
      security:
        notify: securityTeam

mappings:
  alerts:
    p0: "P0-🔥"
    security: "Security"

principals:
  maintainer: "hiero-ledger/solo-maintainers"
  securityTeam: "hiero-ledger/solo-security"
```

`mappings.alerts` is an open-keyed mapping family: alert names are the repository's own, spellings
are injective with every other label mapping. A native project field —
`{ field: Priority, value: Critical }` — is phase 2: the day the project-field read has an
endpoint-matrix row, an entry's value widens to a string-or-object union, which accepts every file
written against today's label string.

## How it works

Subscriptions map an alert to a user or team. One ping per subscription per item, and the Action never echoes
its own label writes.

```mermaid
flowchart LR
    L["issues / pull_request labeled — an alert meaning arrives"] --> A{"applied by this Action itself?"}
    A -->|yes| N["nothing — no self-echo"]
    A -->|no| P["postManagedComment — the ping, naming the label and the principal"]
```

| Phase | Ships | Needs first |
|---|---|---|
| 1 | label-arrival pings | the `alerts` fact group, as a declared need: it left the catalogue with nothing reading it. The open-keyed `alerts` family stays (`config/schema.ts`, `OPEN_MAPPING_FAMILIES`) |
| 2 | field-value alerts — the native `Priority` form | issue-field values on the observations · the Action experiment: do field edits deliver a webhook, and on which event? · a matrix row for the field read |

Not planned: direct Discord/Slack sends — the GitHub↔Slack/Discord integrations forward the
in-repo ping, and nothing here ever holds a secret.

| Declaration | Value |
|---|---|
| `triggers` | `issues` (labeled) · `pull_request` (labeled) |
| `facts` / `needs` | `issue` and `pullRequest`, needing no group. `alerts` is a plain field on both kinds rather than a group, so there is nothing to need: every producer reads it |
| `resolvers` | `isAutomationActor` (exists) — only to skip the Action's own label writes |
| `intents` | `postManagedComment` only |
| Permissions | repository: `issues:read`, `pull_requests:write`, `issues:write` · organization: none |
| Platform needs | durableState: none · crossItemCoordination: false · externalDelivery: false |

`issues` reads no group on an issue record and `pull_request` reads `readiness` on a pull-request
record, so a declaration needing no group boots on both triggers.

## Verified by

| Scenario | Proves |
|---|---|
| Maintainer applies the `critical` label | one ping naming the label and the recipient |
| Label removed and re-applied | no second ping — identity, not events |
| Redelivered `labeled` event | one ping — managed identity |
| Two subscriptions fire on one item | two pings, separately deduplicated |
| The Action's own label write (another capability's `applyMappedLabel`) | silence — no self-echo |
| Subscription naming an unmapped alert or unknown principal | rejected with the file, not silently ignored |
| Alert label applied to a pull request | pings the same as an issue — both surfaces subscribe |
| `mode: dry-run` | the exact ping named as `wouldApply`; nothing posted |
