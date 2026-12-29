# Project Goals

## The problem

Maintainers face load to grow a contributor ecosystem: PRs pile up unassigned and unlinked, issues sit untriaged, stale work isn't reclaimed. Building and maintaining such contributor-facing automations takes maintainer time away from the repo's core goals. There is a use-case to abstract contributor-facing automations away from the repositories.

What the audits established about maintainers is in [`findings/services.md`](findings/services.md): the
three SDKs diverge sharply in what they automate, every one of them drives its workflow from labels
with manual entry paths throughout, and one already runs its whole automation off a maintained
config file. Those findings are why the model is opt-in capabilities over mapped label
meanings, configured per repository, yielding to humans. What is still only believed is below.

## Vision

Turn repeated repository contributor-facing automation into a **configuration-driven GitHub Action**. A repository
adds one workflow and switches on/off and configures the features it wants. Nothing is hosted. Done is two
repositories in `active` for 30 days, every Python SDK bot migrated or declined in writing, and
`v1.0.0` attested.

## Goals

1. **Each capability is separate.** Each capability can switch on/off and be configured without impacting other capabilities.
2. **Every repository makes a configuration-driven choice.** A repository declares its choices in an
   `sdk-automations.yml` file on its default branch, configuring labels, thresholds, and contributor rules
   within each capability it enables.
3. **Each config combination safely defaults.** No configuration means no workflow-changing writes. Every user-facing capability defaults to off.
4. **The project is capability neutral.** The team starts with the shared foundation, then adds capabilities that maintainers have
   asked for. These can be removed if no longer popular.
5. **The Action uses minimal and clearly explained permissions.** The documented workflow grants the smallest
   practical set for the supported capabilities, and the Action never needs permission to change
   repository code.
6. **The Action must be safe and trustworthy.** Destructive actions, such as automatic closure or
   unassignment, require an advance warning and a grace period, and they must be reversible. It warns before
   it closes or unassigns, and explains each action in a comment.

## Non-goals

- Absorbing CI / build / release pipelines — those stay as native Actions per repo.
- A one-size-fits-all bot: the point is configurable subsets, not a fixed suite.
- Inventing workflow policy without maintainer demand. Existing automation is the starting evidence, and
  new behavior needs a clear user need.
- Configuration inheritance: the first version does not inherit configuration from an organization `.github`.

## Next

The plan, phases A to J, lives beside the repository rather than in it: the folder
`sdk-automations-action-delivery-2026-10-16/`, file `sdk-automations-action-delivery-plan.md`.

1. **Promote analytics** (Phase E): dry-run, then each capability active by its own written
   approval. That last step reads as a diff: the file goes to `active` with every block stating
   `mode: dry-run`, and a capability's approval is the pull request deleting its block's `mode:`
   line — one line, naming it, which configReport answers by listing it as going live (D236).
2. **Docs** (Phase D): the installing and troubleshooting pages carry the Action.
3. **Python SDK migration** (Phase G): each bot becomes a capability, dry-run beside the running
   bot for seven days, then one pull request that removes the bot and sets the capability active.
4. **Second repository and v1.0** (Phase H): the JavaScript SDK first, then the tag.
5. **Finish retiring the hosted shell** (Phase I): the store is plain data (D263); the options
   and exports only the hosted shell used are still to cut.

Phase F, finishing the shipped capabilities, goes by demand.

## Working rule

Keep each change independently reviewable. Prefer one run, one in-memory ledger and the existing
capability seams until real use shows a missing abstraction. Unknown facts prevent unsafe writes;
retries must not duplicate effects; every effect must be explainable from GitHub. A decision
register row records only a belief about GitHub or about safety. A lab protocol runs before any new
endpoint is written to.

## Open questions about maintainers

Each of these licenses something already built, and none of them has evidence yet — they are
beliefs, written down so that a maintainer conversation can settle them rather than confirm them.
Answers are recorded per repository, not per person: disagreement between repositories is signal.

1. **Will maintainers merge a workflow that grants a third-party Action write access to issues and
   pull requests at all?** The largest untested belief in the project — everything downstream of
   observe mode rests on it, and the permission ceiling only matters if the answer is yes.
2. **Would they rather pin a shared Action than own the workflow code?** If not, the alternative
   was always a template repository of Actions they copy.
3. **Do they want to focus on the repository rather than on its workflow code?** A maintainer who
   enjoys owning workflow code wants a framework, not this — which is also the answer to whether
   configuration is the right surface, or extension is.
4. **Do they want to see what automation would do before it does it?** The `observe` → `dry-run` →
   `active` ladder assumes yes. If they want value immediately, the ramp reads as friction.
5. **Do they want an explanation for every action rather than silent success?** The findings, the
   severities and the canonical report are a large share of what is built.
6. **Is minimal permission a requirement or a nicety?** The ceiling and the refusal of
   `contents: write` assume the former; it is the safer error either way.
7. **Who governs the config file?** It is as powerful as branch protection, and nothing in the
   Action restrains who merges a change to it. The documentation owes a recommended CODEOWNERS entry.
8. **Is per-repository configuration enough?** The no-inheritance non-goal fails if repositories
   turn out to want one policy set centrally.
9. **Will preferences change over time, up and down?** Per-capability toggles and the disposability
   of any one capability assume they will; so does the belief that no capability stays desirable
   forever.
10. **Where does increasing AI use leave this?** Unaddressed by anything built so far.
11. **Will a maintainer retire an existing bot rather than run both?** Two writers on the same
    managed state is the one thing the rules forbid outright, and this is the hardest belief to walk
    back if it is wrong. Wherever a bot is in play the question is literally: *would you turn yours
    off?*
12. **Will at least one repository volunteer for a reversible pilot?** One has:
    hiero-hackers/analytics runs it. A second is still needed.
13. **Who maintains and releases the Action, and will organization policy permit its workflow where
    it is wanted?** Nothing in this repository can substitute for an owner. On a public repository
    the policy includes whether `pull_request_target` is allowed.
