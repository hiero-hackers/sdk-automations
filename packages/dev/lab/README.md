# automation-lab — the standing instrument

One job: **facts about GitHub's behaviour that only contact with GitHub can verify.** Tests verify our code; the
lab verifies our beliefs about someone else's system. Conclusions migrate to `design/` as register rows (D32),
what each endpoint was measured to do is [`endpoint-permission-matrix.md`](endpoint-permission-matrix.md), and
the protocols stay with the instrument that executes them: `src/scrub.ts` is the capture rules, `src/capture.ts`
the receiver, `src/action/` 9.1 to 9.10 (`pnpm lab:action --only 9.1,9.2 [--arm] [--long] [--engine <sha>]`:
writes need `--arm`, 9.3 and 9.9's ladders `--long`; `GITHUB_TOKEN` or the App's `APP_ID`, `INSTALLATION_ID`,
`PRIVATE_KEY_PATH`; a refused token runs as the App and exits 1), and `src/probes/` the conformance instrument
whose stamped results [`conformance.test.ts`](../checks/test/conformance.test.ts) holds to every confirmed read.

Ground rules: a personal sandbox repository only, never a Hiero one (P8, D22); bounded hostility —
we measure GitHub's behaviour, we do not hammer it; and fork code is never executed with App write
credentials (6.6). Copy `.env.example` to `.env` to run anything here.

Tracked: `protocols/`, `src/`, `test/`, `probe-results.json` (shapes only). Never tracked: `harness/`,
`evidence/`, `.env`, enforced by [`never-tracked.test.ts`](../checks/test/never-tracked.test.ts), not by
`.gitignore` alone. The evidence logs embed whole webhook payloads and stay private, so a citation id
with no target here is expected; the protocols carry no secrets, tunnel URLs or personal identifiers.

## The protocols

A protocol under `protocols/closed/` records a run nothing repeats; it is never edited (D269).

| Protocol | What it measures |
|---|---|
| [6.1](protocols/closed/6.1-installation-auth.md) | installation and authentication |
| [6.3](protocols/closed/6.3-configuration.md) | reading the configuration file |
| [6.4](protocols/closed/6.4-adapter.md) | the adapter's reads, quotas and conditional requests |
| [6.5](protocols/closed/6.5-recovery-storage.md) | recovery and storage — the protocol that produced a decision |
| [6.6](protocols/closed/6.6-forks.md) | fork and private repositories |
| [6.7](protocols/closed/6.7-read-after-write.md) | read-after-write staleness (D46) |
| [6.8](protocols/closed/6.8-linked-issues.md) | linked-issue semantics (D123) |
| [6.9](protocols/closed/6.9-sweep-and-check-reads.md) | the sweep's reads and the pull-request checks |
| [6.10](protocols/closed/6.10-destructive-writes.md) | the two destructive writes |
| [6.11](protocols/6.11-review-facts-fields-labels-mentions.md) | review facts, issue fields, a missing label on add, and team mentions — the reviews design's four unknowns |
| [6.12](protocols/closed/6.12-updated-at.md) | which events move an item's `updated_at` — the snapshot's key |
| [6.13](protocols/closed/6.13-read-path-secondary-limit.md) | the read-path secondary limit and whether a 304 costs a point |
| [6.14](protocols/closed/6.14-define-label.md) | defining a label the repository lacks |
| [6.15](protocols/closed/6.15-lock-unlock-issue.md) | locking and unlocking one issue, including read-back and repeated calls |
| [6.16](protocols/closed/6.16-assign-issue.md) | assigning one login, and what GitHub answers for a login it cannot assign |
| [6.17](protocols/6.17-contribution-counts.md) | one person's pull requests merged and reviewed, counted through search: the token, the cost, and what an unreadable repository answers |
| [6.18](protocols/6.18-issue-body-edit.md) | writing an issue's body: what else the write touches, whether GitHub guards it, and what records the edit |
| [6.19](protocols/6.19-test-merge-read.md) | a pull request's test merge: whether one request reads the merged file and the one it was merged onto, and what a moved base, a conflict and an absent file answer |
| [7.1](protocols/7.1-capture.md) | capturing webhook payloads as normalizer fixtures |
| [7.2](protocols/7.2-webhook-conformance.md) | re-provoking every captured webhook and holding its delivery to the normalizer's reads |
| [8.2](protocols/8.2-first-effects.md) | the first effects sent for real |
| [8.3](protocols/closed/8.3-close-on-a-mode-claim.md) | closing a pull request on a mode claim |
| [8.4](protocols/closed/8.4-read-side-pilot.md) | the read-side pilot: what a cold and a warm firing charge |
| [8.5](protocols/closed/8.5-pr-dashboard-pilot.md) | the prDashboard dashboard on a real pull request |
| [8.6](protocols/closed/8.6-triage-queue-live.md) | the triage queue on real issues: open, lock, label, unlock, with real webhooks |
| [9.1](protocols/9.1-action-conformance.md) | each captured event, provoked for real, reaching the run the journeys table says: `pnpm lab:action --only 9.1 [--capability triageQueue]`, dry-run only |
| [9.2](protocols/9.2-first-effects-as-an-action.md) | 8.2's writes, idempotence and kill switch from an action run |
| [9.3](protocols/9.3-grace-across-runs.md) | a warning honoured across three runs: refused inside the grace, acted on after it, cancelled by `/working` |
| [9.4](protocols/9.4-same-second-events.md) | 8.6's same-second changes as two runs under the concurrency group |
| [9.5](protocols/9.5-fork-pull-request.md) | a fork's pull request under `pull_request_target`: no head code runs |
| [9.6](protocols/9.6-re-run-of-an-old-run.md) | a day-old run re-run: live facts, stale cause refused, nothing written |
| [9.7](protocols/9.7-budget.md) | the hourly sweep on 300 open items against the token's request budget |
| [9.8](protocols/9.8-the-60-day-rule.md) | GitHub's 60-day rule for scheduled workflows, and the re-enable path |
| [9.9](protocols/9.9-the-pilot-shape.md) | all five capabilities together in `active`, one write each, no write twice, no shared label |
