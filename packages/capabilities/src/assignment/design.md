# assignment — let a contributor claim work, and release it again

Not built: phases 2b–4

## What the output looks like

Each person gets one comment per issue. When a claim changes, the Action updates that comment
and tells the contributor what they can do next (D253). The notice topic is the person's login.

Claim accepted, with the `unassign` block on:

> ✅ Hi @alice — you are assigned to this issue. Thank you for picking it up! If you need to step
> away, comment `/unassign`.

Claim accepted, with the `unassign` block off:

> ✅ Hi @alice — you are assigned to this issue. Thank you for picking it up!

Claim accepted, with `showProgress` on and the next tier not yet open to the claimer:

> ✅ Hi @alice — you are assigned to this issue. Thank you for picking it up! If you need to step
> away, comment `/unassign`. You have completed 0 of the 2 `skill: good first issue` issues that
> open the `skill: beginner` tier here.

The same, when this issue reaches the next tier's number:

> ✅ Hi @alice — you are assigned to this issue. Thank you for picking it up! If you need to step
> away, comment `/unassign`. You have completed 1 of the 2 `skill: good first issue` issues that
> open the `skill: beginner` tier here; completing this one opens it.

Claim accepted from someone with no completed issue here, with `newcomerWelcome` on and resources
set. A handle in a resource is printed with a zero-width space after the `@`, so the newcomer reads
who to ask and nobody but the claimer is notified:

> ✅ Hi @alice — you are assigned to this issue. Thank you for picking it up! If you need to step
> away, comment `/unassign`.
>
> Welcome — it looks like you are new here. These will help you get started:
>
> - README (configured link)
> - Contributing guide (configured link)
> - Ask for help on Discord (configured link)
> - Mentors: @​hiero-ledger/hiero-sdk-python-mentors

The same, with no resources set:

> ✅ Hi @alice — you are assigned to this issue. Thank you for picking it up! If you need to step
> away, comment `/unassign`.
>
> Welcome — it looks like you are new here.

Already claimed — each holder is named through `inert()`, a zero-width space after the `@`, so the
refusal pings nobody but the commenter:

> Hi @alice, this issue is already assigned to @​bob. Try again when it has no assignees.

Refused — the issue carries a `notClaimableWhen` meaning (two or more read `blocked` and
`awaitingTriage`):

> Hi @alice, this issue cannot be claimed while it is marked `blocked`. Try again when
> the team removes the restriction.

Refused at the gate — either refusal, when the issue carries `awaitingTriage`, ends with the next
step, because a refusal with no way forward is the one a contributor stops reading at:

> Hi @alice, this issue cannot be claimed while it is marked `awaitingTriage`. Try again
> after the team finishes triage.

Refused — the issue carries none of the `claimableOnlyWhen` meanings (two or more read `ready` or
`inProgress`):

> Hi @alice, only an issue marked `ready` can be claimed here. Try again once the team
> adds a required label.

Refused — at the cap, with the `unassign` block on:

> Hi @alice, you already have 2 open assignments, and this repository's limit is 2. Try again
> when you are below the limit. You can release an assignment with `/unassign`.

Refused — at the cap, with the `unassign` block off:

> Hi @alice, you already have 2 open assignments, and this repository's limit is 2. Try again
> when you are below the limit.

Refused by the skill gate — the tier, what opens it, how far along the commenter is, and the
hardest tier open to them now:

> Hi @alice, this issue is at the `skill: intermediate` tier, which opens here after 3 completed
> `skill: beginner` issues. You have completed 1 so far. Issues at the `skill: beginner` tier are
> open to you.

The same refusal with `linkOpenIssues` on — the last sentence links to the issues the commenter
can claim:

