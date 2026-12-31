/**
 * prDashboard — one dashboard comment telling a contributor what stops their
 * pull request being ready to review and whose move it is (`design.md`), the
 * position its verdict earns, the reviewers' reminder and the author's record. The rows are `rows.ts`,
 * the judgements `checks.ts`, `verdict.ts` and `reminder.ts`, the words `messages.ts`.
 */

import {
    isConflicted,
    isPaused,
    lasting,
    lastTouched,
    moveTo,
    reviewersClock,
    tallyCompletions,
    type Capability,
    type CapabilityView,
    type IntentFor,
} from "@hiero-hackers/automation-core/author";
import { determined } from "./checks.ts";
import {
    prDashboardDeclaration,
    type Platform,
    type PrDashboardDeclaration,
} from "./declaration.ts";
import { dashboard, reviewReminder, type AuthorRecord } from "./messages.ts";
import { windowAt } from "./reminder.ts";
import { anyEnabled, rowsFor, type Commits } from "./rows.ts";
import {
    moveFor,
    newestCommitAt,
    reviewOf,
    VERDICT_POSITIONS,
    verdictFor,
    type Review,
    type Verdict,
    type VerdictPosition,
} from "./verdict.ts";

export { prDashboardDeclaration, type PrDashboardDeclaration } from "./declaration.ts";

type Facts = Parameters<Capability<PrDashboardDeclaration>["evaluate"]>[0];
type View = CapabilityView<PrDashboardDeclaration>;

const isVerdictPosition = (name: string): name is VerdictPosition =>
    (VERDICT_POSITIONS as readonly string[]).includes(name);

/**
 * When its author last touched the pull request: its opening or its newest commit (D255).
 * Unread commits leave the opening alone, which only ever dates it earlier.
 */
function touchOf(facts: Facts, commits: Commits, platform: Platform): Date {
    const { openedAt } = facts.readiness;
    if (commits.ok) return lastTouched(openedAt, commits.value);
    platform.explain({
        capability: prDashboardDeclaration.name,
        summary: "Dated the pull request from its opening: its commits could not be read.",
        detail: [`resolver reason: ${commits.reason}`, commits.detail],
    });
    return openedAt;
}

/** The review's state, with the reason on the operator surface when the reviews could not be read. */
async function reviewFor(facts: Facts, commits: Commits, platform: Platform): Promise<Review> {
    const requested = await platform.resolve("changesRequested", { item: facts.item });
    if (!requested.ok) {
        platform.explain({
            capability: prDashboardDeclaration.name,
            summary: "The review could not be read: a resolver could not answer.",
            detail: [`resolver reason: ${requested.reason}`, requested.detail],
        });
    }
    return reviewOf(requested, commits);
}

/** The position the pull request holds now; a conflicted one is no position to move from. */
const positionOf = (facts: Facts): string | null =>
    facts.position.kind === "position" ? facts.position.state.meaning : null;

/** The label the verdict earns, when the repository listed it and the map draws the edge. */
function labelIntent(
    verdict: Verdict,
    facts: Facts,
    applyLabels: readonly string[],
    touchedAt: Date,
    platform: Platform,
): IntentFor<PrDashboardDeclaration> | null {
    for (const name of applyLabels.filter((listed) => !isVerdictPosition(listed))) {
        platform.explain({
            capability: prDashboardDeclaration.name,
            summary: `applyLabels names ${name}, a position prDashboard never sets.`,
            detail: [`it sets ${VERDICT_POSITIONS.join(" and ")} only`],
        });
    }
    const move = moveFor(verdict, positionOf(facts));
    if (move === null || !applyLabels.includes(move.meaning)) return null;
    const target = move.meaning;
    if (moveTo(facts, target) === null) {
        // Already there, off the map, or a conflicted position: the engine would refuse, so nothing is asked.
        platform.explain({
            capability: prDashboardDeclaration.name,
            summary: `Left the position alone: no edge on the workflow map moves this pull request to ${target}.`,
            detail: [],
        });
        return null;
    }
    const why =
        verdict === "changesRequested" ? "a reviewer's change request" : "the checks' verdict";
    return platform.intent({
        operation: "applyMappedLabel",
        desired: move,
        cause: "pullRequestChecked",
        touchedAt,
        explain: `Set the position to ${target} from ${why}.`,
    });
}

/** No reminder: a wait nobody could read is never a quiet one (D51). */
function unreadWait(platform: Platform, answer: { reason: string; detail: string }): null {
    platform.explain({
        capability: prDashboardDeclaration.name,
        summary: "Reminded nobody: the reviewers' wait could not be read.",
        detail: [`resolver reason: ${answer.reason}`, answer.detail],
    });
    return null;
}

