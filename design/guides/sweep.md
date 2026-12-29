# The sweep — schedules become facts

## 1. What the sweep reads, and what is confirmed

| Fact | Read | Permission | Status in the matrix |
|---|---|---|---|
| open items, labels, state, assignees, `updated_at` | `GET /repos/{o}/{r}/issues` paged, `state=open` (pull requests included, flagged by `pull_request`) | Issues R | confirmed, ETag, link pagination |
| `assignedAt` per assignee | the item timeline's `assigned` events, newest per login | Issues R | confirmed (timeline) |
| `lastWorkingAt` per assignee | the item's comments whose body's first token folds to the repository's `working` command spelling, by author, newest | Issues R | confirmed (list comments) |
| a pull request's `draft` — the whole `readiness` group | `GET /repos/{o}/{r}/pulls/{n}` | Pull requests R | confirmed |
| `changesRequested` | `GET /pulls/{n}/reviews` folded to the latest DECIDING state per reviewer, answered as the newest standing request's `submitted_at` — the reader implements this, not GraphQL `reviewDecision` | Pull requests R | confirmed 2026-09-12 (6.9), ETag, 1 page |
| `reapableSince` | the timeline's `convert_to_draft` / `ready_for_review` / `review_requested` events and the newest `changes requested` review, whichever entered the current mode | Pull requests R, or Issues R — either alone answers the timeline on a pull-request number | confirmed 2026-09-12 (6.9), ETag |
| `lastCommitAt` | `GET /repos/{o}/{r}/pulls/{n}/commits`, every page, the newest committer date; GitHub lists at most 250 commits, so a list that reaches 250 is unread | Pull requests R | confirmed 2026-09-12 (6.9), ETag, 1 page |
| a pull request's linked issues with their assignees | GraphQL `closingIssuesReferences` joined to the issues already listed, read for every LISTED pull request before the item walk — one aliased query per hundred (D194) | Issues R + Pull requests R | confirmed for same-repository links, batched shape confirmed 2026-09-15 |
| an issue's open linked pull requests | the inverse of the row above, built from that one read — no separate read, and no dependence on which items the walk reached | — | derived |

Every read above is confirmed, so the sweep answers every group its registry row promises AND an
enabled capability needs, `review` included (D195). A read absent from the matrix is never sent,
and the driver answers its group `unread` rather than guessing. The App's own standing warning is
not a read: the platform holds that record (`design/guides/grace.md` §4).

## 2. What the driver does

1. The workflow's `schedule` starts a run. The Action reads the repository's configuration
   through the config source, and fires the sweep only if the repository enables a capability
   that declares `trigger: schedule`. A firing is a value, not a stored row: its one instant, and
   the cursor the last run carried (D261).
2. It lists open items once (conditional reads; a 304 costs nothing) and drops the stored read of
   every item the list no longer carries. An item the list says is unchanged since its stored read
   is decided from that read: `updated_at` equal to the stored one, at least `REVIEW_SETTLE` (60 s)
   older than the list read, and read inside `SNAPSHOT_MAX_AGE` (24 h), with the same needed groups,
   every one of them answered (D193). It reads the links of every pull request that is not one of
   those and reverses them together with the stored ones, then for each item reads the
   groups above that an enabled capability needs (D195) through one adapter seam, `FactsReader` — a
   factory over the client and the repository, returning `IssueFacts` / `PullRequestFacts` with
   `trigger: { kind: "sweep" }`, and marking any read that failed, is unconfirmed, or nothing
   enabled needs as `unread` for that group rather than guessing. A record built from a stored read
   is built the same way, observed now, and every item actually read is written back.
3. It hands the engine one record at a time — `decide({ kind: "facts", facts })` — through the one
   box the webhook lane also calls, with `sweep:{owner}/{repo}` as the cause (D173).
4. It says what it read in one last line, `sweepFinished`, and the run ends. The next firing is the
   workflow's cron: hourly in the example, because `MIN_REAP_HOURS` is two hours. A firing that did
   not finish its list hands its cursor to the next run (D248).

## 3. Cost

Per repository, per open item, on a cold cache:

- The firing opens with the open-item list and the links of every listed pull request: one aliased
  query per hundred pull requests, charged what GitHub reports in `rateLimit { cost }` (D194, D197).
- An issue costs its timeline page, and its comments page where the repository maps a `working`
  spelling: two, or one without.
- A pull request costs five, in this order: the timeline, the comments, the reviews, the pull
  request, the commits — four without `working`. The timeline and the pull request are each read
  once an item and folded twice.
- `configReport` adds one file-list read to each pull request, and the commits read to one that
  changes `sdk-automations.yml` (D256).

At the fleet design point (fifty repositories, twenty open items each) that is a thousand items an
hour at an hourly schedule.

A run of the Action pays the cold price on every sweep: it starts with empty stored reads, and only
the cursor is carried to the next run (D248, D263). A firing handed an earlier one's reads, over a
list nothing has touched, sends the list pages and nothing else (D193). A run spends one allowance:
each pool's own `x-ratelimit-limit`, in GitHub's units and over GitHub's window — a 304 nothing, a
GraphQL query its reported points, a write one request — with `SWEEP_WRITE_CALLS` capping a
firing's writes and `CONTENT_CREATION_HOURLY` bounding comment creation (D192).

Measured (protocol 8.4, the sandbox's 171 open items): a cold firing charged 362 core requests and
one GraphQL point in 141 seconds; a warm firing charged nothing on either pool and took under two
seconds.

The credential-free [cost rehearsal](../../packages/runtime/test/shell/compose/cost.test.ts) uses
one assigned issue, one assigned pull request, one page per endpoint, and a mapped `working`
command. Token minting is outside its counts.

- With inactivity disabled, a scheduled pass reads only config: one core unit.
- First enabling it costs nine core units and one GraphQL point, including config.
- An unchanged warm pass sends two conditional GETs, for config and the list: zero primary units.
- Across 100 repositories, on an 8% sweep share of a 5,000-unit pool, no window spends more than
  400 units of either pool, and all repositories finish within three windows.

The rehearsal also runs captured issue, pull-request and comment events through the delivery lane
in `dry-run`, with synthetic, successful GitHub responses. Each cold delivery includes its config
read and the ordering timeline read:

| Capability | Case | Core units | GraphQL points |
| --- | --- | --- | --- |
| triageQueue | New issue, welcome on, locking off | 2 | 0 |
| prDashboard | All checks on, one signed commit and one assigned linked issue | 5 | 1 |
| configReport | PR changes sdk-automations.yml, proposed config is valid | 6 | 0 |
| assignment | `/assign` on an unclaimed issue, under `maxOpen` | 4 | 0 |

The two dashboard commit checks share one commits read. A claim reads the issue's assignees and
the commenter's open assignments, one page of the assignee-filtered issue list.

A read the lane's allowance refuses fails that run: the delivery is not completed, the run exits 1,
and nothing is decided around the missing read (D192, D262).

A secondary limit stops the process at its first answer. The client holds every request, on both
pools, until GitHub's `retry-after` or its minute has passed, checking before every send, and
answers the held ones without sending or charging them (D224). Over twenty repositories, one cold
firing sends one request into the limit; the next window reads every repository.

The rehearsal's numbers are scripted request counts. They do not prove paging, write costs, GraphQL
exhaustion, variable query costs, or how GitHub sizes a secondary limit.
