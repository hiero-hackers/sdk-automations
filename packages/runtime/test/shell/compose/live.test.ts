/**
 * The live fill: the run's token on every request, one allowance charged for every read, and the
 * apply-time externals. The composition is driven through a scripted `fetch`, not asserted on.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { liveGitHub } from "../../../src/shell/compose/live.js";

const REPOSITORY = { owner: "hiero-hackers", repo: "sdk-automations" } as const;

/** GitHub's own limit for this token, small enough to spend in a test. */
const POOL_LIMIT = 10;
/** The live window's end: an hour past the clock this composition runs on (D196). */
const RESET_SECONDS = Math.floor(Date.parse("2026-09-15T11:00:00.000Z") / 1_000);

/** The one config file every read below answers with, as GitHub's contents route carries it. */
const CONFIG_FILE = JSON.stringify({
    type: "file",
    encoding: "base64",
    sha: "a".repeat(40),
    content: Buffer.from("schemaVersion: 2\nmode: observe\n").toString("base64"),
});

afterEach(() => {
    vi.unstubAllGlobals();
});

/** A GitHub that answers every read, counting what reached it. */
function scriptedGitHub(): {
    readonly reads: () => number;
    readonly seen: readonly { readonly url: string; readonly authorization: string | null }[];
} {
    let reads = 0;
    const seen: { url: string; authorization: string | null }[] = [];
    vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) => {
        seen.push({
            url: String(input),
            authorization: new Headers(init?.headers).get("authorization"),
        });
        reads += 1;
        return Promise.resolve(
            new Response(CONFIG_FILE, {
                status: 200,
                headers: {
                    "x-ratelimit-limit": String(POOL_LIMIT),
                    "x-ratelimit-remaining": String(POOL_LIMIT),
                    "x-ratelimit-reset": String(RESET_SECONDS),
                    "x-ratelimit-resource": "core",
                },
            }),
        );
    });
    return { reads: () => reads, seen };
}

/** The live fill over the runner's token, armed to write or not. */
function live(writes = false) {
    return liveGitHub({
        token: {
            value: "runner-token",
            grants: ["contents:read", "issues:write"],
            expiresAt: new Date("2099-01-01T00:00:00Z"),
        },
        identity: { appId: "15368", botLogin: "github-actions[bot]" },
        writes,
        clock: () => new Date("2026-09-15T10:00:00.000Z"),
        knownCapabilities: [],
        ownWrites: () => () => [],
        log: () => {},
    });
}

/** Read the configuration `times` over, which is one core request each. */
async function loadOver(source: { load: () => Promise<unknown> }, times: number): Promise<void> {
    for (let read = 0; read < times; read += 1) await source.load();
}

describe("the one allowance a run holds", () => {
    it("is the whole of each pool, as GitHub's own headers size it", async () => {
        const github = scriptedGitHub();
        const built = live();

        await loadOver(built.seamsFor(REPOSITORY).configSource, 3);

        expect(github.reads()).toBe(3);
        expect(built.allowance.spent()).toMatchObject({ core: 3 });
        expect(built.allowance.standing()).toMatchObject([
            { pool: "core", allowed: POOL_LIMIT },
            { pool: "graphql", allowed: 5_000 },
        ]);
    });

    it("refuses the reads past GitHub's limit before they leave", async () => {
        const github = scriptedGitHub();
        const built = live();

        // All ten of GitHub's ten are the run's; the eleventh and twelfth never leave.
        await loadOver(built.seamsFor(REPOSITORY).configSource, 12);

        expect(github.reads()).toBe(POOL_LIMIT);
        expect(built.allowance.spent()).toMatchObject({ core: POOL_LIMIT });
        expect(built.allowance.exhausted()).toBe("core");
        expect(built.allowance.lastRefusal()).toEqual({
            lane: "core",
            resetAt: new Date(RESET_SECONDS * 1_000).toISOString(),
        });
    });
});

describe("one repository's seams", () => {
    it("are built once and held", () => {
        const built = live();

        expect(built.seamsFor(REPOSITORY)).toBe(built.seamsFor(REPOSITORY));
        expect(built.seamsFor({ owner: "hiero-hackers", repo: "other" })).not.toBe(
            built.seamsFor(REPOSITORY),
        );
    });

    it("carry a write path only for a run armed to write", () => {
        expect(live().seamsFor(REPOSITORY).writePath).toBeNull();

        const armed = live(true).seamsFor(REPOSITORY);

        expect(armed.writePath?.reader).toBe(armed.reader);
    });

    it("read with the token the run was handed", async () => {
        const github = scriptedGitHub();

        await live().seamsFor(REPOSITORY).configSource.load();

        expect(github.seen).toHaveLength(1);
        expect(github.seen[0]).toMatchObject({ authorization: "Bearer runner-token" });
    });
});

describe("the apply-time externals", () => {
    const CREATED = "2026-09-15T09:00:00Z";
    const LABELED = "2026-09-15T09:00:01Z";
    const OPENED = {
        action: "opened",
        sender: { login: "author" },
        issue: {
            number: 7,
            created_at: CREATED,
            updated_at: CREATED,
            user: { login: "author" },
            labels: [{ name: "triage" }],
            assignees: [],
        },
    };

    /** A GitHub whose only timeline entry is the label the issue was opened with. */
    function openedWithLabel(): void {
        vi.stubGlobal("fetch", () => {
            const body = [
                {
                    event: "labeled",
                    actor: { login: "author", type: "User" },
                    created_at: LABELED,
                    label: { name: "triage" },
                },
            ];
            return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
        });
    }

    it("excludes the opening's own label when given the delivery, and nothing without it", async () => {
        openedWithLabel();
        const writePath = live(true).seamsFor(REPOSITORY).writePath!;
        const item = { kind: "issue", number: 7 } as const;

        const withCause = await writePath.externals(OPENED);
        const without = await writePath.externals();

        expect(await withCause.latestHumanChangeAt(item)).toBeNull();
        expect(await without.latestHumanChangeAt(item)).toEqual(new Date(LABELED));
    });

    it("carries no kill switch of the run's own", async () => {
        openedWithLabel();
        const writePath = live(true).seamsFor(REPOSITORY).writePath!;

        expect((await writePath.externals()).killSwitchActive).toBe(false);
    });

    it("excludes a label delivery's own label, so it cannot veto the release it asks for", async () => {
        openedWithLabel();
        const writePath = live(true).seamsFor(REPOSITORY).writePath!;
        const labeled = {
            action: "labeled",
            label: { name: "triage" },
            sender: { login: "author" },
            issue: { number: 7, updated_at: LABELED },
        };
        const byAnother = { ...labeled, sender: { login: "maintainer" } };

        const own = await writePath.externals(labeled);
        const other = await writePath.externals(byAnother);

        expect(await own.latestHumanChangeAt({ kind: "issue", number: 7 })).toBeNull();
        expect(await other.latestHumanChangeAt({ kind: "issue", number: 7 })).toEqual(
            new Date(LABELED),
        );
    });
});
