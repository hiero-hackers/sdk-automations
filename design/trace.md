# One label, start to finish

> The trace. A pull request is opened, `triageQueue` wants the `awaitingTriage` label on it, and this
> page follows that one label from GitHub's POST to GitHub's API call, naming each hop and the one
> thing that hop protects. Read this before anything else in `design/`; writing a
> capability is `design/guides/first-capability.md`.

## The route

| # | Hop | What it protects |
|---|---|---|
| 1 | GitHub starts a workflow run for the event; the Action reads the payload file and hands the delivery lane the run's one delivery | the run decides the bytes GitHub sent, under the run's own id |
| 2 | The delivery lane names the repository the payload is from, then loads the repository's `sdk-automations.yml` through the config source | a rejected config records why and acts on nothing |
| 3 | The delivery becomes facts: the normalizer reads the payload's labels and state, projects them through the repository's mappings into a `Projection`, and marks `unread` every fact group its row in `PRODUCERS` does not name | a capability never sees a label string, and never sees a group nobody read |
| 4 | `decide()` finds the enabled capabilities whose declaration reads this fact kind and whose needed groups were read, projects each a view of its own settings and the mapped names, and calls `evaluate` | isolation: a capability sees its block, the names of the mappings, and its declared resolvers — nothing else (P3, P4) |
| 5 | The capability returns intents: "set `awaitingTriage`, because `issueWithoutPosition`, claiming the item is open and the meaning absent" | an intent is a request, dated by its occasion, with a stable identity |
| 6 | The screen checks the intent names its own capability, a declared operation, its own item, and a legal transition on the workflow map | a capability cannot act as another, on another item, or off the map |
| 7 | The world is derived from the facts, not asserted: do the intent's claims hold against the projection the delivery carried? | a caller cannot assert a precondition its own delivery contradicts (D77) |
| 8 | The safety ladder judges the write request: kill switch, mode, capability enabled, grant present, item open and unpaused, precondition holding, no newer human change | every refusal is a code an operator reads; a destructive class is refused here and judged only at the grace gate |
| 9 | The approval: the intent becomes an `Effect` with its managed-comment identity minted (for comments) and its `WriteRequest` snapshot; a record-only mode records `wouldApply` instead | dry-run says exactly what active would do; identity is platform-owned (D125) |
| 10 | The applier plans the effect as calls — for a label move, add the new label then remove the displaced one — journals each call as a row BEFORE sending, re-derives the world against a live read of the item, sends, and confirms the postcondition by read-back | a crash between journal and send is resent from the row; a human change between deciding and applying refuses the write; "applied" means observed, not assumed |
| 11 | The adapter admits the request by shape (the endpoint matrix as code), checks the grant, takes the run's token, sends, classifies the answer, and stales its cache | only the endpoints the matrix confirmed can be reached; no credential leaves the adapter |
| 12 | Every finding and every effect's outcome is a decision row, written before the completion line, and the operator log names the kind it finished as | the run's summary is rendered from the rows (D173) |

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
