import { describe, it, expect } from "vitest";
import {
    closureOf,
    isPausedByProjection,
    projectIssue,
    projectPullRequest,
    type LabelObservation,
} from "../../src/workflow/index.ts";
import { ISSUE_MEANINGS, PR_MEANINGS, type ClosureReason } from "../../src/workflow/index.ts";
import { MAPPABLE_MEANINGS, type MappableMeaning } from "../../src/config/index.ts";

const observed = (
    meanings: readonly MappableMeaning[],
    closedBy: ClosureReason | null = null,
): LabelObservation => ({ closedBy, meanings });

/**
 * The exhaustive sweep, where everything below it checks examples: it
 * enumerates the full input space and asserts the PROPERTY — the
 * projection is total and exclusive over all meaning subsets.
 */
describe("projection: total and exclusive over every meaning subset", () => {
    const subsets: MappableMeaning[][] = [];
    for (let mask = 0; mask < 1 << MAPPABLE_MEANINGS.length; mask++) {
        subsets.push(MAPPABLE_MEANINGS.filter((_, i) => mask & (1 << i)));
    }

    it.each([
        ["issue", projectIssue, ISSUE_MEANINGS],
        ["pr", projectPullRequest, PR_MEANINGS],
    ] as const)("all 128 subsets project coherently for %s", (_name, project, own) => {
        const ownSet = new Set<MappableMeaning>(own);
        for (const meanings of subsets) {
            const ownPositions = meanings.filter((m) => ownSet.has(m));
            const projection = project({ closedBy: null, meanings });
            if (ownPositions.length > 1) {
                expect(projection.kind).toBe("conflict");
                if (projection.kind === "conflict") {
                    expect([...projection.positions].sort()).toEqual([...ownPositions].sort());
                    expect([...projection.ignored].sort()).toEqual(
                        meanings.filter((m) => !ownSet.has(m) && m !== "blocked").sort(),
                    );
                }
            } else {
                expect(projection.kind).toBe("position");
                if (projection.kind === "position") {
                    expect(projection.state.meaning).toBe(ownPositions[0] ?? null);
                    expect(projection.state.blocked).toBe(meanings.includes("blocked"));
                    // Ignored is exactly the other flow's meanings.
                    for (const m of projection.ignored) {
                        expect(ownSet.has(m)).toBe(false);
                        expect(m).not.toBe("blocked");
                    }
                }
            }
        }
    });
});

describe("observation projection (architecture.md §5)", () => {
    it.each(ISSUE_MEANINGS)("a single issue position %s projects to that position", (m) => {
        expect(projectIssue(observed([m]))).toEqual({
            kind: "position",
            state: { meaning: m, blocked: false, closedBy: null },
            ignored: [],
        });
    });

    it.each(PR_MEANINGS)("a single PR position %s projects to that position", (m) => {
        expect(projectPullRequest(observed([m]))).toEqual({
            kind: "position",
            state: { meaning: m, blocked: false, closedBy: null },
            ignored: [],
        });
    });

    it("no mapped meanings projects to no position", () => {
        expect(projectIssue(observed([]))).toEqual({
            kind: "position",
            state: { meaning: null, blocked: false, closedBy: null },
            ignored: [],
        });
    });

    it("two own-flow positions are a conflict, never a repair (§8 test 3)", () => {
        const projection = projectIssue(observed(["ready", "inProgress"]));
        expect(projection).toEqual({
            kind: "conflict",
            positions: ["ready", "inProgress"],
            blocked: false,
            closedBy: null,
            ignored: [],
        });
    });

    it("a conflict still reports cross-entity meanings as ignored", () => {
        expect(
            projectPullRequest(observed(["needsReview", "needsRevision", "ready", "blocked"])),
        ).toEqual({
            kind: "conflict",
            positions: ["needsReview", "needsRevision"],
            blocked: true,
            closedBy: null,
            ignored: ["ready"],
        });
    });

    it("all three own-flow positions conflict with all three reported", () => {
        const projection = projectPullRequest(
            observed(["needsReview", "needsRevision", "readyToMerge"]),
        );
        expect(projection.kind).toBe("conflict");
        if (projection.kind === "conflict") {
            expect(projection.positions).toHaveLength(3);
        }
    });

    it("blocked does not rescue a conflict", () => {
        expect(projectIssue(observed(["ready", "inProgress", "blocked"])).kind).toBe("conflict");
    });

    it("duplicate observations of one meaning are one position, not a conflict", () => {
        expect(projectIssue(observed(["ready", "ready"]))).toEqual({
            kind: "position",
            state: { meaning: "ready", blocked: false, closedBy: null },
            ignored: [],
        });
    });

    // FINDING(observe-cross-entity)
    it.each(PR_MEANINGS)(
        "PR meaning %s on an issue is ignored, not a position or conflict",
        (m) => {
            expect(projectIssue(observed([m]))).toEqual({
                kind: "position",
                state: { meaning: null, blocked: false, closedBy: null },
                ignored: [m],
            });
        },
    );

    it("a cross-entity meaning coexists with an own position without conflict", () => {
        expect(projectPullRequest(observed(["needsReview", "inProgress"]))).toEqual({
            kind: "position",
            state: { meaning: "needsReview", blocked: false, closedBy: null },
            ignored: ["inProgress"],
        });
    });

    // FINDING(observe-blocked-alone)
    it("blocked with no position is legal: no position, paused (D28)", () => {
        expect(projectIssue(observed(["blocked"]))).toEqual({
            kind: "position",
            state: { meaning: null, blocked: true, closedBy: null },
            ignored: [],
        });
    });

    it("blocked alongside a position keeps the position and sets the flag", () => {
        expect(projectPullRequest(observed(["blocked", "needsRevision"]))).toEqual({
            kind: "position",
            state: { meaning: "needsRevision", blocked: true, closedBy: null },
            ignored: [],
        });
    });

    // FINDING(observe-closed-position)
    it("a closed item keeps its position labels unchanged", () => {
        expect(projectIssue(observed(["inProgress"], "closedByHuman"))).toEqual({
            kind: "position",
            state: { meaning: "inProgress", blocked: false, closedBy: "closedByHuman" },
            ignored: [],
        });
    });
});

