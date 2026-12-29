# Roadmap

## Outcome

Hiero SDK repositories run this engine as a GitHub Action: a repository adds a workflow file and
`sdk-automations.yml`, and nothing is hosted. The Action is the only vehicle: the hosted shell is
removed (D257). Done is two repositories in
`active` for 30 days, every Python SDK bot migrated or declined in writing, and `v1.0.0` attested.

The plan, phases A to J, lives beside the repository rather than in it: the folder
`sdk-automations-action-delivery-2026-10-16/`, file `sdk-automations-action-delivery-plan.md`.

## Next

1. **Promote analytics** (Phase E): dry-run, then each capability active by its own written
   approval. That last step reads as a diff: the file goes to `active` with every block stating
   `mode: dry-run`, and a capability's approval is the pull request deleting its block's `mode:`
   line — one line, naming it, which configReport answers by listing it as going live (D236).
2. **Docs** (Phase D): the quickstart, installing and troubleshooting pages carry the Action.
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
