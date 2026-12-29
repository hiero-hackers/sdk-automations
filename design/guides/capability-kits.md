# The guard kit and the settings toolkit

## 1. The shape every capability takes

```ts
async evaluate(facts, view, platform) {
    /** Why this guard exists, travelling with the guard. */
    if (isPausedByProjection(facts.position)) return [];                // §2, in the flowchart's order
    if (facts.position.kind === "conflict") return [];
    if (!view.settings.issues.enabled) return [];                       // §3, arriving typed
    return actOn(facts, view.settings, make);                           // the capability's own work
}
```

Pass the guards, then act. The guards are the flowchart's diamonds in evaluation order; the act is
its final box. `view.settings` is what this repository's block RESOLVED to against the capability's
own spec, defaults applied, every value already judged with the rest of the file (§3.2); a
capability with no settings reads an empty object. There is no loop: one record is one item
(`design/contracts/facts.md` §4), so a guard returns rather than continues.

An early return NARROWS, so nothing below re-reads what a guard above settled. A condition worth a
name gets one (`const notConflicted = …`), and one that reads plainly stays a plain `if` (the
`clarity` skill).

## 2. The three stops

Every stop a capability makes is one of three:

| The stop | How it is written | Who hears about it |
|---|---|---|
| **Silent** | `return []` / `continue` | nobody — the branch a flowchart writes as "nothing" |
| **An operator note** | `return platform.skip(summary, ...detail)` | the operator surface, once, under the capability's name |
| **A comment to the person** | an ordinary managed-comment intent through `platform.intent` | the person, and the operator through the intent's own explanation |

Only the last writes. A skip that explains where the design says nothing is a behaviour change, and
the capabilities' own suites pin the difference.

The kit is two verbs on the handle, and two stops the platform makes on a capability's behalf:

```ts
/** Stop and say why on the operator surface: one explanation, no intents. */
skip(summary: string, ...detail: readonly string[]): readonly never[];
/** The answer, or the evaluation ends as skipped with the platform's own explanation (D51). */
ask<Q>(query: Q, input: ResolverInput<Q>): Promise<ResolverOutput<Q>>;
```

`skip` returns `[]`, typed `readonly never[]` so `return platform.skip(…)` is assignable wherever an
`evaluate` returns its own intent union. `ask` ends the evaluation itself when the question goes
unanswered, so no `!answer.ok` branch is written. A closed item never reaches a capability unless it
declares `closed: true` (D59), and a label with no edge from the item's position is skipped by
`platform.intent` before the map refuses it.

- **Guards are judgements, named for the question.** `notConflicted`, `stillOpen`, "has this
  repository mapped `awaitingTriage`?". A guard that needs data reads it where it stands.
- **Deny wins, and unknown is not a pass.** A resolver that could not answer is a skip, never a
  pass (D51). `ask` enforces it; for the rare raw `resolve`, every `!answer.ok` branch stops, or
  deliberately carries on (the assignee filter).
- **The order is the flowchart's, and that is a REVIEW rule.** Guards are written in the order the
  design doc reads its diamonds, and the guard that would comment sits above any act that changes
  state. Nothing in the types enforces the order (D143).
- **No ladder type, and no combinator.** A guard that wants to branch into two ladders has found
  two KINDS, and the capability branches on the record's kind into a file per ladder.

## 3. The settings toolkit — `capability/settings`

<!-- generated: constructors -->
| Constructor | Reads | Absent reads as |
|---|---|---|
| `flag({ default })` | a boolean | `default` |
| `duration({ default })` | a length of time, written 4h or 14d | `default` |
| `duration({ inherits })` | a length of time, written 4h or 14d | `inherited` |
| `count({ default })` | a whole number, zero or more | `default` |
| `text({ optional: true })` | a string | `null` |
| `text({ optional: false })` | a string | `problem` |
| `meanings()` | a list of mapped label meanings | `empty` |
| `logins()` | a list of GitHub logins | `empty` |
| `section(fields)` | a plain group of fields with no consent of its own | `default` |
| `block(fields)` | an enabled-block | `parked` |
<!-- /generated -->

A settings file is a spec: a plain object whose values are field readers, built from the closed
vocabulary above. The capability hands it to `declareCapability` as `settings`, and `readSettings`
walks it once per file — at parse time, from `config/sections.ts` — returning the typed settings
or the list of problems. Every constructor but `spec` also takes a `doc`, one sentence saying what
the key is. `describe()` reports it beside the field's kind, its default and what an absent key
reads as, and `describeSpec(spec)` is the whole of what a generated page, `full.yml` or an editor
schema is written from. A shipped key without that sentence fails the repository checks.

`Absent reads as` is `describe().absent`: `default` the stated default, `inherited` the nearest
enclosing level's value, `null` nothing, `empty` no entries, `parked` a block read as
`{ enabled: false }`, `problem` a value the file has to state. A value of the wrong TYPE is a
problem in every row.

**`problem` is a demand on DOCUMENTS.** Every document that enables the capability has to state a
required key, `docs/examples/full.yml` included.

- **`duration`** — WRITTEN as a whole number with a unit and HELD as a whole number of hours: `4h`,
  `2d`, `14d`; `1d` is `24h`. No minutes, no weeks, no mixed units, no fractions, and a bare number
  is refused with the two strings it could have been (`write "14d" for days or "14h" for hours`).
  `default` is the written form, parsed once at construction: a spec that misspells its own default
  throws, and this is the one constructor that may. The cascade resolves reason → ladder →
  capability default, and the two floors and the ceiling ride on top of it (§3.1). The value is
  bounded above by `MAX_CLOCK_HOURS`, a century, because a clock becomes a date.
