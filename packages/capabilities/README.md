# automation-capabilities — one folder each, one registry

The capabilities the shell composes. Each lives in `src/<name>/` — its declaration and `evaluate`,
its settings, its own tests, and the design page it is built against — and `src/index.ts` lists them
as `CAPABILITIES`. The shell composes that list and names no capability, so adding one is a folder
and a line. This package imports core and nothing else, and does no I/O.

The five that ship, one line each: `triageQueue` puts a new issue in the triage queue and holds it
until triaged; `prDashboard` posts one dashboard comment telling a contributor what stops their pull
request being ready to review; `inactivity` reminds about stalled work and then releases it;
`configReport` comments on a pull request that changes `sdk-automations.yml`, saying what the App
would read from it; `assignment` lets a contributor claim an issue with a comment, and release their
own claim the same way. What each triggers on, maps, reads and may write is the generated table in
[`docs/capabilities.md`](../../docs/capabilities.md) — read that when this page and it disagree.

Writing one is [`authoring.md`](authoring.md), an afternoon's walk that ends green at every step.
A new design starts in [`proposals/`](proposals/); those set aside are in
[`proposals/archived/`](proposals/archived/), each with its reason. The route behind a capability is
[`design/architecture.md`](../../design/architecture.md) §4, and the tree is §1.

```bash
pnpm --filter @hiero-hackers/automation-capabilities test
```
