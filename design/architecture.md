# Architecture

## 1. Three packages, and the rules between them

```mermaid
flowchart TD
    subgraph runtime ["runtime — the runnable path"]
        shell["shell — transport, applier, sweep"]
        adapter["adapter — GitHub reads and writes"]
        store["store — the run's ledger, in memory"]
    end
    capabilities["capabilities — the capability folders"]
    core["core — pure logic, no I/O"]
    shell --> adapter
    shell --> store
    shell --> capabilities
    adapter --> core
    store --> core
    capabilities --> core
```

Three more sit under `packages/dev/` and never ship: `checks`, `lab` and `testkit`. The rules, as
`.dependency-cruiser.cjs` states them:

| Rule | What it forbids |
|---|---|
| `no-circular` | any cycle |
| `core-imports-no-internal-package` | core reaching any workspace neighbour; its TESTS may reach the testkit |
| `core-and-capabilities-stay-pure` | sockets, files and timers in core and capabilities; `node:crypto` is the one argued exception |
| `store-imports-core-only`, `adapter-imports-core-only` | either one reaching the other, the shell, or a capability |
| `shell-imports-core-store-capabilities-adapter` | the shell reaching a development package (D93) |
| `adapter-imported-at-shell-main-only` | credentials entering anywhere but the composition root |
| `testkit-is-test-only`, `testkit-imports-no-internal-package`, `production-imports-no-checks-or-lab` | shipping code importing the testkit, the checks or the lab; the testkit importing anything |
| `no-import-past-the-barrel`, `not-to-unresolvable` | reaching past a barrel, and the named subpath that would resolve to nothing at all |

*Enforced by `packages/dev/checks/test/architecture.test.ts`.*

The shell's directories (D172):

| Directory | What it owns |
|---|---|
| `compose/` | one run's inputs, the live seams, and the start |
| `inbound/` | the delivery lane: the run's one event, prepared and decided |
| `sweep/` | the sweep lane: one firing's budgets and the driver |
| `decide/` | the one box both lanes call — whether to sweep, decide one item, apply, write the rows |
| `apply/` | the applier: one gate, then the plan's calls in order (D265), one module per operation below it |
| `observe/` | the run's summary, and the explanation it prints |
| `log.ts`, `effects.ts` | the vocabulary every directory above may name |

Core's, by audience (D175):

| Directory | Who arrives there |
|---|---|
| `catalogue.ts` | both audiences: the closed vocabulary — refs, facts, resolvers, operations, comment kinds |
| `capability/` | an author: declaration, settings, facts, producers, boundary, factory, guards |
| `author/` | an author, at the door: `index.ts` is the named surface a capability folder imports (`@hiero-hackers/automation-core/author`), `testing.ts` the fixture harness its tests import, and nothing that ships may name the second |
| `intents/` | an effect once decided: the intent, the platform's managed comment, one module per operation |
| `config/`, `workflow/`, `safety/`, `github/` | what the repository asked for and the spec it is read against, the states, the write rules, what we measured of GitHub |
| `engine/` | the composition — normalize, call, screen, gate |
| `report/` | what happened, and who must act |

The adapter's, by job (D176):

| Directory | What it does |
|---|---|
| `client/` | talks to GitHub: the contract, the credential chain, the admission gate, the confirmed endpoint shapes, the send |
| `reads/` | reads it: the configuration, the sweep's facts, the resolvers, the live externals |
| `writes/` | changes it: the send-and-classify, the read-back, the request table — one row per verb |

Each keeps the rules its shape carries, read off the imports (D212):

| Lock | The rule it states | Enforced by |
|---|---|---|
| core | `intents/` never names `capability/`, so the check that an intent names the capability that returned it lives in `packages/core/src/engine/invoke.ts`, where intents are collected; nothing below the engine names `engine/` or `report/` | `core-intents-name-no-capability`, `core-engine-named-by-engine-only` and `core-report-named-by-engine-only` in `.dependency-cruiser.cjs`, run by `packages/dev/checks/test/architecture.test.ts` |
| adapter | the client names neither the reads nor the writes, which is why the admission gate reads the confirmed shapes from `packages/runtime/src/adapter/client/endpoints.ts` and never from the writes; nothing inside names the barrel | `adapter-client-names-no-reads-or-writes` and `adapter-names-no-own-barrel` in `.dependency-cruiser.cjs`, run by `packages/dev/checks/test/architecture.test.ts` |

## 2. One item is the unit of decision