- **`count`** — a whole number, zero or more, held as written. A fraction, a negative, a string
  such as `"2d"`, a boolean and `null` are each a problem. It has no ceiling and does not cascade:
  an absent key reads its own `default`. `0` means nothing the reader knows of; when a capability
  gives it a meaning such as "uncapped", the field's `doc` says so.
- **`text`** — for guide links and references. Never parsed, never followed. A capability that
  prints one puts it through `inert()` first (`packages/core/src/capability/facts.ts`): a plain
  `https://host/path` survives unchanged and GitHub still links it, while `_`, `(`, `)`, `#`, `&`,
  `~` and `!` come back backslash-escaped and the address stops being a link. A configured address
  is never rendered as a markdown link with the title as its text: a design writes "the Signing
  Guide (configured link)" and the comment prints title and address as text.
- **`meanings`** — each entry must be one this repository mapped in that family, and an unmapped
  one is a problem.
- **`logins`** — each entry must be spelled as a GitHub login, and is held lowercase. Nothing is
  read from GitHub to judge it: a listed login that left the project stays listed until someone
  removes it.
- **`section`** — the station the group configures is switched by its own flags (`onOpen`,
  `approval`, a skill tier, a pillar), never by a consent key it does not have.
- **`block`** — consent is `enabled: true` and nothing else. A block that is absent or says anything
  else is parked, and its other fields are NOT read.

**`text` is overloaded on `optional`**, the only constructor whose TYPE an option changes: the
required form reads `string`, not `string | null`. A required `duration` is still a `number`, and
there is no required list.

**Every group constructor sweeps its own keys** (D4, D84). `section` and `block` each report a key
the spec does not name, at that key's own dotted path. `block` counts `enabled` among its own keys;
a parked block sweeps nothing, having read nothing.

### 3.1 Cascades and relations

- **Most-specific-first.** `duration({ inherits: "remindAfter" })` inside a block resolves reason →
  ladder → capability default: the reader looks at the field's own value, then the enclosing
  block's, then the capability's root field of that name.
- **A dotted `inherits` where the clock lives inside a group.** `duration({ inherits: "reap.after" })`
  is inactivity's release clock, which each level states inside its own `reap` block. Every
  enclosing level is read at the WHOLE path, so a level that writes `reap:` with no `after` in it is
  walked past, and the defaults walk descends the spec by the same path. Only `section` and `block`
  may sit on such a path: no spec may name a path through an open mapping.
- **The two floors, both from `safety/destructive`, both on the level that consents.**
  `above(target, by)` is a relation a `duration` field may declare, in HOURS:
  `after: duration({ inherits: "reap.after", above: ["remindAfter", MIN_GRACE_HOURS] })`. It is
  checked at every level where both resolve, after the cascade, and `MIN_GRACE_HOURS` — one hour —
  is the floor under whatever gap the spec states. The TARGET is resolved by `durationNamed`
  (`packages/core/src/capability/settings.ts`), which walks OUTWARD from the field's own scope the
  way the cascade does, so `after` inside an `escalate:` block is compared against the
  `remindAfter` beside the block. A target that resolves nowhere is not compared. `atLeast` is the
  second floor, over the value itself: `MIN_REAP_HOURS` — two hours — is the smallest reap of any
  kind, and a destructive clock declares it (`after: duration({ …, atLeast: MIN_REAP_HOURS })`).
  Both constants are imported, never restated, and both are judged after the ceiling. Declare them
  ON THE LEVEL THAT CONSENTS and nowhere else: a level that only passes a clock down — inactivity's
  root `reap`, and its `pullRequests` ladder, whose reasons are what act — declares neither.
- **Structural dependencies are structure.** `reapWhen` nests inside inactivity's `pullRequests`
  block, so the reasons are unreadable when the ladder is off; anywhere else `reapWhen` is
  `unknownKey` at parse time (D84). A design stating "only when" says it by nesting.

### 3.2 Judged with the file, once

`readSettings(spec, names, block)` returns `{ ok: true, value }` or `{ ok: false, problems }`, each
problem a dotted path relative to the block, a sentence, and a CODE: `unknownKey` for a key the spec
does not name at any depth (D84), `settingInvalid` for everything else. The parser prefixes each path
with `capabilities.<name>` — the block is flat, so there is no `settings` segment between them — and
rejects the whole file (D38). A settings block is judged ONCE, with the rest of the document, and a
capability is only ever handed a block that was readable.

A setting that DEMANDS a mapping is a cross-field rule §3.3 refuses: it stays a guard in the
capability that needs it, spoken through `platform.skip` under the same dotted path.

### 3.3 What a spec is not

No conditional fields, no cross-field computation beyond the two relations above, no defaults that
depend on another field's value, no custom reader functions in a spec. Where a design states a
cross-field rule — advancement's `noticeIssue` required by `noticeOn: trackingIssue` — the design's
config is what moves, to a structural form (a group under the choice that needs it), never the
toolkit. A config shape the shipped capabilities do not have grows the vocabulary by one
constructor in this file with its rule stated — never by a hook in a capability.
