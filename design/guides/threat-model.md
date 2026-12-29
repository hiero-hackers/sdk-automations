# Threat Model for the Action

> **The security argument, partly implemented.** The Action runs in a consuming repository's own
> workflow, with that workflow's token. Strict configuration parsing, the two write gates, the
> GitHub adapter and its gated write endpoints, the effect path from journal to read-back, safety
> refusals, and CI and release supply-chain controls exist. The required controls below are not
> claims that all of them run today.

## 1. Trust boundaries

```mermaid
flowchart LR
    U["Untrusted GitHub users and repository content"] --> G["GitHub"]
    W["The workflow file and its permissions"] --> R["One workflow run of the Action"]
    G -->|"Event payload and run environment"| R
    C["sdk-automations.yml on the default branch"] -->|"Contents API"| R
    R -->|"Workflow token"| A["GitHub API"]
    R --> S["Job summary and log"]
    R <-->|"Sweep cursor artifact"| N["The next scheduled run"]
```

- Each arrow crosses a boundary needing validation, limits, or data minimization.
- The run must never treat a value as trusted merely because it came through GitHub.
- Nothing is hosted: there is no endpoint, webhook secret, private key or operator machine (D257).

## 2. The security boundary

| Untrusted input | Protected asset |
|---|---|
| Repository content | The workflow's token, and everything its permissions reach |
| Event payloads | The repository's issues and pull requests |
| Issue comments | The repository's API rate budget |
| Configuration at a pull request's head | The run's trusted public voice |
| Contributor identities | The sweep's cursor |

- A run serves one repository: the one whose workflow started it. A payload naming another is
  completed without being read (`repositoryMismatch`).
- The workflow's `permissions:` block is the ceiling: `contents: read`, `issues: write`,
  `pull-requests: write` and `actions: read` ([Installing](../../docs/installing.md)). The Action
  cannot widen it.
- Two gates stand before any write: the configuration's `mode`, and the workflow's `arm-writes`.
- Every intent is checked against the grants its operation requires; a narrower workflow surfaces
  as a refused write.
- The rate budget is shared with the repository's other workflows. A run spends one allowance, in
  GitHub's units, read from GitHub's own headers (D192).
- The default identity, `github-actions[bot]`, is shared with every workflow in the repository.

## 3. Threats and required controls

| Threat, with an example | Required control |
|---|---|
| Fork code running with the repository's token — a checkout under `pull_request_target` | No checkout step, ever: the Action reads through the API. GitHub refuses the event on a public repository unless a policy allows it (D256) |
| A pull request changing `sdk-automations.yml` to act at once | A run decides under the default branch's file only; the head's file is read to report on it, never to act |
| A pull request changing the workflow — wider permissions, `arm-writes: "true"` | Review of `.github/workflows/` and `sdk-automations.yml`: branch protection and code owners, which the Action cannot supply |
| A replayed event — a re-run of an old run | Current observations, dated causes, stable intent keys, read-back before a resend |
| Out-of-order events — a removal before its addition | Current observations, dated causes, state check |
| Command abuse — `/assign` spam, spending budget and noise | Syntax, actor permission, budgets |
| Untrusted text — a title with markup or a fake marker | Escape, defang mentions, limit length |
| A forged managed comment — another workflow posting the marker under the shared login | The marker counts only on the run's own identity; a dedicated App's token gives an identity nobody shares |
| Unsafe configuration — a PR zeroes a warning period | Safe minimums, explicit modes, validation |
| A confused deputy — editing an unrelated item | Normalized observations and narrow services |
| An event storm — a bulk label change, hundreds of runs | One run at a time per item, the per-item comment budget, backoff |
| Rate limits — a sweep drains the repository's quota | One allowance per run, pagination, conditional reads, a full stop on a secondary limit (D224) |
| A multi-call effect stopping halfway | Verify completed steps, resume only if valid |
| A tampered or stale sweep cursor | An artifact only the previous scheduled run can upload; one that cannot be read starts the sweep over (D248) |
| The token sent to the wrong host | The API origin must be https with no path, as the runner names it |
| A compromised release of the Action | Pin the release commit; the bundle is attested with provenance and an SBOM |
| A compromised dependency or build pipeline | Pinned dependencies and actions, reviewed |
| A compromised maintainer account | Branch protection and repository permissions |
| A public run summary or log exposing content | Identifiers over bodies; no secret in a log |
| Reaching arbitrary network addresses | No arbitrary callback URLs in the first design |

- Fork content: a fork pull request adds or edits repository content, including `sdk-automations.yml`.
- The base repository's Contents API then serves that file at the pull-request head commit.
- Observed directly in the sandbox (experiment 6.6, `FINDING(fork-content-via-base-api)`).
- The configuration a run decides under is never fetched at a ref a pull request can influence.
- Anything fetched by a pull-request-derived commit is contributor-controlled input. configReport
  reads the head's file that way, to report what merging it would change.
- A pull request may also try to enable a destructive action, not only zero a warning period.
- `pull_request_target` runs the base branch's workflow, so a pull request cannot change the run
  that judges it. Secret access is unavailable to untrusted pull request code.
