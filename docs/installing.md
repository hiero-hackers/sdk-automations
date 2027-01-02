# Installing

## What to add

Hammock is two files, both merged to your default branch:

1. `.github/workflows/hammock.yml`, a copy of
   [`examples/hammock.workflow.yml`](examples/hammock.workflow.yml).
2. `hammock.yml` in the repository root:

```yaml
mode: dry-run

capabilities:
  triageQueue:
    enabled: true

mappings:
  labels:
    awaitingTriage: "status: triage"
```

Change the label to your repository's triage label. [`examples/`](examples/) has tested
files to copy, [Capabilities](capabilities.md) lists each automation and its settings, and
[Configuration](configuration.md) defines every key.

For autocomplete, put this on the first line of `hammock.yml`:
`# yaml-language-server: $schema=https://raw.githubusercontent.com/hiero-hackers/sdk-automations/main/docs/automations.schema.json`

## What the permissions grant

`contents: read`, `issues: write` and `pull-requests: write`, plus `actions: read` to find the
sweep's cursor and to see whether pull-request runs are refused. Whatever the configuration says,
the run cannot write past those. Do not widen them.

## Pinning

`@v0` moves on each release. To freeze the engine, pin a release's full commit SHA and update it
yourself. 

## Why there is no checkout step

The Action reads your configuration through the API. Never add a checkout: under the pull-request
trigger below, it would run a fork's code with this repository's token.

## Pull requests

The example has no pull-request trigger. The hourly sweep reads every open pull request, so the
dashboard and the configuration report arrive within the hour of a push.

To act on a pull request as it changes, add the trigger to the workflow's `on:` block:

```yaml
  # zizmor: ignore[dangerous-triggers] no checkout: the Action reads the configuration through the API
  pull_request_target:
    types: [opened, synchronize, reopened, ready_for_review, converted_to_draft, closed, labeled, unlabeled]
```

On a public repository GitHub
[refuses that event by default](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target),
and every pull-request run ends as a startup failure. Allow it first: under **Settings → Actions →
Policies**, for the repository or its organization, add a policy that allows `pull_request_target`
for `.github/workflows/hammock.yml`. A private or internal repository needs no policy.

## Arming writes

Two gates stand between a run and a write: the configuration's [`mode`](configuration.md#mode) and
the workflow's `arm-writes` input, which the example sets to `"false"`. Until it is `"true"`, a
configuration that says `active` is decided as `dry-run`, and the job summary says so. Change it
once you have read the dry-run records ([Troubleshooting](troubleshooting.md#reading-a-run)).
`arm-writes` covers the whole file; hold one capability back with its own
[`mode`](configuration.md#capabilitiesnamemode).

To arm one capability at a time, let the configuration report write first:

1. Unarmed, with the file at `dry-run`: read the dry-run records.
2. Set `arm-writes: "true"` and the file's `mode: active`, with `mode: dry-run` on every block but
   `configReport` ([`examples/report-first.yml`](examples/report-first.yml)). Only the report
   writes.
3. Promote one capability per pull request by deleting its `mode: dry-run`. The report on that pull
   request lists what starts, a close or a release first.

## The sweep's place in a long list

In a large repository one run can stop before the end of its list. The example carries where it
stopped to the next scheduled run in `hammock-cursor.json`, an artifact kept a week, which
is why it grants `actions: read`. Without those steps every sweep starts from the first item, and
items past what one run reaches are never swept. Do not swap the artifact for a cache: any workflow
in the repository can write a cache entry. A cursor the run cannot read is a warning and the sweep
starts over; one it cannot write fails the run.

A sweep stops itself after `sweep-minutes`, 15 unless the workflow sets another number, and the
run's summary says how many items it left for the next run. Keep it under the job's
`timeout-minutes`: a run the timeout stops keeps no place. A repository with more than 5,000 open
issues and pull requests is not swept: the run ends with no decision and says the list is too long.

## Going active with a backlog

The first active sweep acts on everything already open: a dashboard comment and label on every open
pull request, a configuration report on every one that changes `hammock.yml`, and the
inactivity ladders on every stale assignment at once. Set [`since`](configuration.md#since) to
leave older pull requests alone and start every idle clock from that day.

## A file named `sdk-automations.yml`

The configuration was `sdk-automations.yml` before it was `hammock.yml`. A run still reads the old
name where there is no `hammock.yml`, and says so in its job summary; where both exist only
`hammock.yml` is read. Before renaming the file, move the workflow's pin to a release that reads
`hammock.yml`: an earlier release reads only the old name and would find no configuration.

## Rolling back

The major tag moves forward only. To go back, pin the previous release's SHA, which the
[Releases page](https://github.com/hiero-hackers/sdk-automations/releases) lists.

## Another token

The default token is the workflow's own, and the run recognises its earlier comments as the
runner's. If you pass an App's installation token as `token`, set `bot-login` to that App's
`<slug>[bot]` and `app-id` to its id, or the run will not know its own comments and will post a
fresh one each time. A personal token is not supported.

The default identity, `github-actions[bot]`, is shared with every workflow that comments with
`GITHUB_TOKEN`. The run takes any comment that opens with its marker for its own, so a dedicated
App's token is the way to give it an identity nothing else shares.

## Another GitHub host

GitHub Enterprise Cloud needs nothing set. GitHub Enterprise Server serves its API under a path,
which the run refuses before it reads anything.

## Turning it off

Use **Disable workflow** on the workflow's page in the Actions tab, or delete the workflow file.
Either stops every run at once; nothing else needs undoing.

## When the schedule stops

GitHub switches off `schedule` workflows in a public repository with no activity for 60 days, and
the sweep stops without a failed run.
`gh api repos/<owner>/<repo>/actions/workflows/hammock.yml --jq .state` answers
`disabled_inactivity` once it is off, and `gh workflow enable hammock.yml -R <owner>/<repo>`,
or the Actions tab, turns it back on.