A producer builds one fact record about one item; `decide()` calls each enabled capability once per
record; a capability returns intents about that item and nothing else. No cross-item read, no
durable capability state, no subject that is not an item
([`authoring.md`](../packages/capabilities/authoring.md)).

Three values cross into a capability: the facts (positions and meanings, never label strings), a
view of its own settings plus the mapped names, and a handle offering only the resolvers it
declared. A GitHub client, a raw payload, a sibling's settings and the repository mode have no type
to reach for.

- A disabled capability is not invoked and leaves no finding. One whose declaration does not
  include the record's kind is not invoked, and one needing a group the producer left unread is
  skipped with a `factsUnread` finding.
- A closed issue or merged pull request reaches a capability only when it declares `closed: true`
  (D59).
- An intent requests an outcome; it is never proof that the outcome happened.
- The platform owns each operation's permission, action class and idempotency class. A declaration
  never supplies them (D62).
- An intent's idempotency key has one derivation: capability, repository, item, operation and the
  dated cause, never the desired payload (D65).
- Unknown is not an answer. A resolver that could not answer says so, and an unanswered question is
  a reason to do nothing (D51).

*Sources: `packages/core/src/engine/decide.ts`, `packages/core/src/capability/boundary.ts` · leaks
refuted by `packages/capabilities/test/boundary.test.ts`, P3 by `engine-matrix.test.ts` beside it.*

## 3. Two producers, one shape of record

| Producer | Wakes on | Reads |
|---|---|---|
| webhook (`issues`, `issue_comment`, `pull_request`) | GitHub telling us something | the projection, `readiness`, `actor`, `author` |
| sweep | the workflow's schedule — nobody told us anything | every group the endpoint-permission matrix has confirmed, one record per open item |

A capability declaring a need no producer of its trigger reads does not boot
(`packages/core/src/capability/producers.ts`). A group that failed to read, or that the matrix has
not confirmed, arrives `"unread"`, and `decide()` skips the capability with `factsUnread`. The
producer's row is the promise; the record is the day's fact
([`reference.md`](reference.md) §2).

**The sweep.** The workflow's `schedule` starts a run, and the sweep fires only if the repository
enables a capability that declares `trigger: schedule`. A firing is a value: its instant, and the
cursor the last run carried (D261).

1. It lists open items once, with conditional reads.
2. It reads the links of every listed pull request before the item walk, one aliased query per
   hundred (D194). An issue's open linked pull requests are the inverse of that one read. Where an
   enabled capability asks `mergeability`, the same query asks each merge's verdict, and the sweep
   waits five seconds once if any was unjudged: GitHub judges a merge when first asked (D286), and
   the walk leaves it no time.
3. It walks the items in number order. For each it reads the groups an enabled capability needs
   (D195). A read that failed, is unconfirmed, or that nothing enabled needs is marked `unread`,
   never guessed.
4. It hands `decide()` that item's record, with `sweep:{owner}/{repo}` as the cause (D173), before
   it reads the next.
5. It says what it read in `sweepFinished`. A firing that did not finish its list hands its cursor
   to the next run (D248), which starts at the first item the allowance or the time budget cut.
   The budget is the workflow's `sweep-minutes`, fifteen by default and under the job's timeout: a
   run the timeout stops keeps no cursor. The example workflow fires hourly, because
   `MIN_REAP_HOURS` is two hours.

An item unchanged since a stored read is decided from that read (D193). The Action hands the sweep
no stored reads, so every firing pays the cold price (D263): an assigned issue costs its timeline
and, where the repository maps a `working` spelling, its comments, and an unassigned one costs
nothing; a pull request costs its timeline, reviews, the pull request and its commits, and its
comments only where it has an assignee. `packages/runtime/test/shell/compose/cost.test.ts` pins the
scripted count for each capability.

*Sources: `packages/runtime/src/shell/sweep/sweep.ts`, `packages/runtime/src/adapter/reads/facts.ts`,
`packages/runtime/src/adapter/reads/items.ts`.*

## 4. One delivery, in time

```mermaid
sequenceDiagram
    participant GH as GitHub
    participant R as the run
    participant P as processor
    participant E as core decide()
    note over GH,R: one workflow run per event
    GH->>R: the event's name, its payload file and the run's id
    R->>P: decide — the run's one delivery, exact bytes
    P->>P: loadConfig, then parseConfigDocument (text + sha256 revision)
    alt rejected config, or active mode with no write path composed
        P->>P: record 'configRejected' or 'modeUnsupported' — before decide()
    else disabled, observe, dry-run, or active with an applier
        P->>E: decide(facts, config, capabilities, externals)
        E-->>P: report → record 'decision', and the approved effects go to the applier
    end
    P->>R: 'deliveryCompleted', naming the record's kind
    note over R,P: any failure leaves 'deliveryAttemptFailed', and the run exits 1
```

