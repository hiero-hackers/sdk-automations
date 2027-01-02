# Writing a capability

## 1. The design page

Write the page as a file named for the capability under `packages/capabilities/proposals/`, where
a design is a proposal until it is approved to be built (D189). The first line is the capability's
name, a spaced em-dash, and its one-sentence job; the four section headings below it are checked,
so keep them exactly:

```markdown
# draftNotice — when a pull request opens as a draft, say what happens when it leaves draft

## What the output looks like
## What the config looks like
## How it works
## Verified by
```

Fill the four sections the way `packages/capabilities/src/prDashboard/design.md` does. Once the
design is approved, make `packages/capabilities/src/draftNotice/` and move the page in as
`design.md`.

A design that reads or writes a position (`design/architecture.md` §8) answers:

1. Which entity carries the position?
2. Is the capability producing it, consuming it, or merely refusing to act there?
3. Which exact edge and cause authorize a write?
4. Does another capability already own that edge?
5. What happens for a conflicting position, a human `blocked` label, and a newer human change?

```bash
pnpm --filter @hiero-hackers/automation-checks test
```

## 2. The settings

`settings.ts` is a spec: the keys a repository may write beside `enabled`, each with the sentence the
generated documentation prints. The vocabulary is the constructor table in `design/reference.md`
§9. Everything an author imports comes through `@hiero-hackers/automation-core/author`
(`packages/core/src/author/index.ts`).

```ts
import { flag, spec } from "@hiero-hackers/automation-core/author";

export const DRAFT_NOTICE_SETTINGS = spec({
    mentionAuthor: flag({ default: true, doc: "Address the notice to the pull request's author" }),
});
```

The spec is a plain object whose values are field readers, built from that closed vocabulary. The capability hands it to `declareCapability` as `settings`, and `readSettings`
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
  capability default, and the two floors and the ceiling ride on top of it (§2.1). The value is
  bounded above by `MAX_CLOCK_HOURS`, a century, because a clock becomes a date.
- **`count`** — a whole number, zero or more, held as written. A fraction, a negative, a string
  such as `"2d"`, a boolean and `null` are each a problem. It has no ceiling and does not cascade:
  an absent key reads its own `default`. `0` means nothing the reader knows of; when a capability
  gives it a meaning such as "uncapped", the field's `doc` says so.
- **`text`** — for guide links and references. Never parsed, never followed. It is the
  maintainer's own, so a capability prints it as written, or through `quiet()` where it may name
  people, and GitHub links a plain `https://host/path`. `inert()` is for what an outsider wrote, and
  breaks an address (`packages/core/src/capability/facts.ts`). A configured address
  is never rendered as a markdown link with the title as its text: a design writes "the Signing
  Guide (configured link)" and the comment prints title and address as text.
- **`meanings`** — each entry must be one this repository mapped in that family, and an unmapped
  one is a problem.
- **`logins`** — each entry must be spelled as a GitHub login, and is held lowercase. Nothing is
  read from GitHub to judge it: a listed login that left the project stays listed until someone
  removes it.
- **`texts`** — each entry must be one line of text, and is held trimmed. Never parsed, never
  followed. These are the maintainer's own lines, so a capability prints each through `quiet()`
  (`packages/core/src/capability/facts.ts`): a link stays a link, and an `@` that would notify
  someone no longer does.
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

### 2.1 Cascades and relations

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

### 2.2 Judged with the file, once

`readSettings(spec, names, block)` returns `{ ok: true, value }` or `{ ok: false, problems }`, each
problem a dotted path relative to the block, a sentence, and a CODE: `unknownKey` for a key the spec
does not name at any depth (D84), `settingInvalid` for everything else. The parser prefixes each path
with `capabilities.<name>` — the block is flat, so there is no `settings` segment between them — and
rejects the whole file (D38). A settings block is judged ONCE, with the rest of the document, and a
capability is only ever handed a block that was readable.

A setting that DEMANDS a mapping is a cross-field rule §2.3 refuses: it stays a guard in the
capability that needs it, spoken through `platform.skip` under the same dotted path.

### 2.3 What a spec is not

No conditional fields, no cross-field computation beyond the two relations above, no defaults that
depend on another field's value, no custom reader functions in a spec. Where a design states a
cross-field rule — advancement's `noticeIssue` required by `noticeOn: trackingIssue` — the design's
config is what moves, to a structural form (a group under the choice that needs it), never the
toolkit. A config shape the shipped capabilities do not have grows the vocabulary by one
constructor in `packages/core/src/capability/settings.ts` with its rule stated — never by a hook in a capability.

