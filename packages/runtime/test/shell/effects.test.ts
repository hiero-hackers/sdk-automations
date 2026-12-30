/**
 * What an approved effect becomes: the calls it plans, in the order they are sent.
 * The plan for a label move is add-then-remove, and one call fewer when there is no
 * position to displace; an act with a notice plans the act first.
 */

import type { RepositoryConfig } from "@hiero-hackers/automation-core";
import { describe, expect, it } from "vitest";
import { renderManagedBody, type Call } from "../../src/shell/effects.ts";
import { operationOf, planFor } from "../../src/shell/apply/operations/index.ts";
import {
    commentEffect,
    configFor,
    labelEffect,
    markerOf,
    releaseEffect,
    MERGE_LABEL,
    READY_LABEL,
    REVIEW_LABEL,
    TRIAGE_LABEL,
} from "./apply/effect-harness.ts";

/** The define each move plans first: the mapped name with the platform's colour (D202). */
const DEFINE_READY = {
    verb: "defineLabel",
    label: READY_LABEL,
    color: "0e8a16",
    description: "Triaged and ready to be picked up",
} as const;
const DEFINE_REVIEW = {
    verb: "defineLabel",
    label: REVIEW_LABEL,
    color: "5319e7",
    description: "Waiting for a maintainer's review",
} as const;

const config = configFor();

describe("planning a managed comment", () => {
    it("is one call, whose body opens with the marker the platform minted", () => {
        const effect = commentEffect({ body: "Thanks for opening this." });

        const plan = planFor(effect, config);

        expect(plan).toEqual({
            ok: true,
            calls: [
                {
                    verb: "postComment",
                    kind: "summary",
                    body: `${markerOf(effect)}\n\nThanks for opening this.`,
                },
            ],
        });
    });

    it("carries the purpose the capability asked for, not a default", () => {
        const plan = planFor(commentEffect({ kind: "warning" }), config);

        expect(plan.ok && plan.calls[0]).toMatchObject({ verb: "postComment", kind: "warning" });
    });

    it("refuses an effect with no identity to post under", () => {
        const plan = planFor(commentEffect({ withIdentity: false }), config);

        expect(plan).toEqual({
            ok: false,
            code: "identityMissing",
            detail: "the approved effect carries no managed-comment identity to post under",
        });
    });

    it("renders the marker first and the content as its own block", () => {
        expect(renderManagedBody("<!-- m -->", "body")).toBe("<!-- m -->\n\nbody");
    });
});

describe("planning a label move", () => {
    it("adds the target and then removes the position it displaces, in that order", () => {
        const plan = planFor(
            labelEffect({ meaning: "ready", displacing: "awaitingTriage" }),
            config,
        );

        expect(plan).toEqual({
            ok: true,
            calls: [
                DEFINE_READY,
                { verb: "addLabel", label: READY_LABEL },
                { verb: "removeLabel", label: TRIAGE_LABEL },
            ],
        });
    });

    it("is one call when the item held no position to displace", () => {
        const plan = planFor(labelEffect({ meaning: "ready" }), config);

        expect(plan).toEqual({
            ok: true,
            calls: [DEFINE_READY, { verb: "addLabel", label: READY_LABEL }],
        });
    });

    it("is one call when the claimed position is the one being moved to", () => {
        const plan = planFor(labelEffect({ meaning: "ready", displacing: "ready" }), config);

        expect(plan).toEqual({
            ok: true,
            calls: [DEFINE_READY, { verb: "addLabel", label: READY_LABEL }],
        });
    });

    /**
     * `blocked` is a pause flag rather than a position (D28), and a
     * pull-request meaning on an issue is another flow's (D35). Displacing
     * either would remove a label this move has no business touching.
     */
    it("displaces only an own-flow position, never a pause or another flow's", () => {
        const effect = labelEffect({ meaning: "ready", displacing: "awaitingTriage" });
        const widened = {
            ...effect,
            intent: {
                ...effect.intent,
                claims: {
                    meaningsPresent: ["blocked", "needsReview", "awaitingTriage"],
                    meaningsAbsent: [],
                    closed: null,
                },
            },
        } as typeof effect;

        const plan = planFor(widened, config);

        expect(plan).toEqual({
            ok: true,
            calls: [
                DEFINE_READY,
                { verb: "addLabel", label: READY_LABEL },
                { verb: "removeLabel", label: TRIAGE_LABEL },
            ],
        });
    });

    it("reads a pull request's own flow, not an issue's", () => {
        const pr = { kind: "pullRequest", number: 9 } as const;

        expect(
            planFor(
                labelEffect({ item: pr, meaning: "needsReview", displacing: "readyToMerge" }),
                config,
            ),
        ).toEqual({
            ok: true,
            calls: [
                DEFINE_REVIEW,
                { verb: "addLabel", label: REVIEW_LABEL },
                { verb: "removeLabel", label: MERGE_LABEL },
            ],
        });
    });

    it("never displaces an issue position from a pull request", () => {
        const pr = { kind: "pullRequest", number: 9 } as const;

        expect(
            planFor(
                labelEffect({ item: pr, meaning: "needsReview", displacing: "awaitingTriage" }),
                config,
            ),
        ).toEqual({
            ok: true,
            calls: [DEFINE_REVIEW, { verb: "addLabel", label: REVIEW_LABEL }],
        });
    });

    /** A parsed document always maps every meaning (D203); the refusal guards a hand-built one. */
    const withoutInProgress = (): RepositoryConfig => {
        const labels = { ...config.mappings.labels };
        delete (labels as Record<string, string>)["inProgress"];
        return { ...config, mappings: { ...config.mappings, labels } };
    };

    it("refuses when the repository maps no label to the target meaning", () => {
        const plan = planFor(labelEffect({ meaning: "inProgress" }), withoutInProgress());

        expect(plan).toEqual({
            ok: false,
            code: "labelUnmapped",
            detail: "the repository maps no label to inProgress",
        });
    });

    it("refuses when the repository maps no label to the position being displaced", () => {
        const plan = planFor(
            labelEffect({ meaning: "ready", displacing: "inProgress" }),
            withoutInProgress(),
        );

        expect(plan).toEqual({
            ok: false,
            code: "labelUnmapped",
            detail: "the repository maps no label to the displaced position inProgress",
        });
    });
});

