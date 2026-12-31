/**
 * The workflow a repository copies stays safe by construction: no checkout, one
 * fixed lookup script, a read-mostly ceiling, writes unarmed, no refused
 * trigger. Every trigger it wakes on is one the run can use: an event the
 * engine routes, under the name the Action maps it to, the sweep and its manual
 * twin, or a trigger ignored on purpose and listed here.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { composeSources, repoRoot } from "./repository.ts";

interface Step {
    readonly id?: unknown;
    readonly if?: unknown;
    readonly uses?: unknown;
    readonly run?: unknown;
    readonly with?: Readonly<Record<string, unknown>>;
}

interface Job {
    readonly steps?: readonly Step[];
    readonly "timeout-minutes"?: unknown;
}

interface Workflow {
    readonly on?: Readonly<Record<string, unknown>>;
    readonly permissions?: unknown;
    readonly concurrency?: Readonly<Record<string, unknown>>;
    readonly jobs?: Readonly<Record<string, Job | null>>;
}

const PATH = "docs/examples/sdk-automations.workflow.yml";

const load = (text: string): Workflow => (parse(text) as Workflow | null) ?? {};

const stepsOf = (workflow: Workflow): Step[] =>
    Object.values(workflow.jobs ?? {}).flatMap((job) => [...(job?.steps ?? [])]);

const usesOf = (workflow: Workflow): string[] =>
    stepsOf(workflow).flatMap((step) => (typeof step.uses === "string" ? [step.uses] : []));

const hasNoCheckout = (workflow: Workflow): boolean =>
    usesOf(workflow).every((ref) => !ref.startsWith("actions/checkout"));

/** The one script finds the previous scheduled run; an interpolated expression could inject code into it. */
const isCursorLookup = (step: Step): boolean =>
    step.id === "previous" &&
    typeof step.run === "string" &&
    !step.run.includes("${{") &&
    step.run.includes("gh api") &&
    step.run.includes("event=schedule");

const scriptsOnlyLookUpTheCursor = (workflow: Workflow): boolean =>
    stepsOf(workflow).every((step) => step.run === undefined || isCursorLookup(step));

const hasExactCeiling = (workflow: Workflow): boolean =>
    JSON.stringify(Object.entries(workflow.permissions ?? {}).sort()) ===
    JSON.stringify(
        [
            ["actions", "read"],
            ["contents", "read"],
            ["issues", "write"],
            ["pull-requests", "write"],
        ].sort(),
    );

const queuesRuns = (workflow: Workflow): boolean =>
    workflow.concurrency?.["cancel-in-progress"] === false;

/** Sweeps share one group and queue, so a stuck run must end before the next hour's (D284). */
const stopsAStuckRun = (workflow: Workflow): boolean => {
    const limits = Object.values(workflow.jobs ?? {}).map((job) => job?.["timeout-minutes"]);
    return (
        limits.length > 0 &&
        limits.every((limit) => typeof limit === "number" && limit > 0 && limit < 60)
    );
};

/** The two artifact steps that carry the sweep's cursor between scheduled runs (D248), SHA-pinned. */
const CURSOR_ARTIFACT = /^actions\/(download|upload)-artifact@[0-9a-f]{40}$/;

const isCursorArtifact = (step: Step): boolean =>
    typeof step.uses === "string" && CURSOR_ARTIFACT.test(step.uses);

const pinsTheAction = (workflow: Workflow): boolean => {
    const uses = usesOf(workflow).filter((ref) => !CURSOR_ARTIFACT.test(ref));
    return (
        uses.length === 1 &&
        /^hiero-hackers\/sdk-automations@(v[0-9]+|[0-9a-f]{40})$/.test(uses[0] ?? "")
    );
};

const startsUnarmed = (workflow: Workflow): boolean =>
    stepsOf(workflow).some((step) => step.with?.["arm-writes"] === "false");

/** Any default-branch run in the repository can write a cache entry, and restoring one can overwrite files. */
const usesNoCache = (workflow: Workflow): boolean =>
    usesOf(workflow).every((ref) => !ref.startsWith("actions/cache"));

const runsHourly = (workflow: Workflow): boolean =>
    workflow.on !== undefined && "schedule" in workflow.on;

