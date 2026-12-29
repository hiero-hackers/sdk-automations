# Your first capability

An afternoon, one folder, and a green test at the end of every step. The capability built here posts
one notice when a pull request opens as a draft. It reads one fact group, asks nothing, and writes one
managed comment, which is the smallest shape that touches every part of the door. Everything an
author imports comes through `@hiero-hackers/automation-core/author`
(`packages/core/src/author/index.ts`); the route behind each step is `design/trace.md`.

## 1. The design page

Write the page as a file named for the capability under `design/guides/capabilities/`, where a design
is a proposal until it is approved to be built (D189), and add its row to the index beside it. The first line is the capability's name,
a spaced em-dash, and its one-sentence job; the four section headings below it are checked, so keep
them exactly:

```markdown
# draftNotice — when a pull request opens as a draft, say what happens when it leaves draft

## What the output looks like
## What the config looks like
## How it works
## Verified by
```

Fill the four sections the way `packages/capabilities/src/prDashboard/design.md` does. Once the design
is approved, make `packages/capabilities/src/draftNotice/` and move the page in as `design.md`,
updating the index; from here on the page is the standard the code is held to.

```bash
pnpm --filter @hiero-hackers/automation-checks test
```

## 2. The settings

`settings.ts` is a spec: the keys a repository may write beside `enabled`, each with the sentence the
generated documentation prints. The vocabulary is `design/guides/capability-kits.md` §3.

```ts
import { flag, spec } from "@hiero-hackers/automation-core/author";

export const DRAFT_NOTICE_SETTINGS = spec({
    mentionAuthor: flag({ default: true, doc: "Address the notice to the pull request's author" }),
});
```

## 3. The capability

`capability.ts` holds the declaration and `evaluate`. The declaration names the trigger, the group it
reads, and what it may do; the platform fills the rest. Three guards are never written: a closed item
never arrives, an unanswered resolver ends the evaluation as skipped, and a label with no edge is
skipped. `readiness` is declared because the capability reads it, and boot refuses the declaration if
the `pull_request` producer did not read that group.

```ts
import { declareCapability, mentions, type Capability } from "@hiero-hackers/automation-core/author";
import { DRAFT_NOTICE_SETTINGS } from "./settings.js";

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

## 4. The test

`capability.test.ts` drives `evaluate` through `handleFor`, the engine's own handle typed for your
declaration, over a record built the way the `pull_request` producer builds one. `factsFor` projects
the record to the declaration and refuses one whose declared group the producer left unread; a
capability that asks a resolver scripts the answer with `answering({ ok: true, value })`.

```ts
import { describe, expect, it } from "vitest";
import { handleFor, projectCapabilityView } from "@hiero-hackers/automation-core";
import { configEnabling, factsFor, webhookPullRequest } from "@hiero-hackers/automation-core/author/testing";
import { draftNotice, draftNoticeDeclaration } from "./capability.js";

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

`pnpm format` first, every time: the formatter's line width is narrower than an editor's, and
`format:check` runs with the suite.

## 5. Register it

Two edits in `packages/capabilities/src/index.ts`: import the capability and add it to
`CAPABILITIES`, in the position the shell should run it. Enable it in `docs/examples/full.yml`, which
the suite holds to "every shipped capability on", and add the one-line entry to
`packages/capabilities/README.md`. Then regenerate what the registry feeds:

```bash
pnpm contracts
```

That rewrites `docs/capabilities.md`, the editor schema, and each example's committed parsed value.
`packages/dev/checks/test/examples.test.ts` names the command when a pin moves.

## 6. Everything, once

```bash
pnpm -r test
```

The matrix in `packages/capabilities/test/engine-matrix.test.ts` now runs the capability alone and
beside every other, at its spec's fullest valid settings, and the citation and design-page checks
read the folder. One pin there is hand-written on purpose: the list of managed comments the five
fixture records earn, in record then registry order. A capability that posts a comment adds its
rows, and the failure names the rule. Green here is the capability shipped. Mutation testing is
CI's; do not run it locally.

## When the platform lacks a word

Build the smallest honest version and mark the rest not built with the reason, never a workaround
inside the capability. This is what each word costs and where it lives. A GitHub read or write the
endpoint matrix (`design/findings/endpoint-permission-matrix.md`) has not confirmed is implemented
and REFUSING until a sandbox protocol cites it — never called.