/** The reviewers' reminder for the window their wait has reached, or `null` where none is due (D278). */
async function reminderFor(
    verdict: Verdict,
    facts: Facts,
    commits: Commits,
    view: View,
    platform: Platform,
): Promise<IntentFor<PrDashboardDeclaration> | null> {
    const remind = view.settings.remindReviewers;
    if (!remind.enabled || verdict !== "awaitingReview") return null;
    // A human said wait, or the wait is the author's: never on two clocks.
    if (isConflicted(facts) || isPaused(facts) || positionOf(facts) === "needsRevision") {
        return null;
    }

    if (!commits.ok) return unreadWait(platform, commits);
    // Asked last: a pull request waiting on its author never pays for the read.
    const activity = await platform.resolve("reviewActivity", { item: facts.item });
    if (!activity.ok) return unreadWait(platform, activity);

    const clock = reviewersClock(
        {
            author: facts.author,
            openedAt: facts.readiness.openedAt,
            lastCommitAt: newestCommitAt(commits.value),
            activity: activity.value,
        },
        facts.observedAt,
        view.since,
    );
    const due = windowAt(clock, remind.remindEvery);
    if (due === null) return null;

    const author = facts.author.toLowerCase();
    const notify = remind.notify.filter((login) => login !== author);
    return platform.intent({
        operation: "postManagedComment",
        desired: {
            kind: "notice",
            // The window's opening, never an ordinal: a restarted clock would repeat a count.
            topic: due.opensAt.toISOString(),
            body: reviewReminder(
                notify,
                due.waitedHours,
                clock.idleSince,
                anyEnabled(view.settings.checks),
            ),
        },
        cause: "pullRequestChecked",
        occasion: due.opensAt,
        explain: {
            summary: "Reminded the reviewers about a pull request waiting on them.",
            detail: [
                `quiet since ${clock.idleSince.toISOString()}`,
                `waited ${lasting(due.waitedHours)}`,
            ],
        },
    });
}

const NO_RECORD: AuthorRecord = { completed: null, pullRequests: null };

/** A count the record goes without: one nobody could read is never a zero (D51). */
function leftOut(
    platform: Platform,
    what: string,
    answer: { reason: string; detail: string },
): null {
    platform.explain({
        capability: prDashboardDeclaration.name,
        summary: `Left ${what} off the author's record: they could not be read.`,
        detail: [`resolver reason: ${answer.reason}`, answer.detail],
    });
    return null;
}

/** What the author has done here: the completed issues and, with `pullRequests` on, the two counts (D279, D280). */
async function recordOf(author: string, view: View, platform: Platform): Promise<AuthorRecord> {
    const { authorRecord } = view.settings;
    if (!authorRecord.enabled) return NO_RECORD;
    const closed = await platform.resolve("completedAssignments", { login: author });
    const completed = closed.ok
        ? tallyCompletions(closed.value)
        : leftOut(platform, "the completed issues", closed);
    if (!authorRecord.pullRequests) return { completed, pullRequests: null };

    const counts = await platform.resolve("contributionCounts", { login: author });
    return {
        completed,
        pullRequests: counts.ok
            ? counts.value
            : leftOut(platform, "the pull request counts", counts),
    };
}

export const prDashboard: Capability<PrDashboardDeclaration> = {
    declaration: prDashboardDeclaration,

    async evaluate(facts, config, platform) {
        const { checks, remindReviewers } = config.settings;
        const checking = anyEnabled(checks);
        if (!checking && !remindReviewers.enabled) return [];
        // The dashboard speaks to a person: a bot can neither sign off nor take an assignment.
        if (await platform.ask("isAutomationActor", { login: facts.author })) return [];
        const commits = await platform.resolve("commitAttestations", { item: facts.item });
        const rows = await rowsFor(checks, commits, facts.item, facts.author, platform);
        if (checking && !rows.some(determined)) {
            return platform.skip(
                "Skipped: no enabled check could run.",
                ...rows.map((row) => `${row.check}: ${row.outcome}`),
            );
        }
        const review = await reviewFor(facts, commits, platform);
        const verdict = verdictFor(rows, review, facts.readiness.draft, positionOf(facts));
        const reminder = await reminderFor(verdict, facts, commits, config, platform);
        const reminded = reminder === null ? [] : [reminder];
        // With no check enabled there is no dashboard to post and no verdict of the checks to label.
        if (!checking) return reminded;

        const touchedAt = touchOf(facts, commits, platform);
        const remindEvery = remindReviewers.enabled ? remindReviewers.remindEvery : null;
        const record = await recordOf(facts.author, config, platform);
        const report = platform.intent({
            operation: "postManagedComment",
            desired: {
                kind: "summary",
                body: dashboard(facts.author, rows, verdict, review, remindEvery, record),
            },
            cause: "pullRequestChecked",
            touchedAt,
            explain: {
                summary: "Reported the quality checks on this pull request.",
                detail: [
                    ...rows.map((row) => `${row.check}: ${row.outcome}`),
                    ...(review.state === "none" ? [] : [`review: ${review.state}`]),
                ],
            },
        });
        const label = labelIntent(verdict, facts, config.settings.applyLabels, touchedAt, platform);
        return [report, ...(label === null ? [] : [label]), ...reminded];
    },
};
