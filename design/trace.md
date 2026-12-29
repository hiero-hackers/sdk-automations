# One label, start to finish

> The trace. A pull request is opened, `triageQueue` wants the `awaitingTriage` label on it, and this
> page follows that one label from GitHub's POST to GitHub's API call, naming each hop, its file,
> and the one thing that hop protects. Read this before anything else in `design/`; writing a
> capability is `design/guides/first-capability.md`.

## The route

| # | Hop | Where | What it protects |
|---|---|---|---|
| 1 | GitHub starts a workflow run for the event; the Action reads the payload file and hands the delivery lane the run's one delivery | `packages/runtime/src/shell/compose/action/inputs.ts`; `packages/runtime/src/shell/compose/action/run.ts` → `runAction` | the run decides the bytes GitHub sent, under the run's own id |
| 2 | The delivery lane names the repository the payload is from, then loads the repository's `sdk-automations.yml` through the config source | `packages/runtime/src/shell/inbound/deliveries.ts` → `createDeliveries`; `packages/core/src/config/parse.ts` | a rejected config records why and acts on nothing |
| 3 | The delivery becomes facts: the normalizer reads the payload's labels and state, projects them through the repository's mappings into a `Projection`, and marks `unread` every fact group its row in `PRODUCERS` does not name | `packages/core/src/engine/normalize/pull-request.ts`; `packages/core/src/workflow/project.ts` → `projectPullRequest`; `packages/core/src/capability/producers.ts` → `PRODUCERS`; `design/contracts/facts.md` | a capability never sees a label string, and never sees a group nobody read |
| 4 | `decide()` finds the enabled capabilities whose declaration reads this fact kind and whose needed groups were read, projects each a view of its own settings and the mapped names, and calls `evaluate` | `packages/core/src/engine/decide.ts` → `decide`, `intentsFrom`; `packages/core/src/capability/boundary.ts` | isolation: a capability sees its block, the names of the mappings, and its declared resolvers — nothing else (P3, P4) |
| 5 | The capability returns intents: "set `awaitingTriage`, because `issueWithoutPosition`, claiming the item is open and the meaning absent" | `packages/capabilities/src/triageQueue/capability.ts`; `packages/core/src/capability/factory.ts` → `buildIntent`, behind `platform.intent` | an intent is a request, dated by its occasion, with a stable identity |
| 6 | The screen checks the intent names its own capability, a declared operation, its own item, and a legal transition on the workflow map | `packages/core/src/engine/invoke.ts` → `screenIntent` | a capability cannot act as another, on another item, or off the map |
| 7 | The world is derived from the facts, not asserted: do the intent's claims hold against the projection the delivery carried? | `packages/core/src/safety/world.ts` → `deriveWorld` | a caller cannot assert a precondition its own delivery contradicts (D77) |
| 8 | The safety ladder judges the write request: kill switch, mode, capability enabled, grant present, item open and unpaused, precondition holding, no newer human change | `packages/core/src/safety/write.ts` → `evaluateWrite`; `packages/core/src/safety/rules.ts`; `packages/core/src/intents/operations/` for the operation's class and permission | every refusal is a code an operator reads; a destructive class is refused here and judged only at the grace gate |
| 9 | The approval: the intent becomes an `Effect` with its managed-comment identity minted (for comments) and its `WriteRequest` snapshot; a record-only mode records `wouldApply` instead | `packages/core/src/engine/decide.ts` → `gateIntent`; `packages/core/src/intents/managed.ts` | dry-run says exactly what active would do; identity is platform-owned (D125) |
| 10 | The applier plans the effect as calls — for a label move, add the new label then remove the displaced one — journals each call as a row BEFORE sending, re-derives the world against a live read of the item, sends, and confirms the postcondition by read-back | `packages/runtime/src/shell/apply/apply.ts` → `createApplier`; `packages/runtime/src/shell/apply/operations/index.ts` → `planFor`, `serializeCall`; `packages/runtime/src/shell/apply/operations/applyMappedLabel.ts` | a crash between journal and send is resent from the row; a human change between deciding and applying refuses the write; "applied" means observed, not assumed |
| 11 | The adapter admits the request by shape (the endpoint matrix as code), checks the grant, takes the run's token, sends, classifies the answer, and stales its cache | `packages/runtime/src/adapter/writes/requests.ts`; `packages/runtime/src/adapter/client/admission.ts` → `admit`; `packages/runtime/src/adapter/client/http.ts` → `createGitHubHttpClient`; `packages/runtime/src/adapter/writes/readback.ts` → `createReadBack` | only the endpoints the matrix confirmed can be reached; no credential leaves this directory |
| 12 | Every finding and every effect's outcome is a decision row, written before the completion line, and the operator log names the kind it finished as | `packages/runtime/src/shell/decide/decisions.ts` → `decisionsOf` | the run's summary is rendered from the rows (D173) |

A sweep enters at hop 3 with a different producer: the driver decides which records exist — one per open item, with the groups its row in `PRODUCERS` promises — so the producer, not the capability, chooses which item a decision is about
(`packages/runtime/src/shell/sweep/sweep.ts`, `design/guides/sweep.md`) and hands `decide()` one record
per item. It is the other producer in `PRODUCERS`, and a producer decides which records exist —
hence which items a capability may write to at all, and how much of each one it may read. A destructive act takes hop 8 through the grace gate instead (`design/guides/grace.md`):
the platform posts the warning, records it when it lands, and judges the act against the record.

## What each noun is, once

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
- **call** — one GitHub step of an effect; its `sent` fact's payload is the call as bytes.
- **verdict / outcome** — what a gate said (`apply`, `refuse` with a code, `recordOnly`), and what
  the applier made of an effect (`applied`, `already`, `refused`, `retryLater`, `unknown`).
- **finding** — one record in a report: severity, machine code, prose, subject. `problems()` is the
  operator surface.
