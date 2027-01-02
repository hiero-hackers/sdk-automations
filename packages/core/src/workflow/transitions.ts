/**
 * Which moves are legal, as edge tables. The table is the answer;
 * `canTransition*` is how you ask. `design/reference.md` §6 is drawn from them.
 */

import type { IssueMeaning, PrMeaning } from "./positions.ts";
import type { IssueCause, PrCause, TransitionCause } from "./causes.ts";

export interface Edge<M, C extends TransitionCause> {
    readonly from: M | null;
    readonly to: M | null;
    readonly causes: readonly C[];
}

/**
 * The issue flow. No manual-entry edges: a label applied by hand is observed
 * reality to reconcile, not a transition anyone requests (D29).
 */
export const ISSUE_EDGES: readonly Edge<IssueMeaning, IssueCause>[] = [
    { from: null, to: "awaitingTriage", causes: ["intakeObserved"] },
    { from: "awaitingTriage", to: "ready", causes: ["triageCompleted"] },
    { from: "awaitingTriage", to: "needsInfo", causes: ["informationRequested"] },
    { from: "needsInfo", to: "ready", causes: ["triageCompleted"] },
    { from: "needsInfo", to: null, causes: ["humanClosed"] },
    { from: "ready", to: "inProgress", causes: ["contributorAssigned"] },
    {
        from: "inProgress",
        to: "ready",
        causes: ["lastContributorUnassigned", "reclaimCompleted"],
    },
    { from: "awaitingTriage", to: null, causes: ["humanClosed"] },
    { from: "ready", to: null, causes: ["humanClosed", "linkedMergeClosed"] },
    { from: "inProgress", to: null, causes: ["humanClosed", "linkedMergeClosed"] },
];

/** The pull-request flow. A cause names the CONSEQUENCE, not the trigger (D48). */
export const PR_EDGES: readonly Edge<PrMeaning, PrCause>[] = [
    { from: null, to: "needsReview", causes: ["checksPassed"] },
    { from: null, to: "needsRevision", causes: ["checksFailed", "reviewRequestedChanges"] },
    {
        from: "needsReview",
        to: "needsRevision",
        causes: ["checksFailed", "reviewRequestedChanges"],
    },
    { from: "needsRevision", to: "needsReview", causes: ["revisionResolved"] },
    { from: "needsReview", to: "readyToMerge", causes: ["reviewPolicySatisfied"] },
    { from: "readyToMerge", to: "needsReview", causes: ["approvalInvalidated"] },
    { from: "readyToMerge", to: "needsRevision", causes: ["checksFailed"] },
    { from: "needsReview", to: null, causes: ["humanClosed", "merged"] },
    { from: "needsRevision", to: null, causes: ["humanClosed", "merged"] },
    { from: "readyToMerge", to: null, causes: ["humanClosed", "merged"] },
];

/** A move somebody wants: from where, to where, and why. */
export interface TransitionRequest<M, C extends TransitionCause = TransitionCause> {
    readonly from: M | null;
    readonly to: M | null;
    readonly cause: C;
}

/**
 * Machine-readable refusal cause — telemetry and managed explanations branch
 * on `code`; `reason` is prose for humans only.
 */
export type TransitionRefusalCode =
    | "noSuchEdge"
    | "causeNotAccepted"
    | "itemClosed"
    | "itemBlocked"
    | "stalePrecondition"
    | "notClosed"
    | "mergedNotReopenable";

/** Allowed, or refused with a machine-readable cause. */
export type TransitionVerdict =
    | { readonly allowed: true }
    | {
          readonly allowed: false;
          readonly code: TransitionRefusalCode;
          readonly reason: string;
      };

function evaluate<M, C extends TransitionCause>(
    edges: readonly Edge<M, C>[],
    request: TransitionRequest<M, C>,
): TransitionVerdict {
    const edge = edges.find((e) => e.from === request.from && e.to === request.to);
    if (!edge) {
        return {
            allowed: false,
            code: "noSuchEdge",
            reason: `no edge ${String(request.from)} -> ${String(request.to)} in the profile`,
        };
    }
    if (!edge.causes.includes(request.cause)) {
        return {
            allowed: false,
            code: "causeNotAccepted",
            reason: `edge ${String(request.from)} -> ${String(request.to)} does not accept cause ${request.cause}`,
        };
    }
    return { allowed: true };
}

/** Can an issue move `from` → `to` for `cause`, per the profile? Pure. */
export function canTransitionIssue(
    request: TransitionRequest<IssueMeaning, IssueCause>,
): TransitionVerdict {
    return evaluate(ISSUE_EDGES, request);
}

/** Can a pull request move `from` → `to` for `cause`, per the profile? Pure. */
export function canTransitionPr(request: TransitionRequest<PrMeaning, PrCause>): TransitionVerdict {
    return evaluate(PR_EDGES, request);
}