// D59 — a conflict verdict carries the same orthogonal facts as a
// position verdict; a reporting surface needs "conflicted AND closed"
// to judge whether the conflict is worth anyone's attention.
describe("conflict verdicts carry blocked and closedBy (D59)", () => {
    it("reports the pause alongside the conflict", () => {
        expect(projectIssue(observed(["ready", "inProgress", "blocked"]))).toEqual({
            kind: "conflict",
            positions: ["ready", "inProgress"],
            blocked: true,
            closedBy: null,
            ignored: [],
        });
    });

    it("reports the closure alongside the conflict", () => {
        expect(projectPullRequest(observed(["needsReview", "readyToMerge"], "merged"))).toEqual({
            kind: "conflict",
            positions: ["needsReview", "readyToMerge"],
            blocked: false,
            closedBy: "merged",
            ignored: [],
        });
    });
});

describe("closure and pause read the same on both branches", () => {
    /**
     * Closure rides on `state.closedBy` for a position and on `closedBy` at
     * the top level for a conflict (D59). Reading one branch only compiles
     * fine and silently treats every conflicted, closed item as open — which
     * is exactly the bug made the first time a capability consumed a
     * projection, and the reason these helpers exist.
     */
    it("finds closure whichever branch the projection took", () => {
        expect(
            closureOf({
                kind: "position",
                state: { meaning: null, blocked: false, closedBy: "merged" },
                ignored: [],
            }),
        ).toBe("merged");
        expect(
            closureOf({
                kind: "conflict",
                positions: ["ready", "inProgress"],
                blocked: false,
                closedBy: "merged",
                ignored: [],
            }),
        ).toBe("merged");
    });

    it("finds the pause flag whichever branch the projection took", () => {
        expect(
            isPausedByProjection({
                kind: "position",
                state: { meaning: null, blocked: true, closedBy: null },
                ignored: [],
            }),
        ).toBe(true);
        expect(
            isPausedByProjection({
                kind: "conflict",
                positions: ["ready", "inProgress"],
                blocked: true,
                closedBy: null,
                ignored: [],
            }),
        ).toBe(true);
    });

    it("reports open and unpaused when neither is set", () => {
        const clean = {
            kind: "position",
            state: { meaning: null, blocked: false, closedBy: null },
            ignored: [],
        } as const;
        expect(closureOf(clean)).toBeNull();
        expect(isPausedByProjection(clean)).toBe(false);
    });
});