## 3. The capability

`capability.ts` holds the declaration and `evaluate`. The declaration names the trigger, the group it
reads, and what it may do. Three guards are never written: a closed item never arrives, an
unanswered resolver ends the evaluation as skipped, and a label with no edge is skipped. `readiness`
is declared because the capability reads it, and boot refuses the declaration if the `pull_request`
producer did not read that group.

```ts
import { declareCapability, mentions, type Capability } from "@hiero-hackers/automation-core/author";
import { DRAFT_NOTICE_SETTINGS } from "./settings.ts";

export const draftNoticeDeclaration = declareCapability({
    name: "draftNotice",
    triggers: [{ kind: "event", event: "pull_request" }],
    needs: ["readiness"],
    settings: DRAFT_NOTICE_SETTINGS,
    resolvers: [],
    intents: ["postManagedComment"],
});

export const draftNotice: Capability<typeof draftNoticeDeclaration> = {
    declaration: draftNoticeDeclaration,

    async evaluate(facts, config, platform) {
        if (!facts.readiness.draft) return [];
        const to = config.settings.mentionAuthor ? `${mentions([facts.author])} — ` : "";
        return [
            platform.intent({
                operation: "postManagedComment",
                desired: {
                    kind: "notice",
                    body: `${to}This pull request is a draft. Mark it ready for review when it is, and the checks will run.`,
                },
                cause: "pullRequestOpenedAsDraft",
                explain: "Told the author what a draft waits for.",
            }),
        ];
    },
};
```

State `cause`: it is part of the intent's identity, so the same occasion always builds the same effect
(D65). Claims are read off the record; name one only to narrow it. Put the sentence a contributor
reads in `messages.ts` once there is more than one.

```bash
pnpm --filter @hiero-hackers/automation-capabilities exec tsc --noEmit
```

### 3.1 What you declare

The fields are `CapabilityDeclaration`'s, in `packages/core/src/capability/declaration.ts`.

- `declareCapability` takes the shorter form: `facts` is implied by an event trigger (each webhook
  producer yields one kind; a schedule trigger states its kinds), `needs` may be one list or a list
  per kind (D214), and `requiredMappings` defaults to empty.
- A need on a kind the capability does not declare, or a group that kind does not carry (`review`
  on an issue), is a declaration error at boot; written per kind it does not compile.
- A need must be read by the producer each declared trigger names: an event names the webhook
  producer of that event, a schedule names the sweep (`design/reference.md` §2). The refusal names
  the trigger, the group and the producers that do read it.
- `labels` names the meanings the capability may set, and is non-empty exactly when `intents` holds
  `applyMappedLabel` (D204). No meaning may be declared by two capabilities (D220).
- `requiredMappings` says which meanings must be mapped, by family, before the capability may be
  enabled; an omitted family demands nothing (D84).
- `closed: true` wakes the capability for a closed item too (D59).
- Permissions, action class and idempotency are not declaration fields (D62).

### 3.2 What arrives

- `facts` is `FactsFor<D>`: the declared kinds, each with its own needed groups read. `"unread"`
  cannot reach a capability that declared the group, and a group it did not declare is typed
  `Unread` for it (D211).
- Every record carries `position`, `author` and `actor`, which is `null` on a sweep. An issue
  record also carries `arrival`, `null` when the observation carries no transition. None of the
  four is a group.
- `assignees` is each assignee with the clock that assignment started. `links` is an issue's open
  linked pull requests, and on a pull request each linked issue with its own assignees' clocks.
  `review` is the changes-requested decision, `reapableSince` and the last commit. `readiness` is
  the draft flag and the opening date.
- A pull-request record carries no head sha. A capability that needs the commit a pull request
  points at asks a resolver, which reads it at the moment of asking.
- `command` is read by `issue_comment` alone, and is never `null`: "this comment issued nothing" is
  `issued: null`. Only a `created` comment issues a command, and a command is the first word of a
  line outside a code block.
- `trigger` is for reports and the idempotency occasion. A capability may log it and never branch
  on it.
- `config` is `CapabilityView<D>`: `settings` as the spec resolved them, the NAMES of the mapped
  meanings in each family and of the declared principals, and `since`. It carries no label string,
  command word, team behind a principal, mode, enabled flag or sibling's block (D71).
