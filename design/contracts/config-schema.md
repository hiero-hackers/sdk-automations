# Repository Configuration Contract

> **Built for the current shell** — `packages/core/src/config/` parses and validates the document;
> `packages/runtime/src/shell/decide/config.ts` fixes its repository path. The closed vocabularies below are locked by
> `packages/dev/checks/test/spec-drift.test.ts`, and every rejection shape is exercised by the in-package
> corpus in `packages/core/test/config/documents.ts`.

This is the contract the implementation satisfies today. Configuration reporting, mapped-label existence
checks, permission-readiness checks, inheritance, and schema migration are future work; they are listed in
§7 rather than written here as if they already ran.

## 1. Source and authority

- The repository file is **`sdk-automations.yml` at the repository root** (D93).
- With App credentials, the read adapter fetches it from the repository's default branch. Credential-free
  development and CI read an operator-maintained local copy through the same `ConfigSource` seam.
- An absent file and an empty file both produce the no-configuration result: `observe`, no capabilities,
  no mappings, and no principals.
- The file at a pull request's **head sha is a report input only**: the `configAtHead` resolver
  parses it with the same parser and hands a capability the result, and nothing decided under it
  ever becomes the repository's configuration, which stays the default branch's copy.
- A parsed configuration is stamped with the revision supplied by the caller. The revision is not a YAML
  key and is persisted with the delivery report.
- Configuration contains reviewed policy, never delivery, retry, effect, schedule, or audit state.

## 2. Document boundary

`parseConfigDocument` accepts YAML text and always returns a value; a hostile document does not escape as
an exception.

- Duplicate YAML keys are rejected. Keeping the last value could turn an earlier `mode: observe` into an
  effective `mode: active` without a visible validation error.
- Alias expansion is capped at ten. Configuration has no legitimate need for a large alias graph.
- The root and every named section that is documented as a mapping must actually be a mapping.
- Syntax errors and semantic errors carry a machine-readable code, a maintainer-facing message, and a
  dotted path where one exists. Where a path exists the error also carries the 1-based line it resolves
  to: the path is walked from the root, a mapping entry's line is its key's, and a path the document
  holds only part of lands on its nearest present ancestor (a missing `mappings.labels.ready` on the
  `labels:` line). The line is absent when nothing of the path is present or the document never became
  a mapping, and for the two syntax errors, whose message already carries a position. It is a hint for
  annotation; the code and the path remain the contract.
- One error anywhere rejects the whole document. The parser never salvages a valid-looking fragment from
  an invalid file (D38).

## 3. Schema shape

```yaml
mode: observe
capabilities:
  triageQueue:
    enabled: false
    mode: observe
    welcome: true
mappings:
  labels:
    awaitingTriage: "status: awaiting triage"
    ready: "status: ready for dev"
  commands:
    assign: "/assign"
  skills:
    goodFirstIssue: "skill: good first issue"
principals:
  maintainerTeam: hiero-sdk-maintainers
```

The accepted top-level keys are exactly:

| Key | Current contract |
|---|---|
| `schemaVersion` | Optional; omission is version `2`, the only version read. Every other stated value — `1`, a present null, a quoted number — is `schemaVersionUnsupported` (D222). A future format must state its own version to be read as one. |
| `mode` | Optional; omission defaults to `observe`, while a present null or invalid value is rejected. |
| `since` | Optional `YYYY-MM-DD` UTC date, inherited by every block; absent is no bound. An idle clock that started before it starts at it, and an intent on an item last touched before it is recorded as `beforeSince`. Never judged against `updated_at` (D255). |
| `capabilities` | Optional mapping from an admitted capability name to a flat block: an `enabled` boolean, an optional `mode`, and beside them the keys the capability's spec reads. |
| `mappings` | Optional; contains the `labels`, `commands` and `skills` families. |
| `principals` | Optional string-to-string mapping. |

Unknown keys are rejected at the top level, inside `mappings`, and inside each capability block.

### Capability admission

