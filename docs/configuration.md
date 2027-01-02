# Configuration reference

`sdk-automations.yml` in the repository root, read from the default branch. Start with
[Installing](installing.md); [`examples/`](examples/) has files to copy.

## The file at a glance

6 top-level keys. A capability's own block may go deeper:

```yaml
schemaVersion: 2              # ── top level. Optional; omit it, the only value is 2
mode: dry-run                 # ── top level. Optional, default: observe
since: 2026-11-04             # ── top level. Optional, default: no bound. A UTC date, inherited by every block

capabilities:                 # ── top level. Optional, default: nothing enabled
  triageQueue:                     #    └─ one block per capability, keyed by its name
    enabled: true             #       └─ boolean, default: false
    mode: observe             #       └─ optional, default: the file's mode, never above it
    welcome: true            #       └─ that capability's own options, keys defined by it

mappings:                     # ── top level. Optional, default: no meanings available
  labels:                     #    └─ one of four families that may appear under mappings
    awaitingTriage: "status: triage"    # └─ one line per meaning: your label name
    ready: "status: ready for dev"
  commands:                   #    └─ the words contributors type
    assign: "/assign"
  skills:                     #    └─ the difficulty ladder, as labels
    goodFirstIssue: "good first issue"
  alerts:                     #    └─ YOUR alert names, each carried by a label
    p0: "P0-🔥"

principals:                   # ── top level. Optional, default: none
  maintainerTeam: "hiero-sdk-js-maintainers"    # └─ one line per role: a single name
```

In the headings below, dots mean nesting: `capabilities.<name>.enabled` is the `enabled` line
inside one capability's block. Nothing is required: an empty file, or no file, means `observe`.

## Key definitions

### `schemaVersion`

| | |
|---|---|
| Type | integer |
| Required | no |
| Default | `2` |
| Allowed | `2` |

Leave it out; the only value is `2`.

### `mode`

| | |
|---|---|
| Type | string |
| Required | no |
| Default | `observe` |
| Allowed | `disabled`, `observe`, `dry-run`, `active` |