- A capability names a command in the words it posts with `commandWord("unassign")`, and the
  platform spells it as the repository maps it (D254). The capability never reads the spelling.
- A skill tier is placed the same way with `skillWord("beginner")`, and prints as its label (D273).
- A link to open issues is placed with `openIssuesLink(text, search)`, the search by name; the
  platform builds its target (D274).

### 3.3 The stops

```ts
async evaluate(facts, view, platform) {
    /** Why this guard exists, travelling with the guard. */
    if (isPausedByProjection(facts.position)) return [];                // the stops, in the flowchart's order
    if (facts.position.kind === "conflict") return [];
    if (!view.settings.issues.enabled) return [];                       // §2, arriving typed
    return actOn(facts, view.settings, make);                           // the capability's own work
}
```

Pass the guards, then act. The guards are the flowchart's diamonds in evaluation order; the act is
its final box. `view.settings` is what this repository's block RESOLVED to against the capability's
own spec, defaults applied, every value already judged with the rest of the file (§2.2); a
capability with no settings reads an empty object. There is no loop: one record is one item
(`design/architecture.md` §2), so a guard returns rather than continues.

An early return NARROWS, so nothing below re-reads what a guard above settled. A condition worth a
name gets one (`const notConflicted = …`), and one that reads plainly stays a plain `if` (the
`clarity` skill).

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
- **`ask` ends the evaluation by throwing the platform's own sentinel**, which `decide()` catches.
  A capability that catches it and still returns intents has them refused as `intentsAfterSkip`.
- **`exempt` records which rule prevented an action.** It adds a `capabilityExempted` notice and
  lets the evaluation continue (D252).

### 3.4 What you return

- `platform.intent` restricts the operation to the declaration, binds repository, item, capability
  and observation time from the record, requires an explanation, and derives the idempotency key.
  An act with a clock of its own names that clock's start as `occasion` (D190).
- Claims are derived from the record unless the request narrows them: closure as observed, every
  mapped meaning observed as present, and a label's meaning as absent. A wider claim refuses on a
  moved world, and the next delivery re-evaluates.
- The cause defaults to the trigger (the event name, or `sweep`) and is part of the idempotency key
  (D65). A label's transition cause comes from the map when the request leaves it out.
- `touchedAt` dates the item, never the effect. A capability whose occasion is the check itself
  states when the item's author last touched it; the file's `since` judges that date, and it is no
  part of the idempotency key (D255).
- `postManagedComment` carries content and purpose, never a marker. `kind` is `summary`, `warning`
  or `notice`; the platform derives the marker, and one counts only under the App's own authorship
  (D125).
- `topic` is the one part of a comment's identity a capability chooses: `""` where one purpose
  stands once on an item, a short stable word where it may stand more than once, such as an
  assignee's login. Identity is per item and purpose, never per occasion, so a later delivery
  updates the standing comment in place (D145).
- `mention` names a principal by the name the repository's `principals:` block declares. The
  platform resolves the handle; the capability never learns who it pinged, and `mention` is no part
  of identity.
- Untrusted text a capability quotes back (a title, a commit subject, a display name) goes through
  `inert()` first (`packages/core/src/capability/facts.ts`).
- `assign` and `unassign` are the reversible pair a contributor asks for on their own behalf, and
  may carry the notice that announces them. `releaseAssignment` is the clock's, so it is
  destructive and carries `grace` (`design/architecture.md` §5; D63, D141).
- `applyMappedLabel` is the only operation that moves an item, so its cause comes from the closed
  list in `packages/core/src/workflow/causes.ts` and the screen checks the edge (D78). It SETS the
  position: the adapter removes the label the item held (D80).
- A resolver answers `{ ok: false, reason }` rather than throwing: `notConfigured` where the
  capability never declared it, `unavailable` where the read is unconfirmed, refused, rate-limited
  or failed. A resolver whose read the endpoint matrix has not confirmed is implemented and never
  sent.

## 4. The test

`capability.test.ts` drives `evaluate` through `handleFor`, the engine's own handle typed for your
declaration, over a record built the way the `pull_request` producer builds one. `factsFor` projects
the record to the declaration and refuses one whose declared group the producer left unread; a
capability that asks a resolver scripts the answer with `answering({ ok: true, value })`.