- Names use lower-camel configuration-key syntax: `/^[a-z][a-zA-Z0-9]*$/`.
- Every configured name must appear in the caller's directly admitted `knownCapabilities` list, even when
  `enabled: false`. Unknown and retired names are rejected with `capabilityUnknown`; there is no retirement
  tombstone in the current direct-set model (D58's earlier registry design no longer exists).
- Only the boolean value `true` enables a capability. Omission is false; strings and numbers are rejected.
- `enabled` and `mode` are reserved at the top of a block, and a declaration naming either as a
  setting is refused at boot: the block is flat, so the platform's key and a setting would be one key.
  Nested levels need no rule — the kit's own block constructors own their `enabled`, and a nested
  block takes no `mode`.
- A block's `mode`, when stated, is `observe`, `dry-run` or `active`; anything else is `modeInvalid` at
  `capabilities.<name>.mode`. `disabled` is not a block mode: `enabled: false` is how a capability is
  switched off, and one meaning gets one spelling. A stated mode above the file's is
  `capabilityModeAboveFile` at the same path (§4). Both are judged on a disabled block too, as its
  settings are. When the file's own `mode` is invalid the bound is not judged: the file is rejected
  either way, and a bound that failed would name the wrong fix.
- Every key of a block other than `enabled` and `mode` IS a setting, and they are read together against the
  admitted capability's declared SPEC — the settings toolkit of `design/guides/capability-kits.md` §3.
  The spec's keys are the legal names, so an undeclared name is `unknownKey` at
  `capabilities.<name>.<key>`; its fields judge the values, so a value a field cannot read is
  `settingInvalid` at that value's own dotted path. Both apply whether the block is enabled or
  disabled (D84). A `settings:` wrapper is therefore refused by name at `capabilities.<name>.settings`
  rather than read as a setting the capability declares. The value stored is what the spec RESOLVED,
  with every default applied.
- The VALUE read happens only when `mappings` and `principals` parsed, because a settings value may name
  one of their entries; the KEY sweep always runs. The file is rejected either way, and a value judged
  against a family that failed would name the wrong line — the rule the required-meaning check follows.
- Every admitted capability states a spec. There is no name-only admission: with the spec as the schema
  for a block, "admitted by name and nothing else" has no honest reading, and a caller that means "this
  capability takes no setting" says so with the empty spec.

### Mapping families

Families come in two kinds and share ONE reader (D127): a closed set of meanings, a non-empty
spelling, and injectivity judged under the family's own fold, with the maintainer's spelling kept for
writes. A CLOSED family's meanings are the platform's. An OPEN family lets the repository name the
meanings too, so the only question left about a key is its shape.

- **`labels`** (closed) — the mappable meanings in [`catalogue.md`](catalogue.md); the spelling is a
  GitHub label, folded by trimming and case-folding.
- **`commands`** (closed) — `assign`, `unassign`, `working`; the spelling is what a contributor types
  and must start with `/`, folded the same way.
- **`skills`** (closed) — `goodFirstIssue`, `beginner`, `intermediate`, `advanced`, in that ladder
  order; the spelling is a GitHub label.
- **`alerts`** (open) — the repository names each alert; the spelling is a GitHub label, folded as
  `labels`'s is.

- The label fold matches GitHub label-name uniqueness, so two meanings cannot map to spellings GitHub
  treats as the same label (D34, D55). The command fold matches what a contributor types.
- `skills` and `labels` share GitHub's label namespace, so one label cannot be both a position and a tier;
  the cross-family collision is `skillNotInjective`, reported at the tier that named it.
- The skill ladder's ORDER is the contract, not the set: a capability gating a tier compares by index.
- An OPEN family's entry is a bare spelling, exactly as a closed family's is, and its KEY is admitted
  on shape alone: any name matching the capability-name pattern, which is camelCase and dot-free like
  every other key the parser takes. A malformed name and a spelling that is not a non-empty string are
  one code. Notifications' native project field form (`{ field, value }`) is that design's phase 2;
  when the project-field read has an endpoint-matrix row the VALUE widens to a string-or-object union,
  and a widening accepts every file written against the bare form, so no schema version moves (D148).
- An open family's labels join the one label namespace too. It is read after the closed families, so a
  collision names the later spelling — the one a maintainer changes.
- No declaration may require an open family's entry: `requiredMappings` is checked against a closed
  meaning set, and an open family has none.
- Every label meaning has a default spelling (`LABEL_DEFAULTS`, D203): a document that maps nothing
  gets all seven, and `mappings.labels` overrides one meaning at a time. A spelling the document
  gives one meaning that is another unmapped meaning's default is `labelNotInjective`.
- A capability enabled without a mapping its declaration requires is `meaningRequired`, pathed at
  `mappings.<family>.<meaning>`. Disabled capabilities require nothing, and every missing mapping is
  reported at once (D84). Labels have defaults, so this reaches the other families only.
- The parser does **not** currently call GitHub to confirm that a mapped label exists. That is an
  activation check still to build.

## 4. Repository modes

The file's `mode` is a **ceiling and a default**. A capability whose block states no `mode` runs in
the file's; one that states a mode runs in that, and the mode may be equal to the file's or lower,
never higher. So an empty file is still `observe`, and the top line still bounds the blast radius of
every capability in the file — lowering it below a block's stated mode rejects the whole file, which
stops every capability until the block is lowered too. The rows below describe a capability's
**effective mode**: `disabled` only ever arrives from the file.

| Mode | Current behavior |
|---|---|
| `disabled` | Core still evaluates enabled capabilities and declared resolvers, then refuses every screened intent with `modeDisabled`; it approves no effect. |
| `observe` | Core records findings and record-only intent explanations, never an effect to apply. This is the safe default. |
| `dry-run` | The same record-only decision path as `observe`, plus a `wouldApply` finding naming each effect that reached the mode rule. No identity is minted and nothing is prepared. |
| `active` | A valid core mode, honoured only where writes are armed. The hosted shell started without `APP_SLUG` records `modeUnsupported` before `decide()` whenever an enabled capability's effective mode is `active`, while one started with `APP_SLUG` beside the credential triad applies effects, behind the standing gate — App-owned comment identity (D125) and the armed FX-gate protocol (`packages/dev/lab/protocols/8.2-first-effects.md`). The Action decides the file and every `active` block as `dry-run` until `arm-writes` is `"true"`, then applies (`packages/runtime/src/shell/compose/action/run.ts`). |

For modes that reach `decide()`, the process kill switch is the first safety verdict for each returned
intent. It does not prevent capability or resolver evaluation, and the shell intercepts `active` before
`decide()`. A true transport/evaluation stop is deferred (D117). Capability enablement remains a separate
gate.

## 5. Failure behavior

Invalid configuration returns no partial `RepositoryConfig`. In the runnable shell it becomes one durable
`configRejected` record and the delivery completes: retrying the same webhook cannot repair the file, while
a later commit containing a fix arrives as a new delivery.

The following mitigations named by D38 are **not built yet**:

- a pull-request check annotating invalid `sdk-automations.yml` changes;
- a repository-visible effective-configuration or health report;
- permission diagnostics before capability evaluation.

`active` no longer waits on them. Unarmed, the hosted shell records `modeUnsupported` before `decide()`
and the Action decides it as `dry-run`. The hosted shell honours `active` when `APP_SLUG` arms it,
behind the standing gate (D125, protocol 8.2), and the Action when `arm-writes` is `"true"`.

## 6. Rejection codes

| Code | Meaning |
|---|---|
| `documentUnparseable` | YAML could not be safely converted, including excessive alias expansion. |
| `duplicateKey` | The YAML repeats a key. |
| `notAMapping` | The document or a mapping-shaped section has another type. |
| `unknownKey` | A closed mapping contains an unsupported key. |
| `schemaVersionUnsupported` | `schemaVersion` is stated and is not the unquoted number `2`; absence is version `2`. |
| `sinceInvalid` | `since` is present but is not a real calendar date written `YYYY-MM-DD`. |
| `modeInvalid` | The file's `mode` is present but is not one of §4's values, or a block's `mode` is present but is not `observe`, `dry-run` or `active`. |
| `capabilityNameInvalid` | A capability name is not a valid configuration key. |
| `capabilityEnabledNotBoolean` | `enabled` is present but is not a boolean. |
| `capabilityModeAboveFile` | A block states a mode above the file's; the message names both modes and both fixes — raise the file, or lower the block. |
| `capabilityUnknown` | The application did not directly admit the configured capability name. |
| `settingInvalid` | A settings value the admitted capability's spec cannot read, at that value's own path — `capabilities.<name>.<key>`, with no `settings` segment. |
| `meaningNotMappable` | A label mapping names a meaning outside the closed catalogue. |
| `meaningRequired` | An enabled capability declares a meaning the document has not mapped. |
| `labelInvalid` | A mapped label is not a non-empty string. |
| `labelNotInjective` | Two meanings map to one GitHub-equivalent label name. |
| `commandNotMappable` | A command mapping names a command outside the closed set. |
| `commandInvalid` | A mapped command is not a non-empty string starting with `/`. |
| `commandNotInjective` | Two commands map to one word a contributor types the same way. |
| `skillNotMappable` | A skill mapping names a tier outside the ladder. |
| `skillInvalid` | A mapped tier label is not a non-empty string. |
| `skillNotInjective` | Two tiers map to one label, or a tier maps to a label a meaning already holds. |
| `alertInvalid` | An alert name is not a valid configuration key, or its label is not a non-empty string. |
| `alertNotInjective` | Two alerts map to one label, or an alert maps to a label an earlier family already holds. |
| `principalNameInvalid` | A principal name is not a valid configuration key. |
| `principalNotAString` | A principal value is not a string. |

## 7. Deliberately deferred

- Check mapped-label existence and live installation grants before activation.
- Build the pull-request validation check and effective-configuration report required by D38.
- Decide deprecation, retention and rollback policy for a future format (Q14); absence being the current version is decided (D222).
- Add inheritance between files only if repeated repository demand justifies it; the current version
  has none. A block inheriting its file's `mode` is §4's ceiling, not this.
- Keep `active` writing nothing in every composition that wires no write path, and keep the armed one behind
  the standing gate (D125, protocol 8.2) until that protocol has been re-run against the operations as
  they stand.

## 8. The editor schema

`docs/automations.schema.json` is JSON Schema draft 2020-12, generated from the shipped specs and the
top-level vocabulary by `pnpm contracts`, and served from the default branch for a
`# yaml-language-server: $schema=…` modeline. It is a shape-and-spelling check and nothing more: mapping
injectivity and the shared label namespace, a settings value naming a meaning or principal this file
maps, a `duration`'s ceiling and `above` relation and the cascade, a block's `mode` against the file's, and the enabled-capability required-mapping rule are
all cross-field and stay the parser's. The schema's own top-level `description` says so, so a maintainer
cannot read a green editor as a parsed file (D149).
