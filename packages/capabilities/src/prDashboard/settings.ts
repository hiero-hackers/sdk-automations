/**
 * The settings prDashboard reads beside its `enabled`: `design.md`'s `checks`
 * block — five checks, each off until a repository enables it — the positions
 * it may set, the reviewers' reminder, and the author's record.
 */

import {
    block,
    duration,
    flag,
    logins,
    meanings,
    section,
    spec,
    text,
} from "@hiero-hackers/automation-core/author";

/** Where a failing check sends the contributor; the maintainer's own text. */
const guide = (doc: string) => text({ optional: true, doc });

/** One day, in hours: a shorter cadence would name the same people hour after hour. */
const MIN_REMIND_EVERY = 24;

const COMMIT_GUIDE =
    "A page explaining how to sign commits, shown to the contributor when this check fails";

export const PR_DASHBOARD_SETTINGS = spec({
    checks: section(
        {
            dcoSignoff: block(
                { guide: guide(COMMIT_GUIDE) },
                { doc: "Say so when a commit carries no Signed-off-by trailer" },
            ),
            gpgSignature: block(
                { guide: guide(COMMIT_GUIDE) },
                { doc: "Say so when a commit has no verified signature" },
            ),
            mergeConflicts: block(
                {
                    guide: guide(
                        "A page explaining how to resolve merge conflicts, shown to the contributor when this check fails",
                    ),
                },
                { doc: "Say so when the branch does not merge cleanly" },
            ),
            linkedIssues: block(
                {
                    guide: guide(
                        "A page explaining how to link an issue, shown to the contributor when this check fails",
                    ),
                    assignedIssues: block(
                        {
                            guide: guide(
                                "A page explaining how to get assigned, shown to the contributor when this check fails",
                            ),
                        },
                        { doc: "Say so when the author is not assigned to every linked issue" },
                    ),
                },
                { doc: "Say so when a pull request references no issue" },
            ),
        },
        { doc: "The quality checks this repository runs — each one off until it is enabled" },
    ),
    applyLabels: meanings({
        doc: "The positions the dashboard may set: needsRevision on any failure or while a reviewer's change request stands, needsReview when every check passes on a pull request that is ready for review",
    }),
    remindReviewers: block(
        {
            remindEvery: duration({
                default: "14d",
                atLeast: MIN_REMIND_EVERY,
                doc: "How long a pull request waits on reviewers, with no review, review request or new commit, before each reminder",
            }),
            notify: logins({
                doc: "The people each reminder names; with none listed it names nobody",
            }),
        },
        { doc: "Remind reviewers, in a new comment, about a pull request that has waited on them" },
    ),
    authorRecord: block(
        {
            pullRequests: flag({
                default: false,
                doc: "Also count the pull requests the author has had merged here, and other people's they have reviewed",
            }),
        },
        { doc: "Tell the author, on the dashboard, how many issues they have completed here" },
    ),
});