```ts
import { describe, expect, it } from "vitest";
import { handleFor, projectCapabilityView } from "@hiero-hackers/automation-core";
import { configEnabling, factsFor, webhookPullRequest } from "@hiero-hackers/automation-core/author/testing";
import { draftNotice, draftNoticeDeclaration } from "./capability.ts";

const config = projectCapabilityView(
    draftNoticeDeclaration,
    configEnabling(["draftNotice"], [draftNoticeDeclaration]),
);
const evaluate = (draft: boolean) => {
    const facts = factsFor(draftNoticeDeclaration, webhookPullRequest({ readiness: { draft } }));
    return draftNotice.evaluate(facts, config, handleFor(draftNoticeDeclaration, facts));
};

describe("draftNotice", () => {
    it("says nothing about a pull request that is ready", async () => {
        expect(await evaluate(false)).toEqual([]);
    });

    it("posts one notice to a draft's author", async () => {
        const [intent] = await evaluate(true);
        expect(intent?.operation).toBe("postManagedComment");
        expect(intent?.desired.body).toContain("@opener");
    });
});
```

```bash
pnpm format && pnpm --filter @hiero-hackers/automation-capabilities test
```

Run `pnpm format` first, every time: `format:check` runs with the suite.

## 5. Register it

Two edits in `packages/capabilities/src/index.ts`: import the capability and add it to
`CAPABILITIES`, in the position the shell should run it. Enable it in `docs/examples/full.yml`, which
the suite holds to "every shipped capability on", and add the one-line entry to
`packages/capabilities/README.md`. Then regenerate what the registry feeds:

```bash
pnpm contracts
```

That rewrites `docs/capabilities.md`, `design/reference.md`, the editor schema, and each example's
committed parsed value.

## 6. Everything, once

```bash
pnpm -r test
```

The matrix in `packages/capabilities/test/engine-matrix.test.ts` runs the capability alone and
beside every other, at its spec's fullest valid settings. One pin there is hand-written: the list
of managed comments the five fixture records earn, in record then registry order. A capability
that posts a comment adds its rows. Mutation testing is CI's; do not run it locally.

## 7. When the platform lacks a word

Build the smallest honest version and mark the rest not built with the reason, never a workaround
inside the capability. A GitHub read or write the endpoint matrix
(`packages/dev/lab/endpoint-permission-matrix.md`) has not confirmed is implemented and REFUSING
until a sandbox protocol cites it — never called.

| You need | Where it registers | What else it obliges |
|---|---|---|
| an operation | one module in each of `core/src/intents/operations/` and `runtime/src/shell/apply/operations/` + a key in `IntentCatalogue`; a verb on `WriteVerbs` with its row in `runtime/src/adapter/writes/requests.ts`; a shape in `adapter/client/endpoints.ts` | a payload pin in the shell's effects test; `pnpm contracts`; §7.1 |
| a resolver whose read the matrix HAS confirmed | `RESOLVER_NAMES` + `ResolverCatalogue` in `catalogue.ts`; the name in `CONFIRMED_RESOLVER_READS` and one arm in the dispatch of `runtime/src/adapter/reads/resolvers/index.ts`, with a reader of more than one call in a file beside it | a sentence in the generator's map; the two value pins below. An input the adapter cannot import arrives on `ResolverSourceOptions`, threaded from `packages/runtime/src/shell/compose/live.ts` |
| a resolver whose read it has NOT | the same, minus the adapter arm: the gate narrows `query` to `ConfirmedRead` BEFORE the switch, so an arm for an unconfirmed name does not compile. The adapter edit is a docstring saying which endpoint it would read and what the matrix lacks | the same two value pins; the capability shows the check undetermined until a sandbox protocol cites the row |
| a fact group | the field on its kind's interface and a name in `FACT_GROUPS` (`catalogue.ts`); one module in `core/src/capability/groups/` — the producers that read it per kind, its webhook read if a webhook reads it, its stored decoder if the sweep keeps it, its fixture — and a registry line; its sweep read, one module in `runtime/src/adapter/reads/groups/`, and a registry line | `design/reference.md` regenerates |
| a fact field (always read) | both fact interfaces; every producer; a `NORMALIZE_MALFORMED_CODES` entry if a payload may lack it | fixtures |
| a producer (a new event) | one module in `core/src/engine/normalize/`, a union member and registry line in `engine/events.ts`, its kinds in `PRODUCER_KINDS` and its name in the rows of the groups it reads | a captured payload in the testkit, or a test that says there is none |
| a mapping family | `config/schema.ts` + one `MeaningFamily` spec, whose `meanings` is the closed list or `null` for an open-keyed family, read by the one family reader | two error codes → `docs/configuration.md`, and a reachable document per code |
| a meaning | one row in `MEANING_FACTS` (`config/schema.ts`), which the union and the array derive from + its answer in the generator's `MEANING_WRITABLE` map (`packages/dev/checks/test/generated.ts`) | the meanings table in `docs/configuration.md` (locked by `docs.test.ts`), `docs/examples/full.yml`, and the workflow map (`packages/core/src/workflow/transitions.ts`, `causes.ts`) if the meaning is a position |
| a settings constructor | `capability/settings.ts`, with its rule stated | §2's rule list; `design/reference.md` §9 regenerates |
| a REQUIRED setting (`duration()` with no default, `text`/`principal` not optional, any `oneOf`) | your own `settings.ts`. The settings tree renders such a key as a placeholder (`packages/dev/checks/test/generated.ts` → `placeholder`), so there is no generator edit | every example that ENABLES you states the key; `docs/examples/full.yml` always does |
| a principal (`principal({ optional: false })`) | the same | a `principals:` section in every example that enables you, and the name your `notify:` points at |
| a second capability on one trigger | the registry line only | the examples whose PROSE claims to show that trigger — `docs/examples/inactivity.yml` is the schedule's |
| a field on a desired payload | `IntentCatalogue` + the generator's `DESIRED_FIELDS` map | the shell handler that renders it |
| a FIRST settings key on a capability that had none | your own `settings.ts` | your own `capability.test.ts` |
| a fact KIND, durable state, a cross-item read, a subject that is not an item | not coverable — the platform's unit of decision is one item | the smallest honest version, the rest marked not built, and a finding |

