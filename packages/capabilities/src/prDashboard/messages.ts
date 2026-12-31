/** Everything prDashboard says to a contributor, and the words it says it in. */

import {
    lasting,
    mentions,
    skillWord,
    type Completions,
    type ContributionCounts,
} from "@hiero-hackers/automation-core/author";
import { type CheckName, type Row } from "./checks.ts";
import { type Review, type Verdict } from "./verdict.ts";

const TITLE: Readonly<Record<CheckName, string>> = {
    dcoSignoff: "DCO sign-off",
    gpgSignature: "GPG signature",
    mergeConflicts: "Merge conflicts",
    linkedIssues: "Issue link",
    assignedIssues: "Assignment",
};

const PASSED: Readonly<Record<CheckName, string>> = {
    dcoSignoff: "Every commit carries a sign-off.",
    gpgSignature: "Every commit has a verified signature.",
    mergeConflicts: "This branch merges cleanly.",
    linkedIssues: "Linked to",
    assignedIssues: "You are assigned to every linked issue.",
};

const FAILED: Readonly<Record<CheckName, string>> = {
    dcoSignoff: "These commits carry no `Signed-off-by` trailer:",
    gpgSignature: "These commits have no verified signature:",
    mergeConflicts: "This branch has conflicts with its base branch.",
    linkedIssues:
        "This pull request does not reference an issue. Adding a closing reference keeps the issue and the pull request in step.",
    assignedIssues: "You are not assigned to",
};

const UNDETERMINED: Readonly<Record<CheckName, string>> = {
    dcoSignoff: "The commits could not be read this time.",
    gpgSignature: "The commits could not be read this time.",
    mergeConflicts: "GitHub has not said yet whether this branch merges cleanly.",
    linkedIssues: "The linked issues could not be read this time.",
    assignedIssues: "The linked issues' assignees could not be read this time.",
};

const NOTHING_LINKED =
    "No issue is linked, so we cannot tell whether you are assigned to it. Link the issue this pull request closes to check assignment.";

const MARK = { pass: "✅", fail: "❌", undetermined: "⏳" } as const;

const HEADLINE: Readonly<Record<Exclude<Verdict, "undetermined">, string>> = {
    checksFailed:
        "**Waiting on you** — This repository requires all of these checks to pass before review.",
    readyToMerge: "**Ready to merge** — This pull request has been marked ready to merge.",
    changesRequested: "**Waiting on you** — A reviewer has requested changes.",
    draft: "**Draft** — Every check passes. Mark this pull request ready for review when you want a review.",
    awaitingReview: "**Waiting on reviewers** — Every check passes.",
};

const CHECK_UNDETERMINED =
    "**Still checking** — A check could not run this time. It runs again on the next update to this pull request.";
const REVIEW_UNREAD =
    "**Still checking** — The reviews could not be read this time. They are read again on the next update to this pull request.";

/** A failing row's account: commits one per line, issues inline, or the sentence alone. */
function failed(row: Row): string {
    switch (row.check) {
        case "dcoSignoff":
        case "gpgSignature":
            return `${FAILED[row.check]}\n${row.listed.join("\n")}`;
        case "assignedIssues":
            return row.listed.length === 0
                ? NOTHING_LINKED
                : `${FAILED.assignedIssues} ${row.listed.join(", ")}.`;
        default:
            return FAILED[row.check];
    }
}

/** The row's sentence, ending in the maintainer's guide when one is set; their own text, so not `inert`. */
function sentence(row: Row): string {
    switch (row.outcome) {
        case "pass":
            return row.check === "linkedIssues"
                ? `${PASSED.linkedIssues} ${row.listed.join(", ")}.`
                : PASSED[row.check];
        case "fail":
            return row.guide === null ? failed(row) : `${failed(row)}\nSee the guide: ${row.guide}`;
        case "undetermined":
            return UNDETERMINED[row.check];
    }
}