> Hi @alice, this issue is at the `skill: intermediate` tier, which opens here after 3 completed
> `skill: beginner` issues. You have completed 1 so far. You can claim one of the open, unassigned
> `skill: beginner` issues (a link to this repository's issue search).

Released, nobody else assigned, with the `autoAssign` block on:

> @alice claimed this issue and has since been unassigned at their request. You can request
> this issue again with `/assign` when it is open for claims.

Released, someone else still assigned or `autoAssign` off:

> @alice claimed this issue and has since been unassigned at their request.

A sentence names a command with `commandWord()` and the platform spells it as this repository
maps it (D254): mapped to `/release`, the first example reads "comment `/release`". A skill tier is
placed with `skillWord()` and printed as its label (D273), and a search with `openIssuesLink()`,
which the platform builds (D274). The view still carries mapped names only
(`packages/capabilities/authoring.md` §3.2), and a meaning is named, never its label.

## What the config looks like

An issue waiting for information cannot be claimed. The App always includes `needsInfo` in the deny list, including for suggested issues. Releasing an assignment remains possible.

Claim and release at the default cap:

```yaml
capabilities:
    assignment:
        enabled: true
        autoAssign:
            enabled: true
        unassign:
            enabled: true

mappings:
    commands:
        assign: "/assign"
        unassign: "/unassign"
```

Claim only issues marked ready, never a blocked or untriaged one, with blocked work left out of the
count:

```yaml
capabilities:
    assignment:
        enabled: true
        autoAssign:
            enabled: true
            claimableOnlyWhen: [ready] # any-of; empty = no additional requirement
            notClaimableWhen: [blocked, awaitingTriage] # deny wins over claimableOnlyWhen
            capIgnores: [blocked] # an assignment carrying one of these does not count
            maxOpen: 3 # 0 = uncapped
        unassign:
            enabled: true

mappings:
    labels:
        ready: "status: ready for dev"
        blocked: "status: blocked"
        awaitingTriage: "status: needs triage"
    commands:
        assign: "/assign"
        unassign: "/unassign"
```

Claim without a cap, and no self-release — a maintainer releases through GitHub's own control:

```yaml
capabilities:
    assignment:
        enabled: true
        autoAssign:
            enabled: true
            maxOpen: 0

mappings:
    commands:
        assign: "/assign"
```

Claim by skill tier — a tier opens after enough completed issues of the tier below:

```yaml
capabilities:
    assignment:
        enabled: true
        autoAssign:
            enabled: true
            skillGate:
                enabled: true
                beginner: 2 # completed goodFirstIssue issues that open a beginner issue
                intermediate: 3 # completed beginner issues
                advanced: 3 # completed intermediate issues; 0, the default, leaves a tier open
                linkOpenIssues: true # the refusal links to open, unassigned issues the commenter can claim
                showProgress: true # the confirmation says how far the claimer is from the next tier

mappings:
    skills:
        goodFirstIssue: "skill: good first issue"
        beginner: "skill: beginner"
        intermediate: "skill: intermediate"
        advanced: "skill: advanced"
    commands:
        assign: "/assign"
```

Welcome a newcomer, with the pages to open first and where to ask:

```yaml
capabilities:
    assignment:
        enabled: true
        autoAssign:
            enabled: true
            newcomerWelcome:
                enabled: true
                resources: # optional — one line each, listed in the order written
                    - "[README](https://github.com/hiero-ledger/hiero-sdk-python/blob/main/README.md)"
                    - "[Contributing guide](https://github.com/hiero-ledger/hiero-sdk-python/blob/main/CONTRIBUTING.md)"
                    - "[Ask for help on Discord](https://discord.gg/<invite>)"
                    - "Mentors: @hiero-ledger/hiero-sdk-python-mentors"

mappings:
    commands:
        assign: "/assign"
```

A tier's number counts completions at the nearest mapped tier below it, so a tier with none mapped
below is open. A completion is an issue in this repository that closed as completed with the
commenter assigned, counted once, at the hardest tier it carries (D272). One completion at the
issue's tier or above opens it whatever the number. An issue with no skill label is not gated, and
one with two is the harder tier's.

`linkOpenIssues` searches this repository's issues for the open, unassigned ones carrying the open
tier's label, any `claimableOnlyWhen` label and no `notClaimableWhen` label (D274). No issue is
read. A name with no label a search can hold leaves the sentence unlinked.

`showProgress` adds to the claim confirmation the gate's own measure of the nearest mapped tier
above the issue's (D275). It adds nothing where that tier asks for no number or is already open to
the claimer. The confirmation is not rewritten when a later issue completes.

`newcomerWelcome` adds a welcome to the confirmation of a claimer with no completion in this
repository, skill-labelled or not (D277). No number sets it. A resource is the maintainer's own
line, printed as written: a bare address, a titled link, a chat invite, a name. Quote a line that
opens with `[` or `@`, which YAML reads as its own. An `@` in a line never notifies. An entry that
is not one line of text is rejected with the file. The confirmation is not rewritten when the
newcomer's first issue completes.

A command counts only as the first word of a line, outside a code block — fenced, or indented four
spaces or a tab — in a newly created comment. The cap counts open issues in this repository the commenter is assigned to (D57).

## How it works

A contributor claims an issue with this repository's assign command and releases their own claim
with its unassign command. A team member never needs either: GitHub's assignee control is their
ungated path, and the capability never counter-writes what a person did there. No role is read, so
a maintainer who types the command is gated like anyone.

The command speaks for whoever typed it — `facts.command.by`, never the delivery's sender — and a
bot's command does nothing. The guards run in this order:

```mermaid
flowchart TD
    C["a new comment"] --> G{"an enabled block's command word unmapped, or skillGate on with no tier mapped?"}
    G -->|yes| S0["operator skip: settings unusable"]
    G -->|no| K{"which command?"}
    K -->|"none, or another"| N0["nothing"]
    K -->|assign| A0{"autoAssign on, and the commenter a person?"}
    A0 -->|no| N1["nothing"]
    A0 -->|yes| H{"who holds the issue?"}
    H -->|"the commenter"| S1["operator skip: already holds it"]
    H -->|"someone else"| R1["notice: already claimed"]
    H -->|nobody| D{"carries a notClaimableWhen meaning?"}
    D -->|yes| R2["notice: cannot be claimed while marked"]
    D -->|no| Q{"claimableOnlyWhen set, and none of it carried?"}
    Q -->|yes| R3["notice: only an issue marked"]
    Q -->|no| T{"skillGate on, and the issue's tier asks for a number?"}
    T -->|no| M{"maxOpen is 0?"}
    T -->|yes| V{"a completion at the tier or above, or enough at the tier below?"}
    V -->|no| R5["notice: the tier is not open yet"]
    V -->|yes| M
    M -->|yes| W["assign, and notice: claimed"]
    M -->|no| P{"open assignments outside capIgnores at maxOpen?"}
    P -->|yes| R4["notice: at the cap"]
    P -->|no| W
    K -->|unassign| U0{"unassign on, and the commenter a person?"}
    U0 -->|no| N2["nothing"]
    U0 -->|yes| U1{"does the commenter hold the issue?"}
    U1 -->|no| S2["operator skip: nothing of theirs to release"]
    U1 -->|yes| W2["unassign the commenter, and notice: released"]
```

Each refusal posts a notice and claims nothing absent. A claim is one `assign` carrying its notice,
and a release one `unassign` carrying its own: the platform posts the notice after the act, and only
once the issue's assignees read back with the act done. GitHub answers `201` for a login it silently
declined to assign (6.16), so a declined claim ends `postconditionUnconfirmed` and is never
announced. The assign claims every `notClaimableWhen` meaning absent, so a deny label added before
the write lands stops it, and its notice with it. A
`maxOpen` of 0 never asks for the commenter's open assignments, and the gate asks for their
completions only where the issue's tier asks for a number. A resolver nobody could answer — who
is a bot, who holds the issue, what the commenter completed, how many they hold — ends the evaluation in an operator
skip: nothing is assigned, nothing is released, and the commenter sees no comment.

`showProgress` is no guard. It asks for completions last, for a claim every guard passed, and only
where the gate has not read them already. Unanswered there, the line is dropped and the claim
stands.

`newcomerWelcome` is no guard either, and shares that one read: the gate's answer where the gate
asked, otherwise completions asked last. No completion is a newcomer. An unanswered read is not, and
the claim stands. A hand assignment gets no confirmation, so it carries no welcome. The welcome is
not a capability of its own because a run's own writes start no run (D228): a claim would reach it
only on the sweep.

There is no `requiredMappings`: a command word has no default spelling, so requiring one would
refuse every file that enables the capability before it mapped a word, and a block that is off
needs no word at all. Instead, while an enabled block's word is unmapped, every comment on every
issue produces an operator skip naming the dotted path —
`capabilities.assignment.autoAssign.enabled: the assign command needs mappings.commands.assign, and
this repository has not mapped it`. The file parses, so that skip is the only way the
misconfiguration surfaces. `skillGate` on with no tier under `mappings.skills` skips the same way,
naming `capabilities.assignment.autoAssign.skillGate.enabled`.

**The assignee list is not a claimed fact.** Two contributors whose evaluations both read no holder
both assign: no `ClaimedFacts` field carries assignees, and nothing re-reads them at apply time.
Closing that is a fact-shape change — an assignee claim, and the apply-time read that checks it.

| Declaration | Value |
|---|---|
| `triggers` | `issue_comment` |
| `facts` / `needs` | `issue`, needing `command` and `skills` — only the `issue_comment` producer reads `command`, and the sweep answers it unreadable |
| `resolvers` | `isAutomationActor` · `assigneesOf` · `openAssignments` · `completedAssignments` |
| `intents` | `postManagedComment` · `assign` · `unassign` |
| `requiredMappings` | none — each enabled block demands its command word through the guard above |
| Permissions | repository: `issues:read`, `issues:write` · organization: none |
| Platform needs | durableState: none · crossItemCoordination: the cap counts across open issues, read through `openAssignments`, and the gate across closed ones, through `completedAssignments` · externalDelivery: none |

| Phase | Ships | Needs first |
|---|---|---|
| 1 | the assign and unassign commands, claimability meanings, `maxOpen` and `capIgnores` | built |
| 2a | the skill gate: a tier opens after enough completions of the tier below | built |
| 2b | a tier's own `maxOpen`, a support team cc'd on a claim · `maxPerDay` · `minAccountAge` · `reclaimCooldown` | the `principal` settings constructor · recent-claim times and App-release events (timeline reads, or the durable-state candidate) · account age on the actor |
| 3 | position pairing — a claim writes `inProgress`, a release writes `ready`, when those meanings are mapped | the two-write recovery record; the `ready`-ownership conversation with triageQueue |
| 4 | next-issue recommendation on merge — designed as its own capability, `merged.md` | demand evidence first; unranked |
| 5 | the newcomer's welcome on the claim confirmation, with the repository's resources | built |

## Verified by

Each built row names the test that proves it, as file › title; `·` separates two tests.

| Scenario | Proves | Test |
|---|---|---|
| `/assign` on an open, claimable issue | assigned, one claim notice | `capability.test.ts` › `/assign` on an open, claimable issue |
| `/assign` on an issue without the `claimableOnlyWhen` meaning | refused with the meaning named; the count is never asked | `capability.test.ts` › `/assign` on an issue without the `claimableOnlyWhen` meaning |
| `claimableOnlyWhen` names two meanings, the issue carries one | assigned — any-of | `capability.test.ts` › `claimableOnlyWhen` is any-of: one listed meaning is enough |
| At the cap, but one assignment sits in `needsReview` | the claim succeeds — `capIgnores` skipped it | `capability.test.ts` › At the cap, but one assignment sits in `needsReview` |
| Assigned to a `blocked` issue, `blocked` in `capIgnores` | does not count toward the cap; remove it from the set and it does — the meaning-set decides | `capability.test.ts` › Assigned to a `blocked` issue, `blocked` in `capIgnores` |
| Maintainer natively assigns someone past the cap | it counts; their next `/assign` is refused — native bypasses the gates, never the arithmetic | `capability.test.ts` › Maintainer natively assigns someone past the cap |
| Skill or block label added after a claim | nothing — an `issues` delivery issues no command and asks nothing, so gates run at claim time and this capability never releases | `engine-matrix.test.ts` › asks and does nothing on an `issues` delivery: a label or an assignee changed by hand |
| Issue carrying both `ready` and `blocked` | not claimable — deny wins; the assign, which carries its notice, claims `blocked` absent | `capability.test.ts` › Issue carrying both `ready` and `blocked` |
| Issue carrying a `notClaimableWhen` meaning and none of `claimableOnlyWhen` | the deny notice, never the not-yet one — deny is asked first | `capability.test.ts` › denies before it asks for a required meaning |
| Issue carrying two `notClaimableWhen` meanings | both named — `blocked` and `awaitingTriage` | `capability.test.ts` › names two denying meanings as `a` and `b` |
| Refused while the issue carries `awaitingTriage` | the notice ends with the next step, on either refusal; no other refusal carries it | `capability.test.ts` › tells a commenter refused at the gate what comes next, on either refusal |
| Every refusal, with `notClaimableWhen` set | claims nothing absent; only the assign claims the deny set | `capability.test.ts` › claims nothing absent on any refusal, and the deny set on a claim |
| Second `/assign` by the same person | an operator skip, no second comment — they already hold it | `capability.test.ts` › Second `/assign` by the same person |
| A second contributor's `/assign` after the first claim landed | the already-claimed notice, the holder named and not pinged | `capability.test.ts` › A second contributor's `/assign` after the first claim landed |
| `/assign` on a held issue that is no longer claimable | the commenter's own: an operator skip; someone else's: the already-claimed notice — holders are asked before claimability | `capability.test.ts` › tells nobody when the commenter already holds it · tells the commenter it is already claimed when someone else holds it |
| `/assign` by a bot | nothing, and only `isAutomationActor` is asked | `capability.test.ts` › `/assign` by a bot |
| `/assign` in a PR comment | nothing — the delivery is malformed, `commentUnreadable`, so no record reaches a capability | `issue-comment.test.ts` › a comment on a pull request is consumed and unreadable, not ignored |
| A count or holder list nobody could answer | an operator skip, never an assignment (unknown ≠ under the cap) | `capability.test.ts` › A count or holder list nobody could answer · assigns nobody when the holders cannot be read |
| `maxOpen: 0` | assigned past any number held, and `openAssignments` never asked | `capability.test.ts` › asks no count when the cap is 0, and assigns past any number held |
| Maintainer assigns via the UI over every gate | untouched — the `issues` delivery issues no command, so nothing counter-writes | `engine-matrix.test.ts` › asks and does nothing on an `issues` delivery: a label or an assignee changed by hand |
| A claim GitHub takes | assigned, read back on the issue's assignees, and only then the notice | `apply.test.ts` › assigns, proves it on the list, and only then posts the notice the assign carries |
| A claim GitHub declines while answering `201` | `postconditionUnconfirmed`; the notice is never posted (6.16) | `apply.test.ts` › never announces an assign GitHub declined while answering 201 (6.16) |
| A refusal, then a claim, by one person | one comment, rewritten — the claim's notice carries the refusal's identity | `engine-matrix.test.ts` › rewrites one comment per person: a refusal and the claim after it share an identity |
| A release | one named login off, through the release endpoint, read back gone, then the notice | `apply.test.ts` › releases one login through the release endpoint, proves it gone, then posts the notice |
| A release the issue still shows | never announced | `apply.test.ts` › never announces a release the list still shows |
| `/unassign` by a non-assignee | an operator skip, nothing released | `capability.test.ts` › `/unassign` by a non-assignee |
| `/unassign` naming someone else | only the commenter's own claim ever releases — self-only is definitional; reaping stays inactivity's own `unassign` (P3) | `capability.test.ts` › `/unassign` naming someone else |
| A maintainer types `/assign` at the cap | refused like anyone — no role exemptions exist; the sidebar is their ungated path | `capability.test.ts` › A maintainer types `/assign` at the cap |
| An edit adds `/assign` to an old comment | never executed — only a created comment issues a command | `issue-comment.test.ts` › an edited or deleted comment is read, and issues nothing |
| `/assign` in a code block, fenced or indented, or quoted | never executed — only the first word of a line outside code counts | `commands.test.ts` › reads nothing inside %s · reads nothing on a line indented by %s, which is code · refuses a command that is not a line's first token |
| Contributor with open assignments in a sibling repo | uncounted — the count is asked by login alone, and lists this repository's issues only (D57) | `capability.test.ts` › Contributor with open assignments in a sibling repo · `item-resolvers.test.ts` › answers each open assignment with the meanings its labels projected to |
| Released by inactivity, then `/assign` again | a fresh claim — only who holds the issue now is read, and assignment decides alongside inactivity exactly as alone | `capability.test.ts` › `/assign` on an open, claimable issue · `engine-matrix.test.ts` › each capability's decision is identical no matter which others are enabled |
| `autoAssign` or `unassign` off | its command does nothing and asks nothing | `capability.test.ts` › does nothing, and asks nothing, while autoAssign is off · does nothing, and asks nothing, while unassign is off |
| An enabled block's command word unmapped | every comment is an operator skip naming the dotted path, one issuing no command too, whichever word is missing; a block that is off demands nothing | `capability.test.ts` › skips with the dotted path when an enabled block's word is unmapped · skips every comment while a word is unmapped, one that issues nothing too · catches an unmapped assign word as well as an unmapped unassign one · demands no word of a block that is switched off |
| At the cap with the `unassign` block off | the contributor can retry once below the limit | `capability.test.ts` › tells a capped commenter with no release command what frees a claim |
| A release, `autoAssign` on or off | only suggest another claim when enabled and no other assignees remain | `capability.test.ts` › offers the claim back after a release only where claims are on |
| A login spelt in another case | the same person — holders are compared case-insensitively | `capability.test.ts` › reads a login the same whatever its case |
| A claim without `issues:write` | the assign refused `permissionMissing` (rule 2); nothing is approved, so nothing is written | `engine-matrix.test.ts` › refuses the claim permissionMissing without issues:write, and approves nothing |
| A claim under `mode: dry-run` | the assign, notice and all, recorded as `wouldApply`; nothing is approved, so nothing is written | `engine-matrix.test.ts` › records a dry-run claim as wouldApply, and writes nothing |
| `/assign` on an issue above the commenter's tier | refused with the tier, the number and the count named, and the cap never asked; with enough completions of the tier below, assigned | `capability.test.ts` › `/assign` on an issue above the commenter's tier |
| A completion at the issue's tier or above | opens the tier whatever the count below | `capability.test.ts` › A completion at the issue's tier or above |
| Skill-unlabelled issue | caps apply, the gate does not, and completions are never asked | `capability.test.ts` › Skill-unlabelled issue |
| The easiest mapped tier, or a tier with no number | open, and completions never asked | `capability.test.ts` › asks nothing at the easiest mapped tier, or at a tier with no number |
| An issue carrying two skill labels | the harder tier governs, in either order | `capability.test.ts` › An issue carrying two skill labels |
| A completed issue carrying two skill labels | counted once, at the harder tier | `capability.test.ts` › counts a completed issue carrying two skill labels at the harder tier |
| The tier below is unmapped | the nearest mapped tier below is counted | `capability.test.ts` › counts the nearest mapped tier below when the one between is unmapped |
| Refused at the gate with nothing completed | the notice names the hardest tier open to the commenter, not only the one below | `capability.test.ts` › names the hardest tier open to the commenter, not only the one below |
| A tier the notice names | printed as the repository's label; an unmapped tier, or a label a code span cannot hold, keeps its name (D273) | `managed.test.ts` › spellSkills |
| `linkOpenIssues` on | the refusal's last sentence places a search for the open tier, by the block's own claimability; off, no link is placed | `capability.test.ts` › links the tier open to the commenter while linkOpenIssues is on |
| The link the platform builds | open, unassigned, the tier's label, any-of in one qualifier, each excluded label; a name with no searchable label leaves the text unlinked (D274) | `managed.test.ts` › linkIssues |
| An accepted claim, `showProgress` on | the confirmation ends with the completions, the number and both tiers; completions are asked last, after the cap | `capability.test.ts` › says how far along the next tier is on an accepted claim |
| This issue reaches the next tier's number | the line ends "completing this one opens it"; one short of the number, it does not | `capability.test.ts` › says when this issue reaches the next tier's number |
| The next tier already open to the claimer | no line — by enough completions, or one at that tier or above | `capability.test.ts` › says nothing when the next tier is already open |
| No skill label, no mapped tier above, or a tier above with no number | no line, and completions are never asked | `capability.test.ts` › asks nothing where no tier above asks for a number |
| The tier above is unmapped | the nearest mapped tier above is measured | `capability.test.ts` › measures the nearest mapped tier above |
| A claim that passed the gate at a gated tier | the gate's read is reused — completions are asked once | `capability.test.ts` › reuses the gate's read at a gated tier |
| Completions unreadable where the gate asked nothing | assigned without the line, and no skip — the claim passed every guard already | `capability.test.ts` › keeps the claim when the count cannot be read |
| A refused claim, `showProgress` on | the refusal as it was, and completions never asked | `capability.test.ts` › never asks for a refused claim |
| `showProgress` off, or on under a gate that is off | the plain confirmation, and nothing asked | `capability.test.ts` › says nothing while showProgress or the gate is off |
| Completions nobody could read | an operator skip, never an assignment (unknown ≠ enough) | `capability.test.ts` › Completions nobody could read · `item-resolvers.test.ts` › gives up rather than answering a closed list longer than the walk |
| A blocked issue at a gated tier | the deny notice; completions are asked only of a claimable issue | `capability.test.ts` › asks for completions only once the issue is claimable |
| `skillGate` off, or on with no tier mapped | off: nothing gated, nothing asked; unmapped: every comment is an operator skip naming the dotted path | `capability.test.ts` › does nothing, and asks nothing, while skillGate is off · skips with the dotted path when the gate is on and no tier is mapped |
| Issue closed as not planned, or as a duplicate | not a completion (D272) | `item-resolvers.test.ts` › counts only an issue closed as completed |
| A maintainer assigns someone through GitHub, and the issue closes | it counts — the list reads who is assigned, never who assigned them; a sibling repository's never does (D57) | `item-resolvers.test.ts` › answers each completed assignment with the skill tiers its labels projected to |
| A pull request, or someone else's issue, in the closed list | dropped | `item-resolvers.test.ts` › drops a pull request and another person's issue, whatever reason they carry |
| A claimer with no completed issue here, `newcomerWelcome` on | the confirmation ends with the welcome; completions are asked last, after the cap | `capability.test.ts` › welcomes a claimer who has completed no issue here |
| Resources set | listed under the welcome, in the order written, each link as the maintainer wrote it | `capability.test.ts` › lists the resources under the welcome, in the order written, each link as written |
| A resource naming a person or a team | the handle is printed and notifies nobody but the claimer; an address or an email keeps its `@` | `capability.test.ts` › prints a handle a resource names, and notifies nobody but the claimer · `facts.test.ts` › breaks a mention wherever GitHub would read one · leaves an @ inside an address alone, so the address still resolves |
| A claimer with a completed issue, skill-labelled or not | the confirmation as it was — one completion is enough | `capability.test.ts` › says nothing to a claimer with a completed issue, skill-labelled or not |
| `showProgress` and the welcome on one claim | both told, and completions asked once | `capability.test.ts` › asks once for the progress line and the welcome together |
| A claim that passed the gate, the welcome on | the gate's read is reused; nobody who passed a gated tier is new | `capability.test.ts` › reuses the gate's read at a gated tier, where nobody is new |
| Completions unreadable, the welcome on | assigned with no welcome, and no skip — unknown is never "new" | `capability.test.ts` › keeps the claim, with no welcome, when completions cannot be read |
| A refused claim, the welcome on | the refusal as it was, and completions never asked | `capability.test.ts` › never asks for a refused claim, and welcomes nobody it refuses |
| `newcomerWelcome` off, or absent | the plain confirmation, and nothing asked for it | `capability.test.ts` › says nothing, and asks nothing, while newcomerWelcome is off |
| A resource that is a number, a list or two lines | rejected with the file, at its own path | `settings.test.ts` › reports every entry that is not one line of text at its own dotted path |
| A maintainer assigns a newcomer through GitHub | no welcome — the `issues` delivery issues no command, and there is no confirmation to carry one | `engine-matrix.test.ts` › asks and does nothing on an `issues` delivery: a label or an assignee changed by hand |
| At a tier's `maxOpen`, under the default cap (phase 2) | refused — the tier override governs | not built |
| `/unassign` then `/assign` the same day (phase 2) | `maxPerDay` counts the earlier claim; releasing is not a refund | not built |
| `/assign` from a 2-day-old account, `minAccountAge: 7d` (phase 2) | refused, naming the age rule | not built |
| Reaped for inactivity, `/assign` the same issue next day (phase 2) | refused for `reclaimCooldown` — a different issue claims fine | not built |
| Claim at a tier with `supportTeam` (phase 2) | the claim notice cc's the team — one comment, no roster, no rotation | not built |
