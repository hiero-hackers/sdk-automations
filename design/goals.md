# Project Goals

## The problem

Growing a contributor ecosystem loads maintainers: pull requests pile up unassigned and unlinked,
issues sit untriaged, stale work isn't reclaimed. Building and maintaining the automation for that
takes their time away from the repository's own goals.

## Vision

A configuration-driven GitHub Action. A repository adds one workflow and switches on and configures
the features it wants. Nothing is hosted. Done is two repositories in `active` for 30 days, every
Python SDK bot migrated or declined in writing, and `v1.0.0` attested.

## Goals

1. **Each capability is separate.** It is switched on, off and configured without affecting another.
2. **Every repository makes a configuration-driven choice,** in `sdk-automations.yml` on its default
   branch.
3. **Each config combination safely defaults.** No configuration means no workflow-changing writes,
   and every user-facing capability defaults to off.
4. **The project is capability neutral.** Capabilities are added when maintainers ask for them and
   removed when they stop.
5. **The Action uses minimal and clearly explained permissions,** and never needs permission to
   change repository code.
6. **The Action must be safe and trustworthy.** A closure or an unassignment comes only after a
   warning and a grace period, is reversible, and is explained in a comment.

## Non-goals

- Absorbing CI, build or release pipelines.
- A one-size-fits-all bot.
- Inventing workflow policy without maintainer demand.
- Configuration inheritance from an organization `.github`.

## Next

The plan, phases A to J, lives beside the repository: the folder
`sdk-automations-action-delivery-2026-10-16/`, file `sdk-automations-action-delivery-plan.md`.

1. **Promote analytics** (Phase E): dry-run, then each capability active by its own written
   approval (D236).
2. **Docs** (Phase D): the installing and troubleshooting pages carry the Action.
3. **Python SDK migration** (Phase G): each bot becomes a capability, dry-run beside the running
   bot for seven days, then one pull request that removes the bot and sets the capability active.
4. **Second repository and v1.0** (Phase H): the JavaScript SDK first, then the tag.
5. **Finish retiring the hosted shell** (Phase I): the options and exports only the hosted shell
   used are still to cut.

Phase F, finishing the shipped capabilities, goes by demand.

## Working rule

Keep each change independently reviewable. Prefer one run, one in-memory ledger and the existing
capability seams until real use shows a missing abstraction. Unknown facts prevent unsafe writes;
retries must not duplicate effects; every effect must be explainable from GitHub. A decision
register row records only a belief about GitHub or about safety. A lab protocol runs before any new
endpoint is written to.

## Open questions about maintainers

Beliefs with no evidence yet, answered per repository.

1. Will maintainers merge a workflow that grants a third-party Action write access to issues and
   pull requests at all?
2. Would they rather pin a shared Action than own the workflow code?
3. Do they want to focus on the repository rather than on its workflow code?
4. Do they want to see what automation would do before it does it?
5. Do they want an explanation for every action rather than silent success?
6. Is minimal permission a requirement or a nicety?
7. Who governs the config file? Nothing in the Action restrains who merges a change to it.
8. Is per-repository configuration enough?
9. Will preferences change over time, up and down?
10. Where does increasing AI use leave this?
11. Will a maintainer retire an existing bot rather than run both?
12. Will a second repository volunteer for a reversible pilot? hiero-hackers/analytics is the first.
13. Who maintains and releases the Action, and will organization policy permit its workflow,
    including `pull_request_target` on a public repository?