/** GitHub refuses the event on a public repository by default, so the copy must work without it (D256). */
const needsNoPolicy = (workflow: Workflow): boolean =>
    workflow.on !== undefined && !("pull_request_target" in workflow.on);

/** Triggers the example may carry that the Action deliberately does nothing with, each with its reason. */
const IGNORED: Readonly<Record<string, string>> = {};

/** The engine's routing table: the keys of `NORMALIZERS`. */
function routedEvents(eventsText: string): string[] {
    const table = /NORMALIZERS:[\s\S]*?=\s*\{([\s\S]*?)\};/.exec(eventsText)?.[1] ?? "";
    return [...table.matchAll(/^\s*([a-z_]+):/gm)].map((m) => m[1]!);
}

/** The runner events the Action renames onto a webhook, as `runnerEvent === "a" ? "b"`. */
function renamedEvents(sources: readonly string[]): Map<string, string> {
    const pairs = sources.flatMap((text) =>
        [...text.matchAll(/===\s*"([a-z_]+)"\s*\?\s*"([a-z_]+)"/g)].map(
            (m) => [m[1]!, m[2]!] as const,
        ),
    );
    return new Map(pairs);
}

function workflowEvents(workflowText: string): string[] {
    const on = (parse(workflowText) as { on?: unknown }).on;
    if (typeof on === "string") return [on];
    if (Array.isArray(on)) return on.map(String);
    return on !== null && typeof on === "object" ? Object.keys(on) : [];
}

/** The workflow events that are neither usable nor allowlisted. */
function unusable(
    events: readonly string[],
    routed: readonly string[],
    renamed: ReadonlyMap<string, string>,
    ignored: Readonly<Record<string, string>>,
): string[] {
    return events.filter((event) => {
        if (event === "schedule" || event === "workflow_dispatch") return false;
        if (routed.includes(renamed.get(event) ?? event)) return false;
        return !(event in ignored);
    });
}

/** The allowlisted events the engine now routes. */
function staleIgnores(
    routed: readonly string[],
    renamed: ReadonlyMap<string, string>,
    ignored: Readonly<Record<string, string>>,
): string[] {
    return Object.keys(ignored).filter((event) => routed.includes(renamed.get(event) ?? event));
}

const exampleText = readFileSync(join(repoRoot, PATH), "utf8");
const example = load(exampleText);
const bad = (yaml: string): Workflow => load(yaml);