Every rejection fails closed and still completes. `disabled` is not intercepted: it runs through
`decide()`, and the `modeDisabled` gate refuses each intent. The sweep reaches `decide()` through
this same path.

*Sources: `packages/runtime/src/shell/compose/action/run.ts`, `inbound/deliveries.ts`,
`decide/item.ts`, `sweep/sweep.ts` — pinned end to end by
`packages/runtime/test/shell/compose/action.test.ts`. Rejection codes:
[`../docs/configuration.md`](../docs/configuration.md).*

The route one label takes:

| # | Hop | What it protects |
|---|---|---|
| 1 | GitHub starts a workflow run for the event; the Action reads the payload file and hands the delivery lane the run's one delivery | the run decides the bytes GitHub sent, under the run's own id |
| 2 | The delivery lane names the repository the payload is from, then loads the repository's `hammock.yml` through the config source | a rejected config records why and acts on nothing |
| 3 | The delivery becomes facts: the normalizer reads the payload's labels and state, projects them through the repository's mappings into a `Projection`, and marks `unread` every fact group its row in `PRODUCERS` does not name | a capability never sees a label string, and never sees a group nobody read |
| 4 | `decide()` finds the enabled capabilities whose declaration reads this fact kind and whose needed groups were read, projects each a view of its own settings and the mapped names, and calls `evaluate` | isolation: a capability sees its block, the names of the mappings, and its declared resolvers — nothing else (P3, P4) |
| 5 | The capability returns intents: "set `awaitingTriage`, because `issueWithoutPosition`, claiming the item is open and the meaning absent" | an intent is a request, dated by its occasion, with a stable identity |
| 6 | The screen checks the intent names its own capability, a declared operation, its own item, and a legal transition on the workflow map | a capability cannot act as another, on another item, or off the map |
| 7 | The world is derived from the facts, not asserted: do the intent's claims hold against the projection the delivery carried? | a caller cannot assert a precondition its own delivery contradicts (D77) |
| 8 | The safety ladder judges the write request: kill switch, mode, capability enabled, grant present, item open and unpaused, precondition holding, no newer human change | every refusal is a code an operator reads; a destructive class is refused here and judged only at the grace gate |
| 9 | The approval: the intent becomes an `Effect` with its managed-comment identity minted (for comments) and its `WriteRequest` snapshot; a record-only mode records `wouldApply` instead | dry-run says exactly what active would do; identity is platform-owned (D125) |
| 10 | The applier plans the effect as calls — for a label move, add the new label then remove the displaced one — re-derives the world against a live read of the item, records each call as a fact BEFORE sending it, sends, and confirms the postcondition by read-back | a plan runs whole inside the run that decided it or is held back whole, and one cut after a call landed says so as `partlyApplied` (D265); a human change between deciding and applying refuses the write; "applied" means observed, not assumed |
| 11 | The adapter admits the request by shape (the endpoint matrix as code), checks the grant, takes the run's token, sends, classifies the answer, and stales its cache | only the endpoints the matrix confirmed can be reached; no credential leaves the adapter |
| 12 | Every finding and every effect's outcome is a decision row, written before the completion line, and the operator log names the kind it finished as | the run's summary is rendered from the rows (D173) |

A sweep enters at hop 3 with a different producer (§3). A destructive act takes hop 8 through the
grace gate (§5).

## 5. Safety, and the path a destructive act takes

An intent passes the screen (its own capability, a declared operation, its own item, a legal
transition), then the world is derived from the facts, then the ladder judges it. Every code:
[`reference.md`](reference.md) §7–§8.

| Class | Gate | Treatment |
|---|---|---|
| `observation` | `evaluateWrite` | Recorded, never applied. Needs no permission and no consent. |
| `humanFacingOutput` | `evaluateWrite` | The general rules decide. |
| `reversibleStateChange` | `evaluateWrite` | The general rules decide. |
| `clockTriggeredDestructive` | `evaluateDestructive` | Refused at the general gate; the warning and grace gates cannot be decided from one request (D52). |
| `immediatePreventive` | none | Refused everywhere until a request proves an immediate explanation and a simple maintainer reversal (D54). |

The engine derives a request's class from `INTENT_OPERATIONS`; a capability cannot declare or
elevate it.

**Order is contract** (D39, D52). Only the kill switch changes an outcome; the rest decide which
code is reported.