describe("planning the assignee pair", () => {
    const assigneeEffect = (operation: "assign" | "unassign") => {
        const effect = labelEffect();
        return {
            ...effect,
            intent: { ...effect.intent, operation, desired: { login: "sophie" } },
        } as unknown as typeof effect;
    };

    it.each([["assign"], ["unassign"]] as const)(
        "%s is one call, planned like any other so the dispatch stays one shape",
        (operation) => {
            expect(planFor(assigneeEffect(operation), config)).toEqual({
                ok: true,
                calls: [{ verb: operation, login: "sophie" }],
            });
        },
    );
});

describe("planning the clock's two acts", () => {
    /** Both plan mechanically; both are refused at the send, not here. */
    const asOperation = (operation: string, desired: unknown) => {
        const effect = labelEffect();
        return {
            ...effect,
            intent: { ...effect.intent, operation, desired },
        } as unknown as typeof effect;
    };

    it("plans a release as one call", () => {
        expect(planFor(asOperation("releaseAssignment", { login: "sophie" }), config)).toEqual({
            ok: true,
            calls: [{ verb: "releaseAssignment", login: "sophie" }],
        });
    });

    it("plans a close as one call that carries no reason: the notice says why", () => {
        expect(
            planFor(asOperation("closePullRequest", { reason: "stale for 60 days" }), config),
        ).toEqual({
            ok: true,
            calls: [{ verb: "closePullRequest" }],
        });
    });

    /**
     * The two moderation verbs plan the same way and are refused at the send,
     * because `PUT`/`DELETE /issues/{n}/lock` are not rows of the endpoint
     * matrix. Two operations rather than one with a flag: a row should name
     * the direction it went.
     */
    it.each([["lockIssue"], ["unlockIssue"]])("plans a %s as one call", (operation) => {
        expect(planFor(asOperation(operation, {}), config)).toEqual({
            ok: true,
            calls: [{ verb: operation }],
        });
    });
});

describe("the operation a call belongs to", () => {
    it.each([
        [{ verb: "postComment", kind: "summary", body: "b" }, "postManagedComment"],
        [{ verb: "addLabel", label: "l" }, "applyMappedLabel"],
        [{ verb: "removeLabel", label: "l" }, "applyMappedLabel"],
        [{ verb: "assign", login: "sophie" }, "assign"],
        [{ verb: "unassign", login: "sophie" }, "unassign"],
        [{ verb: "releaseAssignment", login: "sophie" }, "releaseAssignment"],
        [{ verb: "closePullRequest" }, "closePullRequest"],
        [{ verb: "lockIssue" }, "lockIssue"],
        [{ verb: "unlockIssue" }, "unlockIssue"],
    ] as [Call, string][])("reads %o as %s", (call, operation) => {
        expect(operationOf(call)).toBe(operation);
    });
});

/**
 * A graced act is two calls (architecture.md §5): the act, then the notice saying
 * what the App did. Order is the whole guarantee — the plan stops at the first
 * refusal, so a notice can never claim an act that did not land.
 */
describe("planning a graced act", () => {
    it("plans the act and then its notice, under the act's own identity", () => {
        const effect = releaseEffect();

        expect(planFor(effect, config)).toEqual({
            ok: true,
            calls: [
                { verb: "releaseAssignment", login: "alice" },
                {
                    verb: "postComment",
                    kind: "notice",
                    body: `${markerOf(effect)}\n\nThis assignment was released after 21 days of inactivity.`,
                },
            ],
        });
    });

    it("refuses an act with no identity to post its notice under", () => {
        const effect = { ...releaseEffect(), managedComment: null };

        expect(planFor(effect, config)).toEqual({
            ok: false,
            code: "identityMissing",
            detail: "the approved act carries no managed-comment identity to post its outcome notice under",
        });
    });

    it("plans the notice as an ordinary comment call", () => {
        const plan = planFor(releaseEffect(), config);
        const notice = plan.ok ? plan.calls[1]! : null;

        expect(operationOf(notice!)).toBe("postManagedComment");
    });
});
