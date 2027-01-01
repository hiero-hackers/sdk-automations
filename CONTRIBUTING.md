# Contributing

## Setup

```bash
pnpm install
pnpm -r test
```

Node 24 or newer. No tokens or credentials are needed: every test runs offline.

| Command | What it does |
|---|---|
| `pnpm --filter @hiero-hackers/automation-core test` | one package's tests |
| `pnpm lint` | oxlint |
| `pnpm format` | Prettier; CI fails on `pnpm format:check` |
| `pnpm contracts` | regenerates `design/reference.md` and the generated tables in `docs/capabilities.md`; run it when a drift check fails |
| `pnpm smoke:action` | builds the Action's bundle and runs it against a fake GitHub |

## Sign your commits (DCO)

```bash
git commit -s -m "your message"
```

Every commit needs the [DCO](https://developercertificate.org/) sign-off that `-s` appends, and a
check enforces it on every pull request. If you forgot: `git commit --amend -s --no-edit`. GPG or
SSH signing (`-S`) is separate and not required.

## Which issue to pick

Every issue carries exactly one difficulty label. Start at `good first issue`:

[`good first issue`](https://github.com/hiero-hackers/sdk-automations/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
→ [`beginner`](https://github.com/hiero-hackers/sdk-automations/issues?q=is%3Aissue+is%3Aopen+label%3A%22beginner%22)
→ [`intermediate`](https://github.com/hiero-hackers/sdk-automations/issues?q=is%3Aissue+is%3Aopen+label%3A%22intermediate%22)
→ [`advanced`](https://github.com/hiero-hackers/sdk-automations/issues?q=is%3Aissue+is%3Aopen+label%3A%22advanced%22)

## Working together

- **Claim one issue at a time.** Comment on the issue to claim it, and finish it before the next.
- **You must be able to explain every line you submit.** AI assistance is fine; see the
  [AI policy](AI_POLICY.md).
- **Answer the feedback on your open pull request before starting new work.**
- **Small and finished beats large and nearly.**
- **A large change divides so that every piece merges green with the system still running.**
  Isolation comes from existing seams and environment gates, not feature flags. Removing the
  scaffolding is the last piece, and it closes the issue.

## Ground rules for changes

- **One fact, one place.** If a value, list or rule already exists, derive it
  ([`design/decisions.md`](design/decisions.md), D76 and D77).
- **Every check gets a negative control.** Each invariant in
  [`packages/dev/checks/`](packages/dev/checks/) carries a case that proves the check can fail.
- **Never weaken a gate to make it pass.** Each package's `mutation-floors.json`, such as
  [`packages/core/mutation-floors.json`](packages/core/mutation-floors.json), sets the mutation score
  each source path must keep.
- **A claim about code becomes a check; a claim about prose stays prose.** A vocabulary, a table of
  codes or a layer rule gets a check in `packages/dev/checks`.
- **Credentials and raw captures are never tracked.** A test enforces it
  ([`packages/dev/lab/README.md`](packages/dev/lab/README.md)).
- **Comments carry constraints, not narration**
  ([`.claude/skills/docstrings/SKILL.md`](.claude/skills/docstrings/SKILL.md)).

## How the tests are built

- **There is one GitHub model.** A capability's tests consume the normalized facts the capability
  does, never a private Octokit fake. Recorded shapes are promoted from a scrubbed capture, and a
  hand-written fixture is labelled synthetic.
- **A fake says where it is kinder or harsher than GitHub.** A stateful fake that remembers what a
  write did is honest; a scripted reader is a kindness you cannot see. The test that needs a
  departure sets it, one line above the assertion.
- **"Exhaustive" names its dimensions.** Property tests run on fixed seeds, and a fault test
  asserts that the fault it asked for fired.
- **Coverage and mutation are gates.** CI runs the suite on Node 24 and 26.
- **The checks read the working tree, not the index** (D144).

| Ring | What it owes before the Action touches a repository |
|---|---|
| Every pull request | unit, property and model tests, the repository checks, typecheck, lint, format, the coverage and mutation gates, the security workflow checks |
| The personal sandbox | a real installation and token path, an active reversible write, loss recovery, the kill switch, rollback |
| A volunteer pilot | maintainer approval, a shadow comparison, a rehearsed rollback, a named operator with alerts |

## Where the "why" lives

- [`design/architecture.md`](design/architecture.md): how it works, from the event to the API call. Start here.
- [`design/goals.md`](design/goals.md): why it exists, and what it will not do.
- [`design/threat-model.md`](design/threat-model.md): what can go wrong, and what stops it.
- [`design/reference.md`](design/reference.md): the closed vocabularies, generated from the code.
- [`design/decisions.md`](design/decisions.md): the decision register.
- [`design/brand.md`](design/brand.md): the name, the mark, the palette and the voice.
- [`packages/capabilities/authoring.md`](packages/capabilities/authoring.md): writing a capability.
- [`docs/`](docs/): the user docs.

Pull requests are reviewed by the maintainers in [`.github/CODEOWNERS`](.github/CODEOWNERS). By
participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
