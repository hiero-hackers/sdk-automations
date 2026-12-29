# Facts — what a capability reads, whatever woke the platform

## 1. The two shapes

`IssueFacts`, `PullRequestFacts`, `Trigger`, `Unread`, `FACT_KINDS` and `FACT_GROUPS` are declared in
`packages/core/src/catalogue.ts`. `LinkedIssue` is an item with its assignees' clocks.

**Readable and visible are two questions.** Whether a producer can read a field is the producer's
row; whether a capability sees it is its declaration (D211). `locked` and `skills` are read by every
issue producer and are still groups: `FactsFor` types them `Unread` for a capability that did not
declare them. Every record carries `position`, `author` and `actor`, which is `null` on a sweep and
never `Unread`. An issue record also carries `arrival`, `null` when the observation carries no
transition. None of the four is a group.

**A pull-request record carries no head sha.** A capability that needs the commit a pull request
points at asks a resolver, which reads it at the moment of asking.

**`command` is read by `issue_comment` alone, and is never `null`.** "This comment issued nothing"
is `issued: null`, with `by` and `at` still the comment's. Only a `created` comment issues a
command; an edited or deleted one reads `issued: null`. A command is the first word of a line,
outside a code block (fenced, or indented four spaces or a tab), so a quoted, fenced, indented or
mid-sentence `/assign` issues nothing. The sweep reads no comment and leaves the group unread.

## 2. What a producer reads

<!-- generated: producers -->
| Producer | Kind | position | locked | skills | assignees | links | review | readiness | command |
|---|---|---|---|---|---|---|---|---|---|
| `issues` | `issue` | read | read | read | unread | unread | — | — | unread |
| `issue_comment` | `issue` | read | read | read | unread | unread | — | — | read |
| `pull_request` | `pullRequest` | read | — | — | unread | unread | unread | read | — |
| `sweep` | `issue` | read | read | read | read | read | — | — | unread |
| `sweep` | `pullRequest` | read | — | — | read | read | read | read | — |
<!-- /generated -->

*Source: `PRODUCERS` in `packages/core/src/capability/producers.ts`, read off each group module's
row in `packages/core/src/capability/groups/` (D215).*

A producer marks a group unread rather than inventing a value. A declaration is judged against the
row, so a producer that reads more than the projection adds its row first.

**The row is the promise; the record is the day's fact.** A failed read, or one the
endpoint-permission matrix has not confirmed, leaves its group unread on a record whose row says
`read`. The boot check refuses a capability that could never run; the `factsUnread` skip covers the
record that falls short of its row.

## 3. What a capability declares

```ts
declareCapability({
    name: "inactivity",
    facts: ["issue", "pullRequest"],                              // the kinds it reads
    needs: {                                                      // the groups it reads, per kind
        issue: ["assignees", "links"],
        pullRequest: ["assignees", "review", "readiness"],
    },
    // triggers, settings, requiredMappings, resolvers, intents as before
});
```

- `needs` is per kind (D214). One list is the shorter form: each group reaches every declared kind
  that carries it. A need on a kind the capability does not declare, or a group that kind does not
  carry (`review` on an issue), is a declaration error at boot; written per kind it does not
  compile.
- A need must also be read by the producer each declared trigger names: an event names the webhook
  producer of that event, a schedule names the sweep. `needs: ["review"]` on a `pull_request`
  trigger is refused at boot, and the refusal names the trigger, the group and the producers that
  do read it.
- The view a capability receives is `FactsFor<D>`: the declared kinds, each with its own needed
  groups' `| Unread` removed. `"unread"` cannot reach a capability that declared the group, and a
  group it did not declare is typed `Unread` for it.

## 4. What the engine does

- `decide()` takes one fact record, or a delivery that `normalize/` turns into one. A sweep hands
  the engine one record per item; it does not batch, so a decision is about one item and the
  projection for every intent is the record's own.
- For each enabled capability: skip unless `declaration.facts` includes the record's kind; then,
  for each group in the record's kind's `needs`, if the record holds `"unread"`, record
  `factsUnread` (an `info` finding naming the capability and the group) and skip. Otherwise invoke.
- The engine's own world derivation reads `position` only. Nothing else in core reads a group.

## 5. Declined

- **Per-group timestamps** (when each group was read): declined. A producer reads the record at one
  instant, `observedAt`. Reopen if a producer ever mixes cached and fresh groups.
- **A `Trigger` a capability may branch on**: declined by type. It is there for reports and for the
  idempotency occasion; a capability may log it and never branch on it.