/** Whose move it is; an undetermined verdict names the checks first, else the reviews. */
function headline(verdict: Verdict, rows: readonly Row[], remindEvery: number | null): string {
    if (verdict === "awaitingReview" && remindEvery !== null) {
        return `${HEADLINE.awaitingReview} Reviewers are reminded every ${lasting(remindEvery)} it waits.`;
    }
    if (verdict !== "undetermined") return HEADLINE[verdict];
    return rows.every((row) => row.outcome === "pass") ? REVIEW_UNREAD : CHECK_UNDETERMINED;
}

const day = (at: Date): string => at.toISOString().slice(0, 10);

/** The review row, present only while a change request exists to report. */
function reviewRows(review: Review): string[] {
    switch (review.state) {
        case "standing":
            return [
                `💬 **Review** — Changes were requested on ${day(review.requestedAt)}. Push a commit that addresses them and this pull request goes back to the reviewers.`,
            ];
        case "answered":
            return [
                `💬 **Review** — Changes were requested on ${day(review.requestedAt)}, and commits have been pushed since. Re-request the review so the reviewer knows it is ready for another look.`,
            ];
        default:
            return [];
    }
}

/** What the dashboard says of its author's work here; a half that is off or unread is `null`. */
export interface AuthorRecord {
    readonly completed: Completions | null;
    readonly pullRequests: ContributionCounts | null;
}

const RECORD_TITLE = "📊 **Your contributions here**";

const pullRequests = (count: number): string =>
    `${String(count)} ${count === 1 ? "pull request" : "pull requests"}`;

/** The completed issues in one line: the total, then each tier easiest first, the unlabelled last. */
function completedLine({ total, tiers, unlabelled }: Completions): string {
    const all = `${String(total)} ${total === 1 ? "issue" : "issues"} completed`;
    const [first] = tiers;
    if (first === undefined) return all;
    if (tiers.length === 1 && unlabelled === 0) return `${all} at ${skillWord(first.tier)}`;
    const parts = tiers.map(({ tier, count }) => `${String(count)} at ${skillWord(tier)}`);
    if (unlabelled > 0) parts.push(`${String(unlabelled)} with no skill label`);
    return `${all}: ${parts.join(", ")}`;
}

/** The author's record, one bullet per count above zero; with none there is no paragraph (D279). */
function recordRows({ completed, pullRequests: counts }: AuthorRecord): string[] {
    const bullets: string[] = [];
    if (completed !== null && completed.total > 0) bullets.push(completedLine(completed));
    if (counts !== null && counts.merged > 0) bullets.push(`${pullRequests(counts.merged)} merged`);
    if (counts !== null && counts.reviewed > 0) {
        bullets.push(`${pullRequests(counts.reviewed)} by others reviewed`);
    }
    if (bullets.length === 0) return [];
    return [[RECORD_TITLE, ...bullets.map((bullet) => `- ${bullet}`)].join("\n")];
}

/**
 * The whole dashboard: a greeting, the headline, one paragraph per enabled check, the review row,
 * the author's record. `remindEvery` is the reviewers' reminder clock in hours, `null` while that
 * block is off.
 */
export function dashboard(
    author: string,
    rows: readonly Row[],
    verdict: Verdict,
    review: Review,
    remindEvery: number | null,
    record: AuthorRecord,
): string {
    const paragraphs = rows.map(
        (row) => `${MARK[row.outcome]} **${TITLE[row.check]}** — ${sentence(row)}`,
    );
    return [
        `Hey ${mentions([author])} 👋 Thanks for the PR!`,
        headline(verdict, rows, remindEvery),
        ...paragraphs,
        ...reviewRows(review),
        ...recordRows(record),
    ].join("\n\n");
}

/** The reviewers' reminder: who it names, the wait its window stands for, and what was last seen. */
export function reviewReminder(
    notify: readonly string[],
    waitedHours: number,
    quietSince: Date,
    checked: boolean,
): string {
    const opening = notify.length === 0 ? "👀 This" : `👀 ${mentions(notify)} — this`;
    const seen = `no review, review request or new commit since ${day(quietSince)}`;
    const account = checked
        ? `Every check passes, and there has been ${seen}.`
        : `There has been ${seen}.`;
    return `${opening} pull request has been waiting on reviewers for ${lasting(waitedHours)}. ${account}`;
}