The mode every capability runs in unless its own block says otherwise, and the most any capability
may do ([`capabilities.<name>.mode`](#capabilitiesnamemode)).

| Mode | Reads | Reports | Records what it would do | Writes |
|---|---|---|---|---|
| `disabled` | yes | findings plus `modeDisabled` refusals | no | no |
| `observe` | yes | yes | yes—record-only | no |
| `dry-run` | yes | yes | yes—record-only, plus a `wouldApply` line naming each change | no |
| `active` | yes | yes | no—it applies each change; unarmed, the Action runs it as `dry-run` | yes, where writes are armed |

`active` writes only where the workflow sets `arm-writes: "true"`
([Installing](installing.md#arming-writes)); until then it runs as `dry-run`. Values are
case-sensitive, and `mode:` with no value is an error.

### `since`

| | |
|---|---|
| Type | string, a calendar date written `YYYY-MM-DD` (UTC) |
| Required | no |
| Default | none — the automations act on everything |

The day the automations start caring about. It is never judged by an item's `updated_at`, which
moves for every label, comment and bot write. Every block inherits it.

| Capability | What `since` does |
|---|---|
| `inactivity` | an idle clock that started earlier starts on that day, so an old assignment is reminded a full `remindAfter` later and released a full `reap.after` later; none is exempt |
| `prDashboard` | a pull request neither opened nor pushed to since that day gets no dashboard and no label, until its next push |
| `configReport` | a pull request neither opened nor pushed to since that day gets no report, until its next push |
| `triageQueue`, `assignment` | nothing: they act on events, so only a `since` still in the future holds them back |

A pull request left alone is recorded as `beforeSince` and counted in the job summary; a push
brings it in, a label or an edit does not. Every idle clock older than `since` comes due at the
same hour, so expect those reminders together.

### `capabilities`

| | |
|---|---|
| Type | mapping of capability name → that capability's block |
| Required | no |
| Default | `{}` — nothing enabled |

Keys are capability names in camelCase. A name the Action does not ship is an error, enabled or
not.

### `capabilities.<name>.enabled`

| | |
|---|---|
| Type | boolean |
| Required | no |
| Default | `false` |

A real boolean: `"true"` in quotes, `yes` and `1` are errors.

A block with settings and no `enabled: true` is off, and the file still parses. The report on a pull
request that edits this file says so: `off`, written without `enabled: true`.

### `capabilities.<name>.mode`

| | |
|---|---|
| Type | string |
| Required | no |
| Default | the file's `mode` |
| Allowed | `observe`, `dry-run`, `active` — at most the file's `mode` |

One capability's own mode, for promoting capabilities one at a time:

```yaml
mode: active                 # the most any capability may do, and the default
capabilities:
  triageQueue:
    enabled: true            # inherits active
  prDashboard:
    enabled: true
    mode: dry-run            # held back until its own approval
  inactivity:
    enabled: true
    mode: observe
```

- A block above the file's mode is `capabilityModeAboveFile`, and the whole file is rejected.
- `disabled` is not a block mode. Switch a capability off with `enabled: false`.
- A capability added to an `active` file inherits `active` and writes as soon as the file merges.
  State a lower `mode` on its block to hold it back.
- A block that states its mode keeps it when the file's mode is raised.

### `capabilities.<name>.<key>`

| | |
|---|---|
| Type | whatever that setting declares — a boolean, a number, a list, or a block of its own |
| Required | no |
| Default | the capability's documented value for that key |

A capability's options sit beside its `enabled`; [Capabilities](capabilities.md) lists each one's
keys and defaults. An undeclared name is `unknownKey` and a wrong value is `settingInvalid`, in
disabled blocks too.

- **A clock is a whole number with a unit:** `4h` or `14d`, not `14`, `2w`, `90m` or `1d4h`. The
  shortest wait before anything is released or closed is two hours.
- **What `0` means is per key,** and the key's own sentence on [Capabilities](capabilities.md) says.
- **Capabilities share only the label vocabulary.** `prDashboard` applies your `needsRevision`
  label, and `inactivity`'s `reapWhen.needsRevision` runs a clock on pull requests carrying it.
  There is no way to make one capability wait for another.

### `mappings`

| | |
|---|---|
| Type | mapping with up to four keys: `labels`, `commands`, `skills`, `alerts` |
| Required | no |
| Default | every label meaning at its default spelling (the table under [Label mappings](#label-mappings)); no commands, skills or alerts |

See [Label mappings](#label-mappings), [Command mappings](#command-mappings),
[Skill mappings](#skill-mappings) and [Alerts](#alerts). An enabled capability that needs a
command, skill or alert you have not mapped is `meaningRequired`.

### `principals`

| | |
|---|---|
| Type | mapping of role name → a single name, as a string |
| Required | no |
| Default | `{}` |

People or teams a capability can refer to. Each value is one non-empty string, a login or an
`org/team` slug, and the App writes `@` in front of it.

## Label mappings

The App thinks in fixed meanings, and this maps each to your label. A meaning you do not map keeps
its default spelling. A label the repository lacks is defined when first needed, with the colour
and description below; a label you created is never edited.

| Meaning | Typical use | Default spelling | Defined as, when the repository lacks it |
|---|---|---|---|
| `awaitingTriage` | New, nobody has looked yet | `status: triage` | `#fbca04` New; waiting for a maintainer to triage |
| `needsInfo` | Author input requested before work can start | `status: needs info` | `#d4c5f9` Waiting for more information from the issue author |
| `ready` | Triaged and available to pick up | `status: ready` | `#0e8a16` Triaged and ready to be picked up |
| `inProgress` | Someone is on it | `status: in progress` | `#1d76db` Someone is working on it |
| `needsReview` | Waiting on a reviewer | `status: needs review` | `#5319e7` Waiting for a maintainer's review |
| `needsRevision` | Reviewer sent it back | `status: needs revision` | `#d93f0b` Changes are needed before review |
| `readyToMerge` | Approved, awaiting merge | `status: ready to merge` | `#006b75` Approved and waiting to merge |
| `blocked` | Paused by a human — the App reads this and never sets it | `status: blocked` | `#b60205` Paused by a person; every clock waits |

- No two meanings may share a label. The duplicate check ignores case and surrounding spaces;
  otherwise the label is used exactly as written.
- The App sets only the labels its enabled capabilities ask for. There is no global switch:
  disable the capability, or empty its list of labels to set, such as `prDashboard`'s `applyLabels`.
- Only people set `blocked`. The Action leaves a blocked item alone until the label is removed.
- The report on a pull request that edits this file lists the labels each enabled capability may
  set.

## Command mappings

```yaml
mappings:
  commands:
    assign: "/assign"       # claim an issue
    unassign: "/unassign"   # give it back
    working: "/working"     # "still on it" — resets the inactivity clock
```

A command starts with `/`, and no two acts may share one, ignoring case and surrounding spaces. It
counts only as the first word of a line, outside a code block, in a newly created comment. An
unmapped act does nothing.

## Skill mappings

The difficulty ladder as labels, easiest first. The order is fixed.

```yaml
mappings:
  skills:
    goodFirstIssue: "good first issue"
    beginner: "skill: beginner"
    intermediate: "skill: intermediate"
    advanced: "skill: advanced"
```

The label rules apply, and a label cannot be both a tier and a meaning.

## Alerts

You name these, and a capability's settings may refer to them.

```yaml
mappings:
  alerts:                     # you invent these names
    p0: "P0-🔥"
    security: "Security"
```

Names are camelCase and the label rules apply. An alert's label cannot also be a meaning's or a
tier's, and a setting that names an alert you did not map is an error.

## Rules that may surprise you

- **Any error rejects the whole file.** The run records `configRejected` and evaluates nothing;
  every error is reported at once.
- **Only the default branch's file is the configuration.** A pull request's copy is parsed for the
  report on that pull request, and nothing is ever decided under it.
- **The report compares, where GitHub can merge.** It lists what merging the pull request would
  start, change and stop, against the file on the default branch. A pull request that does not merge
  cleanly, or that GitHub has not judged yet, gets its own copy described, with a line saying why
  nothing was compared.
- **A file over 64 KB is rejected unread.** The full example is under 6 KB.
- **The editor schema checks shape and spelling only.** Rules that span keys stay the parser's: two
  meanings sharing a label, a setting naming a meaning or principal the file does not map, one clock
  against another, a block's `mode` against the file's, and a mapping an enabled capability requires.

## Every way the file can be wrong

The exact codes the App reports, and what to fix.

| Code | What it means |
|---|---|
| `documentUnparseable` | The YAML itself is broken; the message names the line and column. Or the file is over 64 KB, and was not read |
| `duplicateKey` | The same key appears twice; delete one |
| `notAMapping` | Something is a list or a bare value where `key: value` pairs belong |
| `unknownKey` | A key the schema does not have — usually a typo. Includes a setting name the capability never declared |
| `schemaVersionUnsupported` | A stated `schemaVersion` is not the unquoted number `2` — omit the key |
| `sinceInvalid` | `since` is not a real calendar date written `YYYY-MM-DD` (a day that does not exist, a time of day, a bare year, or a number) |
| `modeInvalid` | `mode` is not one of the four modes, or a block's `mode` is not `observe`, `dry-run` or `active` (check case and quoting; switch a capability off with `enabled: false`) |
| `capabilityNameInvalid` | Capability names are camelCase, like `prDashboard` |
| `capabilityEnabledNotBoolean` | `enabled` must be literally `true` or `false` — not `"true"`, not `1` |
| `capabilityModeAboveFile` | A block's `mode` is above the file's `mode`; raise the file's, or lower the block's |
| `capabilityUnknown` | The capability is not available in this application; remove its block or run an application that ships it |
| `settingInvalid` | A value in a capability's block is not what that setting takes — the message names the path and what it must be |
| `meaningNotMappable` | A key under `mappings.labels` is not in the meanings table above |
| `meaningRequired` | An enabled capability needs a mapping you have not made; the message names the line to add |
| `labelInvalid` | A label that is empty, only spaces, or not a string |
| `labelNotInjective` | Two meanings map to the same label; give one a different name |
| `commandNotMappable` | A key under `mappings.commands` is not one of `assign`, `unassign`, `working` |
| `commandInvalid` | A command that is empty, not a string, or does not start with `/` |
| `commandNotInjective` | Two acts map to the same word; give one a different one |
| `skillNotMappable` | A key under `mappings.skills` is not one of the four tiers |
| `skillInvalid` | A tier label that is empty, only spaces, or not a string |
| `skillNotInjective` | Two tiers share a label, or a tier uses a label `mappings.labels` already claims |
| `alertInvalid` | An alert name that is not camelCase, or a label that is empty, only spaces, or not a string |
| `alertNotInjective` | Two alerts share a label, or an alert uses a label another family already claims |
| `principalNameInvalid` | A principal name is not camelCase, like `maintainerTeam` |
| `principalNotAString` | A principal must be a single non-empty name, as a string |
