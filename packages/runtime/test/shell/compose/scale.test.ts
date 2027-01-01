/**
 * The sweep at a size no fixture has: what a large repository is charged for each item, a list
 * longer than a thousand, and a pass its allowance keeps cutting short.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorldSeed } from "@hiero-hackers/automation-testkit";
import { sweeping } from "./hourly-sweeps.ts";
import { UPDATED } from "./scripted-github.ts";

afterEach(() => {
    vi.unstubAllGlobals();
});

const COMMIT = {
    sha: "b".repeat(40),
    parents: [],
    commit: {
        message: "Change\n\nSigned-off-by: dev",
        committer: { date: UPDATED },
        verification: { verified: true },
    },
};

/** Every third item a pull request, every second of those closing the issue before it; one issue in five assigned. */
const repository = (count: number): WorldSeed[] =>
    Array.from({ length: count }, (_, index): WorldSeed => {
        const number = index + 1;
        const author = `dev${String(number % 25)}`;
        if (number % 3 === 0) {
            const closes = number % 2 === 0 ? [number - 1] : [];
            return {
                number,
                pullRequest: true,
                author,
                updatedAt: UPDATED,
                pull: { closes, commits: [COMMIT] },
            };
        }
        const assignees = number % 5 === 0 ? [author] : [];
        return { number, author, updatedAt: UPDATED, assignees, assignedAt: UPDATED };
    });

describe("a sweep over 900 open items", () => {
    const CONFIG = `schemaVersion: 2
mode: dry-run
capabilities:
  inactivity:
    enabled: true
    issues:
      enabled: true
    pullRequests:
      enabled: true
  prDashboard:
    enabled: true
    checks:
      dcoSignoff:
        enabled: true
      mergeConflicts:
        enabled: true
      linkedIssues:
        enabled: true
        assignedIssues:
          enabled: true
mappings:
  commands:
    working: /working
`;

    it("is charged for each page of an item once, however often a capability asks", async () => {
        const sweeps = sweeping({ config: CONFIG, seeds: repository(900) });

        const outcome = await sweeps.sweepOn(0);

        const reads = sweeps.calls.filter(
            ({ method, path }) => method === "GET" && /\/(?:issues|pulls)\/\d+/.test(path),
        );
        const charged = reads.filter(({ status }) => status === 200).map(({ path }) => path);
        expect(outcome.swept).toMatchObject({ items: 900, decided: 900, unread: 0 });
        // The dashboard asks again for four pages of each of the 300 pull requests.
        expect(reads.length - charged.length).toBe(4 * 300);
        expect(new Set(charged).size).toBe(charged.length);
    });
});

describe("a sweep over 1,800 open items", () => {
    const CONFIG = `schemaVersion: 2
mode: dry-run
capabilities:
  inactivity:
    enabled: true
    issues:
      enabled: true
mappings:
  commands:
    working: /working
`;
    /** Every item an issue nobody holds, but one past the thousandth. */
    const seeds = Array.from({ length: 1800 }, (_, index): WorldSeed => {
        const number = index + 1;
        const held = number === 1500 ? { assignees: ["ada"], assignedAt: UPDATED } : {};
        return { number, author: "ada", updatedAt: UPDATED, ...held };
    });

    it("reads all eighteen pages of the list and decides every item on them", async () => {
        const sweeps = sweeping({ config: CONFIG, seeds });

        const outcome = await sweeps.sweepOn(0);

        const paths = sweeps.calls.map(({ path }) => path);
        expect(outcome.undecided).toBeNull();
        expect(outcome.swept).toMatchObject({ items: 1800, decided: 1800, unread: 0 });
        expect(outcome.swept).toMatchObject({ remaining: 0, stoppedBy: null });
        expect(paths.filter((path) => path.endsWith("/issues"))).toHaveLength(18);
        expect(paths.filter((path) => path.endsWith("/issues/1500/timeline"))).toHaveLength(1);
    });
});

describe("a pass the allowance keeps cutting short", () => {
    const CONFIG = `schemaVersion: 2
mode: active
capabilities:
  inactivity:
    enabled: true
    issues:
      enabled: true
mappings:
  commands:
    working: /working
`;
    const ISSUES = [1, 2, 3, 4, 5, 6, 7, 8];

    /** GitHub reporting a core limit this small, so a run's allowance is spent after a few items. */
    function limitedTo(limit: number): void {
        const scripted = globalThis.fetch;
        vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
            const reply = await scripted(input, init);
            const headers = new Headers(reply.headers);
            if (headers.get("x-ratelimit-resource") === "core") {
                headers.set("x-ratelimit-limit", String(limit));
            }
            return new Response(reply.body, { status: reply.status, headers });
        });
    }

    it("reminds every assignee once, each run starting at the item the last one was cut on", async () => {
        const sweeps = sweeping({
            config: CONFIG,
            seeds: ISSUES.map((number) => ({
                number,
                author: "ada",
                assignees: ["ada"],
                assignedAt: UPDATED,
            })),
        });
        limitedTo(12);
        const reminders = (numbers: readonly number[]): (number | undefined)[] =>
            numbers.map((number) => sweeps.world.items.get(number)?.comments.length);

        const cursors: (number | null)[] = [];
        for (let hour = 0; hour < 12 && cursors.at(-1) !== null; hour += 1) {
            const outcome = await sweeps.sweepOn(40 + hour / 24, cursors.at(-1) ?? null);
            const cursor = outcome.swept?.resumeAfter ?? null;
            cursors.push(cursor);
            // Every item up to the cursor is finished, so the next run owes it nothing.
            const passed = ISSUES.filter((number) => cursor === null || number <= cursor);
            expect(reminders(passed)).toEqual(passed.map(() => 1));
        }

        expect(cursors).toEqual([2, 4, 6, null]);
        expect(reminders(ISSUES)).toEqual(ISSUES.map(() => 1));
    });
});
