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
| shell | `observe/standing.ts` alone names the fold's five states, and `decide/item.ts` alone calls the applier | `packages/dev/checks/test/shell-layering.test.ts` |
| core | `intents/` never names `capability/`, so the check that an intent names the capability that returned it lives in `packages/core/src/engine/invoke.ts`, where intents are collected; nothing below the engine names `engine/` or `report/` | `packages/dev/checks/test/core-layering.test.ts` |
| adapter | the client names neither the reads nor the writes, which is why the admission gate reads the confirmed shapes from `packages/runtime/src/adapter/client/endpoints.ts` and never from the writes; nothing inside names the barrel | `packages/dev/checks/test/adapter-layering.test.ts` |

## 2. One item is the unit of decision

A producer builds one fact record about one item; `decide()` calls each enabled capability once per
record; a capability returns intents about that item and nothing else. No cross-item read, no
durable capability state, no subject that is not an item
([`guides/first-capability.md`](guides/first-capability.md)).

Three values cross into a capability: the facts (positions and meanings, never label strings), a
view of its own settings plus the mapped names, and a handle offering only the resolvers it
declared. A GitHub client, a raw payload, a sibling's settings and the repository mode have no type
to reach for.

*Sources: `packages/core/src/engine/decide.ts`, `packages/core/src/capability/boundary.ts` · leaks
refuted by `packages/capabilities/test/boundary.test.ts`, P3 by `engine-matrix.test.ts` beside it.*

## 3. Two producers, one shape of record

| Producer | Wakes on | Reads |
|---|---|---|
| webhook (`issues`, `issue_comment`, `pull_request`) | GitHub telling us something | the projection, `readiness`, `actor`, `author` |
| sweep | the workflow's schedule — nobody told us anything | every group the endpoint-permission matrix has confirmed, one record per open item |

A capability declaring a need no producer of its trigger reads does not boot
(`packages/core/src/capability/producers.ts`). A group that failed to read, or that the matrix has
not confirmed, arrives `"unread"`, and `decide()` skips the capability with `factsUnread`.

*Contract: [`contracts/facts.md`](contracts/facts.md), generated from the registry ·
the sweep's own reads and their confirmation status: [`guides/sweep.md`](guides/sweep.md).*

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

## 5. Safety, and the path a destructive act takes

An intent passes the screen (its own capability, a declared operation, its own item, a legal
transition), then the world is derived from the facts, then the ladder judges it: kill switch,
precondition, gate policy, then the general rules in a fixed order
([`contracts/safety.md`](contracts/safety.md)).

A `clockTriggeredDestructive` act is refused at the general gate and goes through grace. On first
sight the platform approves its own warning comment and the act waits; the applier records the
warning when it lands; a later occasion is judged against that record, and the notice follows the
act ([`guides/grace.md`](guides/grace.md)).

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
