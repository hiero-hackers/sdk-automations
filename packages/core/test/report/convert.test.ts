/**
 * The classification table is the whole point of this module, so it is what
 * these tests pin.
 *
 * The property that matters is not "every refusal produces a finding" — that
 * is trivially true. It is that a refusal which represents the system WORKING
 * is not reported as a problem. An operator surface that cries problem on a
 * disabled capability is one nobody reads, and then the handful of real
 * problems are invisible.
 */

import { describe, expect, it } from "vitest";
import {
    explanationFinding,
    screenFinding,
    verdictFinding,
    type Subject,
} from "../../src/report/index.js";
import type { SafetyVerdict } from "../../src/safety/index.js";

const item: Subject = {
    kind: "item",
    capability: "triageQueue",
    item: { kind: "issue", number: 7 },
};

const refuse = (code: string): SafetyVerdict =>
    ({ outcome: "refuse", code, reason: `refused: ${code}` }) as SafetyVerdict;

describe("a refusal is not automatically a problem", () => {
    it.each([
        "killSwitch",
        "capabilityDisabled",
        "modeDisabled",
        "itemBlocked",
        "activityCancelled",
        "newerHumanChange",
        "preconditionStale",
    ])("%s is a notice — the system working, not failing", (code) => {
        expect(verdictFinding(refuse(code), item).severity).toBe("notice");
    });

    /**
     * The one refusal that is `info` rather than `notice` (architecture.md §5).
     * `notice` says nothing happened and that was intended; a running grace is
     * something HAPPENING — the platform warned, and is waiting exactly as long
     * as it said it would. An operator reading the report should see the plan
     * in progress, not a decision to stand still.
     */
    it("graceRunning is info — the wait is the design working", () => {
        expect(verdictFinding(refuse("graceRunning"), item).severity).toBe("info");
    });

    it.each([
        "permissionMissing",
        "humanOrderingUnknown",
        "wrongEntryPoint",
        "preventiveGateUnavailable",
        "invalidTimestamp",
        "wrongActionClass",
        "noWarning",
        "warningRequestMismatch",
        "invalidDestructivePlan",
        "graceBelowFloor",
    ])("%s is a problem — a human must act", (code) => {
        expect(verdictFinding(refuse(code), item).severity).toBe("problem");
    });

    it("applies and record-onlys are never problems", () => {
        expect(verdictFinding({ outcome: "apply" }, item).severity).toBe("info");
        expect(
            verdictFinding(
                { outcome: "record-only", code: "modeRecordsOnly", reason: "dry-run" },
                item,
            ).severity,
        ).toBe("notice");
    });

    /**
     * The table is exhaustive by type, but a mapping can still be wrong in
     * bulk: if every refusal were marked `problem`, every test above except
     * the notice cases would still pass. This asserts the split exists.
     */
    it("classifies both ways, so the table is doing work", () => {
        const severities = new Set(
            ["killSwitch", "permissionMissing"].map(
                (c) => verdictFinding(refuse(c), item).severity,
            ),
        );
        expect([...severities].sort()).toEqual(["notice", "problem"]);
    });
});

describe("screens and explanations", () => {
    it("a passing screen is info, and says so", () => {
        const f = screenFinding({ ok: true }, item);
        expect(f).toMatchObject({ severity: "info", code: "screened" });
        expect(f.summary.length).toBeGreaterThan(0);
    });

    it("a failed screen is always a problem — there is no benign screen failure", () => {
        expect(
            screenFinding({ ok: false, code: "undeclaredIntent", reason: "not declared" }, item)
                .severity,
        ).toBe("problem");
    });

    it("a capability's explanation carries no severity of its own", () => {
        const f = explanationFinding(
            { capability: "triageQueue", summary: "Placed in triage.", detail: ["no position"] },
            item,
        );
        expect(f.severity).toBe("info");
        expect(f.code).toBe("capabilityExplained");
        expect(f.detail).toEqual(["no position"]);
    });
});

describe("what a finding carries", () => {
    it("a finding built without detail carries an empty list, never undefined", () => {
        const f = verdictFinding({ outcome: "apply" }, item);
        expect(f.detail).toEqual([]);
        expect(f.summary.length).toBeGreaterThan(0);
        expect(f.code).toBe("applied");
    });

    it("an explanation's detail survives into the finding unchanged", () => {
        const f = explanationFinding(
            { capability: "triageQueue", summary: "s", detail: ["a", "b"] },
            item,
        );
        expect(f.detail).toEqual(["a", "b"]);
    });
});
