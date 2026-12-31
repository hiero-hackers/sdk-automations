/**
 * Analytics' real history, replayed through the Action: each recorded instant is the moment just
 * before a live hourly sweep, and the replayed sweep must write exactly what that live sweep wrote
 * (read back from the repository afterwards), then nothing more when it runs again. Only the
 * faithful items are in the world: a pull request force-pushed since (the history's `unfaithful`
 * list) is left out, so what the live sweep wrote to it is not expected here.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import { history, seedsOf, type History, type World } from "@hiero-hackers/automation-testkit";
import { parsedConfig } from "../parsed-config.ts";
import { sweeping } from "./hourly-sweeps.ts";

/** What one item shows: enough to tell any write the sweep made. */
interface Shown {
    readonly state: string;
    readonly comments: ReadonlyMap<number, string>;
    readonly labels: readonly string[];
    readonly assignees: readonly string[];
}

const shownBy = (world: World): Map<number, Shown> =>
    new Map(
        [...world.items.values()].map((item) => [
            item.number,
            {
                state: item.state,
                comments: new Map(item.comments.map(({ id, body }) => [id, body])),
                labels: [...item.labels],
                assignees: [...item.assignees],
            },
        ]),
    );

const capabilityOf = (body: string): string => /"capability":"(\w+)"/.exec(body)?.[1] ?? "unmarked";

/** Every change between two looks at the world, one line each, sorted. */
function changes(before: Map<number, Shown>, after: Map<number, Shown>): string[] {
    const lines: string[] = [];
    for (const [number, now] of after) {
        const then = before.get(number);
        for (const [id, body] of now.comments) {
            const old = then?.comments.get(id);
            if (old === undefined) lines.push(`#${String(number)} comment ${capabilityOf(body)}`);
            else if (old !== body) lines.push(`#${String(number)} edit ${capabilityOf(body)}`);
        }
        for (const label of now.labels) {
            if (!(then?.labels ?? []).includes(label)) lines.push(`#${String(number)} +${label}`);
        }
        for (const label of then?.labels ?? []) {
            if (!now.labels.includes(label)) lines.push(`#${String(number)} -${label}`);
        }
        for (const login of then?.assignees ?? []) {
            if (!now.assignees.includes(login)) lines.push(`#${String(number)} released ${login}`);
        }
        for (const login of now.assignees) {
            if (!(then?.assignees ?? []).includes(login)) {
                lines.push(`#${String(number)} assigned ${login}`);
            }
        }
        if (then !== undefined && then.state !== now.state) {
            lines.push(`#${String(number)} ${now.state}`);
        }
    }
    return lines.sort();
}

const HOUR_MS = 3_600_000;

/** The hours of silence before the file's reminder, as the shipped spec resolves a file that states none. */
function remindAfterHours(config: string): number {
    const { settings } = parsedConfig(config, CAPABILITIES, "replay").capabilities["inactivity"]!;
    return (settings as { readonly remindAfter: number }).remindAfter;
}

/** The recorded repository as a world, and what one hourly sweep at `instant` changes in it. */
function replay(recorded: History) {
    const { world, sweepAt } = sweeping({
        config: recorded.config,
        seeds: seedsOf(recorded),
        repository: recorded.repository.full_name,
        from: new Date(recorded.at),
    });
    const sweep = async (instant: string): Promise<string[]> => {
        const before = shownBy(world);
        expect((await sweepAt(new Date(instant))).exitCode).toBe(0);
        return changes(before, shownBy(world));
    };
    return { sweep };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("Analytics' history, replayed", () => {
    it("writes what the first active sweep wrote (run 42111922684, 2026-11-05)", async () => {
        const { sweep } = replay(history("analytics-2026-11-05T2120Z"));

        // The live sweep also wrote #613's dashboard and `status: needs revision`; 613 was
        // force-pushed since, so it is unfaithful and not in this world. #588 loses 613 as its open
        // linked pull request, and stays silent anyway: its last activity is 17 days old.
        expect(await sweep("2026-11-05T21:21:37Z")).toEqual([
            "#310 comment inactivity",
            "#391 comment prDashboard",
            "#543 +status: needs review",
            "#543 comment prDashboard",
            "#549 +status: needs revision",
            "#549 comment prDashboard",
            "#640 +status: needs revision",
            "#640 comment prDashboard",
        ]);
        expect(await sweep("2026-11-05T22:22:06Z")).toEqual([]);
    }, 120_000);

    /**
     * The same first sweep under `since: 2026-11-05`. #640 was opened that day, so it is covered.
     * #391, #543 and #549 were opened and last pushed to before it. An idle clock older than it
     * starts at it, so the reminder's wait runs from that day (D255).
     */
    it("leaves alone what nobody touched since the file's since, and starts the idle clocks there", async () => {
        const recorded = history("analytics-2026-11-05T2120Z");
        const config = `since: 2026-11-05\n${recorded.config}`;
        const { sweep } = replay({ ...recorded, config });
        // The sweep runs at 21:37 past the hour, so this is the first one after the wait ends.
        const due = Date.parse("2026-11-05T00:21:37Z") + remindAfterHours(config) * HOUR_MS;
        const at = (instant: number): string => new Date(instant).toISOString();

        expect(await sweep("2026-11-05T21:21:37Z")).toEqual([
            "#640 +status: needs revision",
            "#640 comment prDashboard",
        ]);
        expect(await sweep("2026-11-05T22:22:06Z")).toEqual([]);
        expect(await sweep(at(due - HOUR_MS))).toEqual([]);
        // Nothing in this world moves after the recording, so every clock older than `since` comes
        // due in the one hour.
        expect(await sweep(at(due))).toEqual([
            "#310 comment inactivity",
            "#360 comment inactivity",
            "#363 comment inactivity",
            "#391 comment inactivity",
            "#549 comment inactivity",
            "#550 comment inactivity",
            "#568 comment inactivity",
            "#588 comment inactivity",
        ]);
    }, 120_000);

    it("writes what the 2026-11-12 06:31 sweep wrote (run 43168752008) and each dashboard's headline, then nothing", async () => {
        const { sweep } = replay(history("analytics-2026-11-12T0630Z"));

        // The recording's five dashboards end in a closing line, so each is rewritten once.
        expect(await sweep("2026-11-12T06:31:35Z")).toEqual([
            "#391 edit prDashboard",
            "#549 edit prDashboard",
            "#550 comment inactivity",
            "#613 edit prDashboard",
            "#654 edit prDashboard",
            "#664 edit prDashboard",
        ]);
        expect(await sweep("2026-11-12T07:31:35Z")).toEqual([]);
    }, 120_000);
});