1. **Preflight**, before either gate: kill switch, then the authoritative precondition.
2. **Gate policy**: `evaluateWrite` refuses the two classes it does not own; `evaluateDestructive`
   refuses anything that is not clock-triggered destructive, then runs its own gates in order —
   recorded warning, warning-to-request match, plan validity, grace floor, grace elapsed, cancelling
   activity.
3. **General rules**, shared by both gates, in the order `GENERAL_RULES` lists them. Both mode
   rules judge the requesting capability's effective mode, never the file's alone
   (`docs/configuration.md`).
4. Nothing objected — `apply`.

**The write rules.** A refusal's reason names its rule by number.

| Rule | Code when it objects |
|---|---|
| 1 — the repository enabled the capability, and the capability's effective mode is active: its block's own `mode`, or the file's where the block states none | `capabilityDisabled`, `modeDisabled`, `modeRecordsOnly` |
| 2 — the installation has the required permission | `permissionMissing` |
| 3 — the capability supplied a dated cause and claimed state | `invalidTimestamp` |
| 4 — mutable preconditions rechecked before the write | `preconditionStale` |
| 5 — a newer human change is a conflict, and so is unknown ordering | `newerHumanChange`, `humanOrderingUnknown` |
| closure, pause and kill switches | `itemClosed`, `itemBlocked`, `killSwitch` |
| class routing | `wrongEntryPoint`, `preventiveGateUnavailable`, `wrongActionClass` |

Rules 6–10 cannot be decided from a single request, so they bind the applier and the adapter:

| Rule | Requirement | Enforced in |
|---|---|---|
| Name the change | The exact item and value the write changes | each operation's `describeChange` |
| Verify | Read the state back and confirm the postcondition | each operation's `confirm` and the read-back |
| Reconcile | Record an unclear outcome and never retry blind | the `unknown` outcome; the client's bounded retry in `packages/runtime/src/adapter/client/http.ts`, which stops on a permanent failure |
| Tested reversal | A tested disablement, repair and rollback path before an operation runs against a repository | the sandbox and pilot rings in `CONTRIBUTING.md` |
| Dry-run first | An operation appears in a new environment's dry-run before any active run performs it | the mode ladder in `docs/configuration.md` |

**A person with repository permission may put an item wherever they like, and automation yields to
them.** A human change at or after the intent's cause wins, and a tie goes to the human, judged in
whole seconds (D221). Unavailable ordering is a conflict and never an absence (D51). The App owns
only the exact values its mappings name, never every value under a prefix such as `status:` (D4): an
unrelated label is left alone, and a position no capability can prove is safe to change is a
conflict that changes nothing. The platform recognises its own assignment writes by its ledger,
never by an event's actor (D159).

**Grace.** An intent whose operation is `clockTriggeredDestructive` must carry `grace`, and no
other class may: the screen refuses both mistakes. The capability decides WHETHER an item is stale
and supplies the words; the platform keeps the clock for the act.

1. No recorded warning: the platform approves its own `warning` comment and does not approve the
   act. A record-only mode reports what would be warned.
2. When that comment lands, the applier records the warning under the ACT's effect id: `warnedAt`,
   the grace hours, `earliestActionAt`, `cancelledBy`, `reversesWith` and the request snapshot. A
   warning that never posted authorizes nothing, and the first one binds (D162).
3. A recorded warning: `evaluateDestructive` judges the deadline. `graceRunning` is an `info`
   finding, not a problem. Activity in the warning's own second counts (D223).
4. The act is two calls, the act and then a `notice` comment, so a notice never claims an act that
   did not land.

The intent is dated at the clock's start, so its identity is stable across sweeps while the clock
runs and a reset mints a new one (D190). One act is one grace is one warning: two stale assignees
earn two warnings, told apart by `topic` (D145). The warning's record rides in the comment's
marker, so a later run reads it back from GitHub; inside a run it is a `warned` fact on the act's
own effect.

*Sources: `packages/core/src/safety/`, `packages/core/src/intents/intent.ts`,
`packages/core/src/engine/decide.ts`, `packages/runtime/src/shell/apply/gates.ts`.*

## 6. Store — two lists, two questions

`ledger.ts` appends to two lists in memory and folds one of them (D263). It never reads the clock:
every timestamp is the caller's, and one that is not exactly `Date.toISOString()` throws
(`packages/runtime/src/store/guards.ts`). Nothing in it outlives the run (D257).

| List | The question it answers |
|---|---|
| facts | what has been sent, landed, refused or promised for this effect? |
| decisions | what did each pass decide about this item, and why? |

