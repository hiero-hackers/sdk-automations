/**
 * Whose move a pull request is (`design.md`): the review's state, the verdict
 * row that holds, and the position it earns. Pure judgements; the words are `messages.ts`.
 */

import {
    changesOutstanding,
    type CommitAttestation,
    type ResolverAnswer,
} from "@hiero-hackers/automation-core/author";
import type { Row } from "./checks.ts";

/** The positions the dashboard's verdict may set, and no other. */
export const VERDICT_POSITIONS = ["needsRevision", "needsReview"] as const;

export type VerdictPosition = (typeof VERDICT_POSITIONS)[number];

/** A reviewer's change request as the dashboard reads it; `unread` is never `none` (D51). */
export type Review =
    | { readonly state: "none" | "unread" }
    | { readonly state: "standing" | "answered"; readonly requestedAt: Date };

/** The newest commit's date, or `null` for a pull request carrying none. */
export function newestCommitAt(commits: readonly CommitAttestation[]): Date | null {
    let newest: Date | null = null;
    for (const { committedAt } of commits) {
        if (newest === null || committedAt.getTime() > newest.getTime()) newest = committedAt;
    }
    return newest;
}

/** The review's state by the platform's rule (D241), from the two reads the dashboard made. */
export function reviewOf(
    requested: ResolverAnswer<Date | null>,
    commits: ResolverAnswer<readonly CommitAttestation[]>,
): Review {
    if (!requested.ok) return { state: "unread" };
    if (requested.value === null) return { state: "none" };
    // Without the commits nobody can say whether the request was answered.
    if (!commits.ok) return { state: "unread" };
    const standing = changesOutstanding({
        changesRequestedAt: requested.value,
        lastCommitAt: newestCommitAt(commits.value),
    });
    return { state: standing ? "standing" : "answered", requestedAt: requested.value };
}

/** The verdict rows of `design.md`, named by what holds. */
export type Verdict =
    | "checksFailed"
    | "readyToMerge"
    | "changesRequested"
    | "undetermined"
    | "draft"
    | "awaitingReview";

/** The first verdict row that holds; `current` is the position the pull request holds now. */
export function verdictFor(
    rows: readonly Row[],
    review: Review,
    draft: boolean,
    current: string | null,
): Verdict {
    if (rows.some((row) => row.outcome === "fail")) return "checksFailed";
    if (current === "readyToMerge") return "readyToMerge";
    if (review.state === "standing") return "changesRequested";
    if (review.state === "unread" || rows.some((row) => row.outcome !== "pass")) {
        return "undetermined";
    }
    return draft ? "draft" : "awaitingReview";
}

/** A position, and the cause where the verdict names one; without it the map chooses. */
export interface Move {
    readonly meaning: VerdictPosition;
    readonly cause?: "checksFailed" | "reviewRequestedChanges";
}

/** The move a verdict asks for, or `null` where it asks for none. */
export function moveFor(verdict: Verdict, current: string | null): Move | null {
    switch (verdict) {
        case "checksFailed":
            return { meaning: "needsRevision", cause: "checksFailed" };
        case "changesRequested":
            return { meaning: "needsRevision", cause: "reviewRequestedChanges" };
        case "awaitingReview":
            // Asked only from no position or `needsRevision`: elsewhere it is already past review's door.
            return current === null || current === "needsRevision"
                ? { meaning: "needsReview" }
                : null;
        default:
            return null;
    }
}