**Every closed vocabulary here is pinned BY VALUE in at least one test, and the new name goes
into the pin in the same commit as the vocabulary.** Adding a resolver reds
`packages/runtime/test/adapter/reads/item-resolvers.test.ts`, which pins
`CONFIRMED_RESOLVER_READS` by value. Answer a red pin rather than deriving it away.

### 7.1 A write operation

Adding a write operation touches exactly this (D133, D210):

| Layer | Adds | The compiler catches |
|---|---|---|
| core | `core/src/intents/operations/<op>` — the platform's facts and the change wording — plus one key in `IntentCatalogue` | a key with no module, at the core registry |
| shell | `runtime/src/shell/apply/operations/<op>` — traits · plan · send · confirm — plus its call type in the `Call` union | a key with no handler, at the shell registry; a call the union does not hold, at `plan` |
| adapter | one verb on `WriteVerbs` (`core/src/seams.ts`) and its row in `runtime/src/adapter/writes/requests.ts`; one shape in `runtime/src/adapter/client/endpoints.ts` | a verb with no row, at the request table; a shape whose grant or body disagrees with the row, at `permission.test.ts` |

Both registries are typed `{ readonly [K in IntentOperation]: <Contract><K> }` and are the only
places the operations are listed. A module never imports its same-named sibling in another package:
core decides, the shell orchestrates, the adapter talks to GitHub.

The FX-gate protocol (`packages/dev/lab/protocols/8.2-first-effects.md`) passes on the reviewed
build that ships a new verb, and no graced act ships against a repository until it has.

The proof each layer's registry owes: add a scratch key to `IntentCatalogue` and confirm that the
core registry fails to compile; add a scratch shell handler without a registry line and confirm the
shell registry fails; add a scratch verb to `WriteVerbs` and confirm the request table fails. Each
error must land on the registry object, not on a downstream use. Then delete the scratch.

`unassign` has no verb, row or shape of its own and sends through `releaseAssignment`'s, because a
second shape for the same method and path would make the admission walk ambiguous. The matcher and
the builder are two spellings in two files, because a gate must not trust the builder's string
(D129).

### 7.2 Declined

- **Per-group timestamps**: a producer reads the record at one instant, `observedAt`. Reopen if a
  producer ever mixes cached and fresh groups.
- **Storing the operation in the `sent` fact**: the operation follows from the fact's `verb`
  through the handler's `verbs`, and a stored copy could disagree with it.
- **Compatibility rules between capabilities**: deferred until they can be stated without sibling
  calls.
- **A generic conformance kit**: a capability's reversal is rehearsed in the rings
  `CONTRIBUTING.md` names, not proved by a declaration-derived suite.
