/**
 * The sweep's write cap across hourly runs that share nothing but the repository: an act of more
 * than one call is sent whole or held back whole, so no run leaves an item half changed.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import { createWorld, type WorldSeed } from "@hiero-hackers/automation-testkit";
import { parseActionEnvironment } from "../../../src/shell/compose/action/inputs.ts";
import { runAction, runStore, type RunOutcome } from "../../../src/shell/compose/action/run.ts";
import { SWEEP_WRITE_CALLS } from "../../../src/shell/sweep/budgets.ts";
import { scriptedGitHub, UPDATED } from "./scripted-github.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const REVISION = "status: needs revision";
const REVIEW = "status: needs review";

/** The dashboard moving a pull request's position, and inactivity releasing a stale assignee. */
const CONFIG = `schemaVersion: 2
mode: active
capabilities:
  prDashboard:
    enabled: true
    checks:
      mergeConflicts:
        enabled: true
    applyLabels: [needsRevision, needsReview]
  inactivity:
    enabled: true
    issues:
      enabled: true
      reap:
        enabled: true
mappings:
  labels:
    needsRevision: "${REVISION}"
    needsReview: "${REVIEW}"
  commands:
    working: /working
`;

function armedSweep() {
    const parsed = parseActionEnvironment({
        GITHUB_REPOSITORY: "scrubbed-1/scrubbed-2",
        GITHUB_EVENT_NAME: "schedule",
        GITHUB_EVENT_PATH: "/tmp/event.json",
        INPUT_TOKEN: "runner-token",
        "INPUT_ARM-WRITES": "true",
        GITHUB_RUN_ID: "42",
        GITHUB_RUN_ATTEMPT: "1",
    });
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    return parsed.run;
}

/** A pull request every check passes on: a dashboard, and a move to review from any other position. */
const pull = (number: number, position: string): WorldSeed => ({
    number,
    pullRequest: true,
    author: "ada",
    labels: [position],
    updatedAt: UPDATED,
});

/** A world and the hourly sweep over it, each run with a store of its own. */
function sweeping(seeds: readonly WorldSeed[]) {
    let at = new Date(UPDATED);
    let paused = 0;
    const clock = (): Date => new Date(at.getTime() + paused);
    const world = createWorld({ now: clock, items: seeds, labels: [REVISION, REVIEW] });
    scriptedGitHub({ now: clock, config: () => CONFIG, world });
    // A pause moves the clock rather than the test: the comment read-back waits a second (D46).
    const timer = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (run: () => void, milliseconds = 0) => {
        paused += milliseconds;
        return timer(run, 0);
    });

    const sweepOn = async (day: number): Promise<RunOutcome> => {
        at = new Date(new Date(UPDATED).getTime() + day * DAY_MS);
        paused = 0;
        const outcome = await runAction(armedSweep(), {
            payload: Buffer.from("{}"),
            store: runStore(),
            clock,
            log: () => undefined,
            capabilities: CAPABILITIES,
        });
        expect(outcome).toMatchObject({ exitCode: 0, undecided: null, failure: null });
        return outcome;
    };
    const shown = (number: number) => {
        const item = world.items.get(number);
        if (item === undefined) throw new Error(`no item ${String(number)}`);
        return item;
    };
    return { sweepOn, shown };
}

/** What became of each effect on one item, in order. */
const fatesOn = (outcome: RunOutcome, number: number) =>
    outcome.effects
        .filter(({ item }) => item.number === number)
        .map(({ operation, outcome: fate, code }) => [operation, fate, code]);

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("a label move the write cap falls inside", () => {
    const PULLS = [101, 102, 103, 104, 105, 106, 107, 108];

    it("is held back whole, and made by the next run", async () => {
        const { sweepOn, shown } = sweeping(PULLS.map((number) => pull(number, REVISION)));
        const positions = (): string[][] => PULLS.map((number) => shown(number).labels);

        // Three writes a pull request: its dashboard, the new label, the old one removed.
        const first = await sweepOn(2);

        expect(first.swept?.writes).toBe(SWEEP_WRITE_CALLS);
        expect(positions()).toEqual([
            ...PULLS.slice(0, 6).map(() => [REVIEW]),
            [REVISION],
            [REVISION],
        ]);
        expect(fatesOn(first, 107)).toEqual([
            ["postManagedComment", "applied", null],
            ["applyMappedLabel", "refused", "sweepWriteCap"],
        ]);

        const second = await sweepOn(2 + 1 / 24);

        expect(positions()).toEqual(PULLS.map(() => [REVIEW]));
        expect(PULLS.map((number) => shown(number).comments.length)).toEqual(PULLS.map(() => 1));
        expect(second.swept).toMatchObject({ writes: 4, heldBack: 0 });
    });
});

describe("a release the write cap falls inside", () => {
    const PULLS = [101, 102, 103, 104, 105, 106, 107];
    const ISSUE = 201;

    it("is held back whole, so nobody is released without being told", async () => {
        const { sweepOn, shown } = sweeping([
            ...PULLS.slice(0, 6).map((number) => pull(number, REVISION)),
            pull(107, REVIEW),
            { number: ISSUE, author: "ada", assignees: ["ada"], assignedAt: UPDATED },
        ]);
        const opened = (state: "open" | "closed"): void => {
            for (const number of PULLS) shown(number).state = state;
        };
        const issue = shown(ISSUE);

        // The warning stands alone first: the pull requests open after it.
        opened("closed");
        await sweepOn(40);
        expect(issue.comments).toHaveLength(1);

        // Nineteen writes on the pull requests leave one, and the release is two.
        opened("open");
        const first = await sweepOn(71);

        expect(first.swept?.writes).toBe(SWEEP_WRITE_CALLS - 1);
        expect(fatesOn(first, ISSUE)).toEqual([["releaseAssignment", "refused", "sweepWriteCap"]]);
        expect(issue.assignees).toEqual(["ada"]);
        expect(issue.comments).toHaveLength(1);

        await sweepOn(71 + 1 / 24);

        expect(issue.assignees).toEqual([]);
        expect(issue.comments).toHaveLength(2);
    });
});