| You need | Where it registers | What else it obliges |
|---|---|---|
| an operation | one module in each of `core/src/intents/operations/` and `runtime/src/shell/apply/operations/` + a key in `IntentCatalogue`; a verb on `WriteVerbs` with its row in `runtime/src/adapter/writes/requests.ts`; a shape in `adapter/client/endpoints.ts` | a payload pin in the shell's effects test; `pnpm contracts`; `design/guides/write-operations.md` |
| a resolver whose read the matrix HAS confirmed | `RESOLVER_NAMES` + `ResolverCatalogue` in `catalogue.ts`; the name in `CONFIRMED_RESOLVER_READS` and one arm in the dispatch of `runtime/src/adapter/reads/resolvers.ts` | a sentence in the generator's map; the two value pins below. An input the adapter cannot import arrives on `ResolverSourceOptions`, threaded from `packages/runtime/src/shell/compose/live.ts` |
| a resolver whose read it has NOT | the same, minus the adapter arm: the gate narrows `query` to `ConfirmedRead` BEFORE the switch, so an arm for an unconfirmed name does not compile. The adapter edit is a docstring saying which endpoint it would read and what the matrix lacks | the same two value pins; the capability shows the check undetermined until a sandbox protocol cites the row |
| a fact group | the field on its kind's interface and a name in `FACT_GROUPS` (`catalogue.ts`); one module in `core/src/capability/groups/` — the producers that read it per kind, its webhook read if a webhook reads it, its stored decoder if the sweep keeps it, its fixture — and a registry line; its sweep read, one module in `runtime/src/adapter/reads/groups/`, and a registry line | `facts.md` regenerates |
| a fact field (always read) | both fact interfaces; every producer; a `NORMALIZE_MALFORMED_CODES` entry if a payload may lack it | fixtures |
| a producer (a new event) | one module in `core/src/engine/normalize/`, a union member and registry line in `engine/events.ts`, its kinds in `PRODUCER_KINDS` and its name in the rows of the groups it reads | a captured payload in the testkit, or a test that says there is none |
| a mapping family | `config/schema.ts` + one `MeaningFamily` spec, whose `meanings` is the closed list or `null` for an open-keyed family, read by the one family reader | two error codes → `docs/configuration.md`, `config-schema.md` §6, and a reachable document per code |
| a meaning | one row in `MEANING_FACTS` (`config/schema.ts`), which the union and the array derive from + one row in `design/contracts/taxonomy.md` §2 | the meanings table in `docs/configuration.md` (locked by `docs.test.ts`), `docs/examples/full.yml`, and the workflow map (`packages/core/src/workflow/transitions.ts`, `causes.ts`) if the meaning is a position |
| a settings constructor | `capability/settings.ts`, with its rule stated | the kits guide's table |
| a REQUIRED setting (`duration()` with no default, `text`/`principal` not optional, any `oneOf`) | your own `settings.ts`. The settings tree renders such a key as a placeholder (`packages/dev/checks/test/generated.ts` → `placeholder`), so there is no generator edit | every example that ENABLES you states the key; `docs/examples/full.yml` always does |
| a principal (`principal({ optional: false })`) | the same | a `principals:` section in every example that enables you, and the name your `notify:` points at |
| a second capability on one trigger | the registry line only | the examples whose PROSE claims to show that trigger — `docs/examples/inactivity.yml` is the schedule's |
| a field on a desired payload | `IntentCatalogue` + the generator's `DESIRED_FIELDS` map | the shell handler that renders it |
| a FIRST settings key on a capability that had none | your own `settings.ts` | your own `capability.test.ts`, and `configReport`'s expected comment body — it renders every enabled capability's settings, so a key on one capability reds a test file with another capability's name on it |
| a fact KIND, durable state, a cross-item read, a subject that is not an item | not coverable — the platform's unit of decision is one item | the smallest honest version, the rest marked not built, and a finding |

**Every closed vocabulary here is pinned BY VALUE in at least one test, and the new name goes
into the pin in the same commit as the vocabulary.** Adding a resolver reds
`packages/runtime/test/adapter/reads/item-resolvers.test.ts`, which pins
`CONFIRMED_RESOLVER_READS` by value. Answer a red pin rather than deriving it away.
