/**
 * prDashboard — one dashboard comment telling a contributor what stops their
 * pull request being ready to review and whose move it is (`design.md`), and the
 * position its verdict earns. The rows are `rows.ts`, the judgements `checks.ts`
 * and `verdict.ts`, the words `messages.ts`.
 */

import {
    lastTouched,
    moveTo,
    type Capability,
    type IntentFor,
} from "@hiero-hackers/automation-core/author";
import { determined } from "./checks.ts";
import {
    prDashboardDeclaration,
    type Platform,
    type PrDashboardDeclaration,
} from "./declaration.ts";
import { dashboard } from "./messages.ts";
import { anyEnabled, rowsFor, type Commits } from "./rows.ts";
import {
    moveFor,
    reviewOf,
    VERDICT_POSITIONS,
    verdictFor,
    type Review,
    type Verdict,
    type VerdictPosition,
} from "./verdict.ts";

export { prDashboardDeclaration, type PrDashboardDeclaration } from "./declaration.ts";

type Facts = Parameters<Capability<PrDashboardDeclaration>["evaluate"]>[0];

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

export const prDashboard: Capability<PrDashboardDeclaration> = {
    declaration: prDashboardDeclaration,

    async evaluate(facts, config, platform) {
        const { checks } = config.settings;
        if (!anyEnabled(checks)) return [];
        // The dashboard speaks to a person: a bot can neither sign off nor take an assignment.
        if (await platform.ask("isAutomationActor", { login: facts.author })) return [];
        const commits = await platform.resolve("commitAttestations", { item: facts.item });
        const rows = await rowsFor(checks, commits, facts.item, facts.author, platform);
        if (!rows.some(determined)) {
            return platform.skip(
                "Skipped: no enabled check could run.",
                ...rows.map((row) => `${row.check}: ${row.outcome}`),
            );
        }
        const review = await reviewFor(facts, commits, platform);
        const verdict = verdictFor(rows, review, facts.readiness.draft, positionOf(facts));
        const touchedAt = touchOf(facts, commits, platform);
        const report = platform.intent({
            operation: "postManagedComment",
            desired: { kind: "summary", body: dashboard(facts.author, rows, verdict, review) },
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
        return label === null ? [report] : [report, label];
    },
};
