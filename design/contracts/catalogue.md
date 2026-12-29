# The catalogue

## Facts — what a capability reads

<!-- generated: facts -->
| Kind | Groups |
|---|---|
| `issue` | `locked`, `skills`, `assignees`, `links`, `command` |
| `pullRequest` | `assignees`, `links`, `review`, `readiness` |
<!-- /generated -->

`assignees` is each assignee with the clock that assignment started. `links` is an issue's open
linked pull requests, and on a pull request each linked issue with its own assignees' clocks.
`review` is the changes-requested decision, `reapableSince` and the last commit. `readiness` is the
draft flag and the opening date, its own group because a webhook payload carries both. There is no
group for the App's own standing warning: the platform holds that record itself
(`design/guides/grace.md` §4).

The shapes, the fields every record carries, and which producer reads which group are in
[`facts.md`](facts.md).

## Resolvers — what a capability may ask

<!-- generated: resolvers -->
| Resolver | Input | Output |
|---|---|---|
| `linkedIssues` | `item` | `ItemRef[]` |
| `isAutomationActor` | `login` | `boolean` |
| `commitAttestations` | `item` | `CommitAttestation[]` |
| `mergeability` | `item` | `boolean` |
| `assigneesOf` | `item` | `string[]` |
| `openAssignments` | `login` | `{ item, meanings }[]` |
| `configAtHead` | `item` | `ConfigAtHead` |
<!-- /generated -->

A resolver answers `{ ok: false, reason }` rather than throwing. An undeclared resolver is
unreachable: the type rejects it, and `EngineHandle` records a violation and answers
`notConfigured`.

**Unknown is not an answer.** An empty answer and an undetermined one are different values. A
resolver that could not answer says which: `notConfigured` where the capability never declared it,
`unavailable` where the read is unconfirmed, refused, rate-limited or failed. An unanswered question
is a reason to do nothing, never a licence to act as though the answer were "no".

**A read the endpoint-permission matrix has not confirmed is implemented and never sent.** A
resolver outside the adapter's `CONFIRMED_RESOLVER_READS` is answered `unavailable` before the
dispatch. The list is pinned by value in
`packages/runtime/test/adapter/reads/item-resolvers.test.ts`.

`openAssignments` is why the resolver source takes the repository's configuration: it projects each
assignment's labels through `mappings.labels`, so a capability receives meanings and never a label
string (contract.md §2).

## Intents — what a capability may request

<!-- generated: intents -->
| Operation | Desired | Idempotency | Action class | Permission |
|---|---|---|---|---|
| `postManagedComment` | `kind`, `topic`, `body`, `mention` | `nonIdempotent` | `humanFacingOutput` | `issues:write` |
| `applyMappedLabel` | `meaning`, `cause` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `assign` | `login` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `unassign` | `login` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `releaseAssignment` | `login` | `idempotent` | `clockTriggeredDestructive` | `issues:write` |
| `closePullRequest` | `reason` | `idempotent` | `clockTriggeredDestructive` | `pull_requests:write` |
| `lockIssue` | `reason` | `idempotent` | `reversibleStateChange` | `issues:write` |
| `unlockIssue` | `reason` | `idempotent` | `reversibleStateChange` | `issues:write` |
<!-- /generated -->

The platform owns these facts; a declaration must match them, never supply them (D62).

`postManagedComment` carries content and purpose, never a marker. `kind` is `summary`, `warning` or
`notice`. The platform derives the marker from the schema version, the capability, the kind and a
digest of the whole subject. A marker counts only under App authorship, so one copied into a
repository user's comment triggers nothing (D125).

The marker's rules live in `packages/core/src/intents/managed.ts`:

- One short marker per purpose per item.
- The schema version, capability and kind are in the clear; the subject is a digest, because a
  topic is a capability's free text.
- A body offered for recognition is refused when it carries no marker, is oversized, is malformed,
  or names a prior or future schema (D145).
- Authorship travels with the body, so a marker is never evidence on its own.
- The platform renders no label spellings, and the only mention that notifies anybody is the
  resolved `mention`. Untrusted text a capability quotes back (a title, a commit subject, a display
  name) is rendered inert first (`packages/core/src/capability/facts.ts`): one line, every active
  markdown character escaped, every `@` broken, capped. That escaping neutralises a `<!--` smuggled
  through a title.

`topic` is optional and the one part of identity a capability chooses: `""` where one purpose
stands once on an item, a short stable word where it may stand more than once, such as an
assignee's login on a per-person warning or an alert's name on a subscription ping. Identity is per
item and purpose, never per occasion, so a later delivery updates the standing comment in place
(D145). A graced act names its topic on `grace` instead, and its warning and notice both stand
under it.

`mention` is optional and not part of identity. It names a principal by the name the repository's
`principals:` block declares, and the platform resolves it to the handle where identity is minted
(`addressManagedComment`, run before the effect so the verdict, the dry-run rehearsal and the
recorded call read the same bytes). A capability never learns who it pinged. The same purpose
addressed to two principals is still one standing comment on the item.

`assign`, `unassign` and `releaseAssignment` are three operations on purpose (D63, D141). `assign`
and `unassign` are the reversible pair a contributor asks for on their own behalf.
`releaseAssignment` is the clock's, so it is destructive and reaches GitHub only through the
warning-and-grace gates. `lockIssue` and `unlockIssue` are kept apart so a recorded call names its
direction. `closePullRequest`'s `reason` is the sentence its close notice states, carried on the
desired outcome so the recorded call names it, as `lockIssue`'s and `unlockIssue`'s are.

Every operation here reaches a confirmed write endpoint, cited in
`design/findings/endpoint-permission-matrix.md`. `unassign` sends through the endpoint
`releaseAssignment` confirmed, one named login. An operation without a citation lands registered in
all three layers and refuses at the send: an implemented handler that answers `unsupported`.

`assign` and `unassign` may carry the notice that announces them (`ActNotice`). The platform posts
it after the act and only once the read-back shows the act landed (6.16).

Every body the platform posts may name a command with `commandWord()`. The platform spells it from
`mappings.commands` in `spellCommands`, and names a command with no typeable mapping in words
(D254).

`postManagedComment` is non-idempotent: a blind retry duplicated a created comment (experiment
6.5), so its recovery goes through the marker read-back path. `applyMappedLabel` is the only
operation that moves an item, so its cause comes from the closed entity-scoped list in
`workflow/causes.ts` and `screenIntent` checks the edge (D78).

## Meanings — the positions a capability may read or write

<!-- generated: meanings -->
| Meaning | Flow | Capability-writable |
|---|---|---|
| `awaitingTriage` | issue | yes |
| `ready` | issue | yes |
| `inProgress` | issue | yes |
| `needsReview` | pull request | yes |
| `needsRevision` | pull request | yes |
| `readyToMerge` | pull request | yes |
| `blocked` | both | **no — human authority only (D79)** |
<!-- /generated -->

`blocked` is an orthogonal pause flag, never a position, and the screen refuses a capability's
write of it (D80).
