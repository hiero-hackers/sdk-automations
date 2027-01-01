/** A world and the armed hourly sweep over it, each run with a store of its own, as the Action runs. */

import type { EngineCapability } from "@hiero-hackers/automation-core";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import { createWorld, type GitHubScript, type WorldSeed } from "@hiero-hackers/automation-testkit";
import { runAction, runStore, type RunOutcome } from "../../../src/shell/compose/action/run.ts";
import { pausedClock } from "./paused-clock.ts";
import { REPOSITORY, runFor } from "./runner.ts";
import { scriptedGitHub, UPDATED } from "./scripted-github.ts";

export const DAY_MS = 24 * 60 * 60 * 1000;

export interface Sweeping {
    readonly config: string;
    readonly seeds: readonly WorldSeed[];
    readonly capabilities?: readonly EngineCapability[];
    /** The repository's own labels, beyond those its items carry. */
    readonly labels?: readonly string[];
    readonly repository?: string;
    readonly script?: Partial<GitHubScript>;
    /** The instant the world is seeded at; absent, when the route table's items were last updated. */
    readonly from?: Date;
}

export function sweeping(options: Sweeping) {
    const { config, seeds, capabilities = CAPABILITIES, repository = REPOSITORY } = options;
    let at = options.from ?? new Date(UPDATED);
    const { clock, restart } = pausedClock(() => at);
    const world = createWorld({
        now: clock,
        items: seeds,
        repository,
        ...(options.labels === undefined ? {} : { labels: options.labels }),
    });
    const github = scriptedGitHub({ now: clock, config: () => config, world, ...options.script });

    /** One scheduled run at `instant`, handed the cursor the run before it left. */
    const sweepAt = async (
        instant: Date,
        resumeAfter: number | null = null,
    ): Promise<RunOutcome> => {
        at = instant;
        restart();
        return await runAction(runFor({ event: "schedule", armed: true, repository }), {
            payload: Buffer.from("{}"),
            store: runStore(),
            clock,
            log: () => undefined,
            capabilities,
            resumeAfter,
        });
    };
    /** One scheduled run `day` days after the route table's items were last updated. */
    const sweepOn = (day: number, resumeAfter: number | null = null): Promise<RunOutcome> =>
        sweepAt(new Date(new Date(UPDATED).getTime() + day * DAY_MS), resumeAfter);
    return { world, calls: github.calls, sweepAt, sweepOn };
}