The sweep's stored reads sit beside it, behind `StoredReads` in
`packages/runtime/src/store/snapshots.ts`. The Action hands the sweep an empty one (D193, D263).

*Source: `packages/runtime/src/store/ledger.ts`.*

The run is the record: its job summary says what was decided and why, and its log carries every
event. Both are kept for as long as the repository keeps workflow runs. Only the sweep's cursor is
carried to the next run, as an artifact the workflow uploads (D248). Repository comments are
user-facing output, never the operational audit record.

## 7. Pacing

- The adapter is the only component handling rate limits and retries. A capability never
  implements a retry loop of its own.
- A run spends one allowance: each pool's own reported limit, in GitHub's units and over GitHub's
  window (D192). A 304 costs nothing, a GraphQL query its reported points (D197), a write one
  request.
- `SWEEP_WRITE_CALLS` caps one sweep's writes at 20 (D167), and the sweep holds back whole an
  effect longer than the writes left (D265). `CONTENT_CREATION_HOURLY` caps one run's new comments
  at 400.
- A read the allowance refuses fails the run: the delivery is not completed and the run exits 1
  (D192, D262).
- After a secondary limit the client sends nothing, on either pool, until GitHub's `retry-after` or
  its minute has passed (D224).

Measured budgets: [`endpoint-permission-matrix.md`](../packages/dev/lab/endpoint-permission-matrix.md).

## 8. The workflow map

One profile, not a universal state model: a repository may use it whole, or enable individual
capabilities with a smaller set of meanings (P7). The meanings, each position's writers and the two
flows are generated in [`reference.md`](reference.md) §5–§6.

- A meaning is an internal identifier, never a required label string.
- An item occupies one position. More than one mapped position is a conflict no capability repairs.
- One automatic edge has one owner: a capability sets only the meanings its declaration's `labels`
  names, and no meaning is declared by two (D220). Moving an item OUT of a position needs no
  ownership. Capabilities hand off through positions already in the facts, never by calling one
  another.
- `blocked` is a human-set pause on either entity, never a position and never capability-writable
  (D28, D79).
- Closing is not a position and reopening is not a transition. Closure is a reason read from
  GitHub's own fields (`merged`, `closedByHuman`, `completedByLinkedMerge`) and never a label; it
  leaves every position label untouched, and a reopened item comes back where it was (D47).
- A merged pull request never reopens. A pull request the App closed reads back as `closedByHuman`.
  No operation closes an issue.
- The App writes no issue label merely because a linked pull request changed state. A cross-entity
  write is a declared operation of its own.
- The App copies no issue labels onto pull requests, and creates no shared namespace unless an
  enabled profile requires and validates it.

*Source: `packages/core/src/workflow/`.*

## 9. What each noun is, once

- **facts** — one item as the platform read it, with a `position` (the projection) and groups that
  are read or `unread`.
- **meaning** — a platform position word (`awaitingTriage`, `ready`, …), never a label string.
- **mapping** — the reviewed label ↔ meaning table: the one bridge between a repository's words and
  the platform's.
- **projection** — the observed label set read as a position, or as a conflict.
- **position** — the single meaning an item occupies in its flow — or `null`, or a conflict.
- **blocked** — an orthogonal human-set pause flag: never a position, never capability-writable.
- **capability** — a unit of automation: a declaration plus a pure `evaluate` returning intents.
- **declaration** — a capability's self-description: what it watches, asks, does, and needs.
- **view** — the slice of the config a capability may see: its settings and the mapped names.
- **intent** — what a capability asks for: an operation, its desired value, its claims, its cause.
- **occasion** — where and when an intent arose (repository, item, observed time), bound once by the
  factory.
- **claims** — the facts a capability believes hold; checked by derivation, or again at act time.
- **screen** — a runtime check on a returned intent (attribution, floors, the map): enforcement, not
  ergonomics.
- **world** — the derived, unforgeable safety facts: what was observed, and whether a claim holds.
- **effect** — an approved intent on its way to GitHub, with identity. A managed comment's identity
  is per item and purpose; the effect id is per occasion.
- **call** — one GitHub step of an effect, recorded as a `sent` fact and the fact that closes it.
- **verdict / outcome** — what a gate said (`apply`, `refuse` with a code, `recordOnly`), and what
  the applier made of an effect (`applied`, `already`, `refused`, `retryLater`, `unknown`).
- **finding** — one record in a report: severity, machine code, prose, subject. `problems()` is the
  operator surface.