describe("the example workflow stays safe to copy", () => {
    it("has no checkout step, and no script but the cursor lookup", () => {
        expect(hasNoCheckout(example)).toBe(true);
        expect(scriptsOnlyLookUpTheCursor(example)).toBe(true);
    });

    it("grants exactly actions read, contents read, issues write, pull-requests write", () => {
        expect(hasExactCeiling(example)).toBe(true);
    });

    it("queues runs rather than cancelling them", () => {
        expect(queuesRuns(example)).toBe(true);
    });

    it("stops a run that outlasts its hour", () => {
        expect(stopsAStuckRun(example)).toBe(true);
    });

    it("uses the action at a major tag or a full commit SHA, once", () => {
        expect(pinsTheAction(example)).toBe(true);
    });

    it("carries the cursor as an artifact, never a cache", () => {
        expect(stepsOf(example).filter(isCursorArtifact)).toHaveLength(2);
        expect(usesNoCache(example)).toBe(true);
    });

    it("ships with arm-writes the string false", () => {
        expect(startsUnarmed(example)).toBe(true);
    });

    it("runs on the hourly schedule", () => {
        expect(runsHourly(example)).toBe(true);
    });

    it("wakes on no event GitHub refuses a public repository by default", () => {
        expect(needsNoPolicy(example)).toBe(true);
    });

    it("proves each rule can fail", () => {
        const job = (steps: string): Workflow => bad(`jobs:\n  a:\n    steps:\n${steps}\n`);
        expect(hasNoCheckout(job("      - uses: actions/checkout@v4"))).toBe(false);
        expect(scriptsOnlyLookUpTheCursor(job("      - run: echo hi"))).toBe(false);
        const lookup = 'gh api "runs?event=schedule"';
        expect(
            scriptsOnlyLookUpTheCursor(job(`      - id: previous\n        run: ${lookup}`)),
        ).toBe(true);
        expect(
            scriptsOnlyLookUpTheCursor(
                job(`      - id: previous\n        run: ${lookup} \${{ github.head_ref }}`),
            ),
        ).toBe(false);
        expect(hasExactCeiling(bad("permissions:\n  contents: write\n"))).toBe(false);
        expect(
            hasExactCeiling(
                bad(
                    "permissions:\n  contents: read\n  issues: write\n  pull-requests: write\n  actions: write\n",
                ),
            ),
        ).toBe(false);
        expect(queuesRuns(bad("concurrency:\n  cancel-in-progress: true\n"))).toBe(false);
        expect(queuesRuns(bad("name: x\n"))).toBe(false);
        expect(stopsAStuckRun(job("      - uses: x@v1"))).toBe(false);
        expect(stopsAStuckRun(bad("jobs:\n  a:\n    timeout-minutes: 360\n"))).toBe(false);
        expect(stopsAStuckRun(bad("jobs:\n  a:\n    timeout-minutes: 20\n"))).toBe(true);
        expect(stopsAStuckRun(bad("name: x\n"))).toBe(false);
        expect(pinsTheAction(job("      - uses: hiero-hackers/sdk-automations@main"))).toBe(false);
        expect(pinsTheAction(job("      - uses: hiero-hackers/sdk-automations@abc123"))).toBe(
            false,
        );
        expect(pinsTheAction(job("      - uses: hiero-hackers/sdk-automations@v1"))).toBe(true);
        const upload = "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9";
        const action = "      - uses: hiero-hackers/sdk-automations@v1";
        expect(pinsTheAction(job(`${action}\n      - uses: ${upload}`))).toBe(true);
        expect(pinsTheAction(job(`${action}\n      - uses: actions/upload-artifact@v7`))).toBe(
            false,
        );
        expect(
            usesNoCache(
                job("      - uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9"),
            ),
        ).toBe(false);
        expect(
            startsUnarmed(job("      - uses: x@v1\n        with:\n          arm-writes: true")),
        ).toBe(false);
        expect(runsHourly(bad("on:\n  issues:\n    types: [opened]\n"))).toBe(false);
        expect(needsNoPolicy(bad("on:\n  pull_request_target:\n    types: [opened]\n"))).toBe(
            false,
        );
        expect(needsNoPolicy(bad("name: x\n"))).toBe(false);
    });
});

describe("the example workflow's triggers", () => {
    const routed = routedEvents(
        readFileSync(join(repoRoot, "packages/core/src/engine/events.ts"), "utf8"),
    );
    const renamed = renamedEvents(composeSources());
    const events = workflowEvents(exampleText);

    it("are routed, renamed onto a routed event, the sweep, or ignored on purpose", () => {
        expect(routed.length).toBeGreaterThan(0);
        expect(events.length).toBeGreaterThan(0);
        expect(unusable(events, routed, renamed, IGNORED)).toEqual([]);
    });

    it("leave no ignored trigger the engine now routes", () => {
        expect(staleIgnores(routed, renamed, IGNORED)).toEqual([]);
    });

    it("proves the check can fail", () => {
        const table =
            "const NORMALIZERS: { readonly [E in P]: N<E> } = {\n    issues: a,\n    pull_request: b,\n};";
        expect(routedEvents(table)).toEqual(["issues", "pull_request"]);
        const rename = renamedEvents(['x === "pull_request_target" ? "pull_request" : x']);
        expect(rename.get("pull_request_target")).toBe("pull_request");

        // An unknown event fails; a renamed one passes only through the rename.
        expect(unusable(["push"], routed, renamed, IGNORED)).toEqual(["push"]);
        expect(unusable(["pull_request_target"], ["pull_request"], new Map(), {})).toEqual([
            "pull_request_target",
        ]);
        // An ignored event passes; one the engine started routing is stale.
        const ignored = { pull_request_review: "ignored until a capability reads reviews" };
        expect(unusable(["pull_request_review"], routed, renamed, ignored)).toEqual([]);
        expect(staleIgnores(["pull_request_review"], new Map(), ignored)).toEqual([
            "pull_request_review",
        ]);
        expect(workflowEvents("on:\n  push:\n  schedule: []\n")).toEqual(["push", "schedule"]);
    });
});