- Untrusted text includes mentions, HTML comments, Markdown links, and fake markers.
- A marker is never treated as managed unless the run's own identity authored the object.
- Under the shared identity, a workflow that starts a comment with the marker is taken for the run.
- Capabilities receive normalized observations and narrow services, never raw tokens.
- An intent names capability, repository, item, operation, causal observation, claimed state, and
  stable effect identity. The applier checks expected state before a write and reads back after.
- Conditional 304 reads are free; a content-creation secondary limit sits near 80 writes per minute.
- That secondary limit arrives with no `retry-after` header, so per-actor budgets sit inside it.
- A later inheritance design must restrict sources, pin revisions, detect loops and deletion, and
  fail closed before activation.
- A later outbound HTTP feature needs scheme, host, redirect, DNS, and private-address controls,
  against server-side request forgery.
- The stops are the repository's own, at five levels ([Operations](operations.md) §3).

## 4. Permission design

- Permissions are derived from concrete effects, never from an imagined final product.
- The platform catalogue derives a write permission from each concrete intent operation. Candidate guides
  separately analyze read-permission impact; declarations do not carry a permissions block (D62).
- A missing permission causes a visible, safe no-op, never repeated blind retries.
- No capability needs code writes, merges, releases, secrets, org admin or workflow writes.
- If a later capability genuinely needs one, the team reviews whether it belongs in the same Action.

## 5. Authentication and command authorization

- The adapter resolves the current actor permission from GitHub at the time of a sensitive command.
- Display names, membership claims in comments, and cached roles are not authorization.
- A command parser uses an exact grammar and never executes edited comments as new commands.
- It binds the decision to the repository and item where the command appeared.
- A visible acknowledgement does not prove that a command completed.
- Final outcomes: applied · already satisfied · conflicted · forbidden · delayed · unknown.
- A retry uses the same idempotency identity, and rechecks authorization when still sensitive.

## 6. Secrets and logs

- The only secret is the workflow's token. It reaches the adapter and never capability code.
- Secrets never appear in logs, job summaries, exception messages, test fixtures, or comments.
- On a public repository the job summary and the log are public.
- They prefer repository and item identifiers, omitting issue and comment bodies, emails, and
  private configuration values.
- A maintainer still needs enough information to investigate a decision.
- A decision record holds config revision, capability, cause, policy outcome and effect result.
- It copies no unnecessary repository content.

## 7. Availability and safe degradation

- The run must stay correct when it is delayed, cancelled, or never starts.
- A missed event is acceptable because the sweep reads every open item again and decides it from
  current observations.
- A capability depending on every event must declare that dependency.
- GitHub may start a scheduled run late, and stops scheduling a public repository's workflows after
  60 days without activity.
- Where `pull_request_target` is refused, pull requests are handled on the sweep (D256).
- Retries distinguish temporary failures from permanent permission, validation, and policy failures.
- The run stops retrying permanent failures.
- `arm-writes: "false"` stops writes without stopping the records.

## 8. Verification before wider adoption

- Sandbox coverage: replayed and re-run events · reordered events · same-second events.
- Sandbox coverage: a fork pull request · command spam · marker spoofing · hostile Markdown.
- Sandbox coverage: pagination · rate exhaustion · partial effects · configuration changes
  between runs.
- A security review must examine the documented workflow, its permissions and its triggers.
- That review comes before the Action moves from Hiero Hackers to a main Hiero organization.

## 9. Open decisions

What is still unchosen, and who owes the choice. Where the register carries the question, the row is
the owner and this list is only the security reading of it ([`../constraints.md`](../constraints.md)).

- **Who allows `pull_request_target` on a public repository.** The Actions policy belongs to the
  repository or its organization (D256); without it, pull requests wait for the sweep.
- **Whether a Hiero repository runs under the shared identity or a dedicated App's token.** The
  shared one is the default, and is what makes a forged marker possible.
- **What a run may carry to the next, beyond the cursor, and how it is trusted.**
- **How long run summaries, logs and the cursor artifact are kept.** They follow the repository's
  own settings; nothing here decides it.
- **Who may approve active or destructive modes.** Answered for ring-zero by D126. In a repository
  it is the review of the pull request that sets `arm-writes: "true"`. Wider than that, it is
  unanswered.
- **Whether configuration inheritance is ever needed.** Q14 defers it from the first version; it
  earns a separate design and review only if repeated configuration shows the need.
- **Per-actor command budgets**, which must be set within the measured ceilings.
- **Focused abuse tests for projection templates.**
- **Whether any capability beyond configReport needs pull-request-ref reads, and how they are
  labeled.**
- **Whether custom callbacks are ever needed.**

Three things here are not decisions and do not become one: a compromised maintainer account is a
risk the Action cannot remove, cross-repository capabilities stay out of scope until a concrete need
exists, and no off-GitHub integration belongs in the first platform milestone. Making any choice
above must update this document, which lists required properties rather than evidence that the
implementation has them.
