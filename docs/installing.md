# Installing

> The Action is pre-1.0 and running in a pilot. A repository adopts it with two files; these pages describe what it does today.

Expect it to change before 1.0, and start in `dry-run`.

The Action runs the same engine inside your own repository's workflow, with no server to host.

## What to add

Two files, both merged to your default branch:

1. `.github/workflows/sdk-automations.yml`, a copy of
   [`examples/sdk-automations.workflow.yml`](examples/sdk-automations.workflow.yml).
2. `sdk-automations.yml` in the repository root, the configuration the [quickstart](quickstart.md)
   describes.

A workflow in an open pull request does not run for your repository; merge it first.

## What the permissions grant

The workflow's `permissions` block gives the run `contents: read`, `issues: write` and
`pull-requests: write`, plus `actions: read` to find the sweep's cursor and to see whether
pull-request runs are refused, and nothing else. That is
the ceiling: whatever the configuration says, the run cannot write anywhere those do not reach. Do
not widen it.

## Pinning

The major tag, `@v0` while the Action is pre-1.0, moves on each release, so you get fixes without
editing the file. To freeze the engine, pin the release's full commit SHA instead and update it
yourself. By rule, a release is tagged only from a commit the sandbox conformance workflow passed on.

## Why there is no checkout step

The Action reads your configuration through the API, so it never needs your code. Never add a
checkout: under the pull-request trigger below, it would run a fork's code with this repository's
token.

## Pull requests

The example has no pull-request trigger. The hourly sweep reads every open pull request, so the
dashboard and the configuration report arrive within the hour of a push, not on it.

To act on a pull request as it changes, add the trigger to the workflow's `on:` block:

```yaml
  # zizmor: ignore[dangerous-triggers] no checkout: the Action reads the configuration through the API
  pull_request_target:
    types: [opened, synchronize, reopened, ready_for_review, converted_to_draft, closed, labeled, unlabeled]
```

On a public repository GitHub
[refuses that event by default](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target).
Allow it first, or every pull-request run ends as a startup failure: under **Settings → Actions →
Policies**, for the repository or its organization, add a policy that allows `pull_request_target`
for `.github/workflows/sdk-automations.yml`. A private or internal repository needs no policy.
Either way the sweep still handles every pull request, and says in its job summary when it finds
the runs refused.

## Arming writes

Two gates stand between a run and a write: the configuration's `mode`, and the Action's
`arm-writes` input. The example ships with `arm-writes: "false"`. Until it is `"true"`, a
configuration that says `active` is decided as `dry-run` — the file's mode and every block's own
`mode` alike — and the job summary says so. The pull request that changes it to `"true"` is the
approval. Make it after you have read the dry-run records and are content with what they show.
`arm-writes` is the workflow's gate and covers the whole file; which capabilities write is the
configuration's to say, one block at a time
([`capabilities.<name>.mode`](configuration.md#capabilitiesnamemode)).

The editor schema is served from the default branch, so it can accept a key the release you pin
does not read yet. A block's own `mode` is one: `v0.1.0` refuses it as `unknownKey`, and the first
release after it reads it.

## The sweep's place in a long list

One run's token reaches only so many items, so in a large repository the hourly sweep can stop
before the end of its list. The example carries where it stopped, in `sdk-automations-cursor.json`,
to the next scheduled run, which continues from there; the run that reaches the end starts the next
pass from the first item again. Each scheduled run uploads the file as an artifact, kept a week, and
the next one downloads it from the latest scheduled run of the same workflow, which is why the
example grants `actions: read`. Only that run can upload its own artifacts. A cache would not do:
any run on the default branch, of any workflow in the repository, can write a cache entry, and
restoring one can overwrite files the job runs next. Without the steps, or with no previous artifact,
every sweep starts from the first item, and items numbered past what one run reaches are never swept.
A cursor the run cannot read is reported as a warning and the sweep starts over; a cursor the run
cannot write fails the run.

## Going active with a backlog

The first active sweep acts on everything already open, not only on what arrives next: the
dashboard comments on and labels every open pull request, defining any label the repository lacks
at the spelling in force, the configuration report lands on every open pull request that changes
`sdk-automations.yml`, and the inactivity ladders start on every stale assignment and every
reapable pull request at once.

## Rolling back

The major tag moves forward only. To go back, pin the previous release's SHA, which the
[Releases page](https://github.com/hiero-hackers/sdk-automations/releases) lists, in place of the
tag. From v0.1.2 on it is the head of that release's own `release/<tag>` branch, which stays after
the major moves on. Re-running a release's workflow commits a fresh bundle there, and the Releases
page then names the new SHA.

## Another token

The default token is the workflow's own, and the run recognises its earlier comments as the
runner's. If you pass an App's installation token as `token`, set `bot-login` to that App's
`<slug>[bot]` and `app-id` to its id, or the run will not know its own comments and will post a
fresh one each time. A personal token is not supported: its comments read as a person's.

The default identity is shared. Every workflow in the repository that comments with `GITHUB_TOKEN`
comments as `github-actions[bot]`. The item's budget of three new comments a day counts only
comments that open with this run's marker, so their comments do not spend it. One that opens with
the marker is still taken for the run's own: the run may rewrite it, or read it back as a warning.
That needs a workflow that starts a comment with text someone else chose. A dedicated App's token,
with `app-id` and `bot-login` set as above, gives the run an identity of its own.

## Another GitHub host

The run reads and writes at the API origin the runner names in `GITHUB_API_URL`, so GitHub
Enterprise Cloud needs nothing set. GitHub Enterprise Server serves its API under a path, which the
run refuses before it reads anything.

## Turning it off

Use **Disable workflow** on the workflow's page in the Actions tab, or delete the workflow file.
Either stops every run at once; nothing else needs undoing.

## Reading a run

Each run writes a job summary that lists every item it decided, the decisions and effects for each,
and their codes. [Troubleshooting](troubleshooting.md) explains every code. If an exemption prevented a reminder,
release or closure, **Left alone by an exemption** shows the item and the rule that applied. A run that fails
names the event that failed, and the job turns red. GitHub emails a scheduled run's failure to
whoever last edited the workflow file, so that person should be someone who will read it.

GitHub switches off `schedule` workflows in a public repository with no activity for 60 days. The
hourly sweep then stops without a failed run, and that is when it matters most: the inactivity
reminders are for work nobody is touching. Nothing documented keeps a workflow enabled, so the
Action offers no keep-alive. Check it instead, for example from a monthly reminder:
`gh api repos/<owner>/<repo>/actions/workflows/sdk-automations.yml --jq .state` answers
`disabled_inactivity` once it is off, and `gh workflow enable sdk-automations.yml -R <owner>/<repo>`,
or the Actions tab, turns it back on.
