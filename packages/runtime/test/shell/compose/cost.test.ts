/**
 * What each capability spends on GitHub, counted through the composed client and reader with
 * GitHub scripted behind `fetch`: one captured delivery each, and one cold sweep.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import type { RepositoryRef } from "@hiero-hackers/automation-core";
import { capture } from "@hiero-hackers/automation-testkit";
import { liveGitHub } from "../../../src/shell/compose/live.ts";
import { createItemDecider } from "../../../src/shell/decide/item.ts";
import { createDeliveries } from "../../../src/shell/inbound/deliveries.ts";
import type { ShellEvent } from "../../../src/shell/log.ts";
import { createSweep, type Swept } from "../../../src/shell/sweep/sweep.ts";
import { Store, storedReads } from "../../../src/store/index.ts";
import { HOUR, scriptedGitHub } from "./scripted-github.ts";

const START = new Date("2026-09-15T10:00:00.000Z");
/** Where the issue and pull-request captures were taken. */
const FIXTURE_REPOSITORY = { owner: "scrubbed-1", repo: "scrubbed-2" };
const DASHBOARD_CHECKS = `    checks:
      dcoSignoff:
        enabled: true
      gpgSignature:
        enabled: true
      mergeConflicts:
        enabled: true
      linkedIssues:
        enabled: true
        assignedIssues:
          enabled: true
`;

afterEach(() => vi.unstubAllGlobals());

/** The sandbox file the script serves: inactivity's clocks, plus whatever a case enables. */
const configText = (state: {
    enabled: boolean;
    deliveryCapabilities: string;
}): string => `schemaVersion: 2
mode: dry-run
capabilities:
  inactivity:
    enabled: ${String(state.enabled)}
    issues:
      enabled: true
    pullRequests:
      enabled: true
${state.deliveryCapabilities}
mappings:
  labels:
    awaitingTriage: "status: triage"
  commands:
    working: /working
    assign: /assign
`;

/** The captured comment, rewritten as a person claiming the issue it was left on. */
function assignComment(): Buffer {
    const payload = capture("issue_comment.created.json").json() as {
        comment: Record<string, unknown>;
        sender: unknown;
    };
    const person = { login: "ada", id: 7, type: "User" };
    const { performed_via_github_app: _app, ...comment } = payload.comment;
    return Buffer.from(
        JSON.stringify({
            ...payload,
            comment: { ...comment, body: "/assign", user: person },
            sender: person,
        }),
    );
}

/** The captured pull request, rewritten as opened by the person who holds the swept one. */
function openedByAda(): Buffer {
    const payload = capture("pull_request.opened.json").json() as {
        pull_request: Record<string, unknown>;
    };
    const person = { login: "ada", id: 7, type: "User" };
    return Buffer.from(
        JSON.stringify({
            ...payload,
            pull_request: { ...payload.pull_request, user: person },
            sender: person,
        }),
    );
}

/** One repository's lanes over the live seams, with GitHub scripted and every log line kept. */
function rehearsal(repository: RepositoryRef = FIXTURE_REPOSITORY) {
    const state = { now: START, enabled: false, deliveryCapabilities: "", limited: false };
    const github = scriptedGitHub({
        now: () => state.now,
        config: () => configText(state),
        secondaryLimited: (route) =>
            state.limited && route !== "/contents/sdk-automations.yml" && route !== "/issues",
    });
    const events: ShellEvent[] = [];
    const log = (event: ShellEvent): void => void events.push(event);
    const store = new Store();
    const clock = () => state.now;
    const built = liveGitHub({
        repository,
        token: {
            value: "fixture-token",
            grants: ["contents:read", "issues:write", "pull_requests:read"],
            expiresAt: new Date("2099-01-01T00:00:00Z"),
        },
        identity: { appId: "15368", botLogin: "github-actions[bot]" },
        writes: false,
        clock,
        knownCapabilities: CAPABILITIES.map(({ declaration }) => declaration),
        ownWrites: () => [],
        log,
    });
    const decideItem = createItemDecider({
        store,
        repository,
        capabilities: CAPABILITIES,
        externals: built.seams.externals,
        clock,
    });
    const deliveries = createDeliveries({
        capabilities: CAPABILITIES,
        lane: { configSource: built.seams.configSource, decideItem },
        repository,
        allowance: built.allowance,
        clock,
        log,
    });
    const sweep = createSweep({
        reads: storedReads(),
        capabilities: CAPABILITIES,
        repository,
        processor: {
            decideItem,
            facts: built.seams.facts,
            configuration: () => deliveries.configuration(),
        },
        clock,
        writeCap: 20,
        allowance: built.allowance,
        log,
    });
    let resumeAfter: number | null = null;
    /** One firing, handed the cursor the last one reported. */
    const fire = async (): Promise<Swept> => {
        const { swept } = await sweep.fire({ dueAt: state.now.toISOString(), resumeAfter });
        resumeAfter = swept.resumeAfter;
        return swept;
    };
    return { state, store, fire, built, deliveries, events, ...github };
}

describe("request cost through the composed client and reader", () => {
    it.each([
        {
            name: "triageQueue",
            event: "issues",
            payload: () => capture("issues.opened.json").bytes(),
            item: { kind: "issue", number: 37 } as const,
            repository: FIXTURE_REPOSITORY,
            settings: "",
            paths: ["/contents/sdk-automations.yml", "/issues/37/timeline"],
        },
        {
            name: "prDashboard",
            event: "pull_request",
            payload: () => capture("pull_request.opened.json").bytes(),
            item: { kind: "pullRequest", number: 38 } as const,
            repository: FIXTURE_REPOSITORY,
            settings: DASHBOARD_CHECKS,
            paths: [
                "/contents/sdk-automations.yml",
                "/pulls/38/commits",
                "/pulls/38",
                "/graphql",
                "/issues/37",
                "/pulls/38/reviews",
                "/issues/38/timeline",
            ],
        },
        {
            name: "configReport",
            event: "pull_request",
            payload: () => capture("pull_request.opened.json").bytes(),
            item: { kind: "pullRequest", number: 38 } as const,
            repository: FIXTURE_REPOSITORY,
            settings: "",
            // The file list, then the test merge and the file it was merged onto in one query.
            paths: [
                "/contents/sdk-automations.yml",
                "/pulls/38/files",
                "/graphql",
                "/pulls/38/commits",
                "/issues/38/timeline",
            ],
        },
        {
            name: "assignment",
            event: "issue_comment",
            payload: assignComment,
            item: { kind: "issue", number: 197 } as const,
            repository: { owner: "scrubbed-3", repo: "scrubbed-4" },
            settings: "    autoAssign:\n      enabled: true\n",
            paths: [
                "/contents/sdk-automations.yml",
                "/issues/197",
                "/issues",
                "/issues/197/timeline",
            ],
        },
    ])(
        "measures $name on a captured event",
        async ({ name, event, payload, item, repository, settings, paths }) => {
            const run = rehearsal(repository);
            run.state.deliveryCapabilities = `  ${name}:\n    enabled: true\n${settings}`;
            const deliveryId = "00000000-0000-4000-8000-000000000001";
            const outcome = await run.deliveries.decide({
                deliveryId,
                eventName: event,
                payload: payload(),
                receivedAt: START.toISOString(),
            });
            expect(outcome).toEqual({ kind: "completed", record: "decision" });
            const sent = run.calls.map(({ path }) => path.replace(/^\/repos\/[^/]+\/[^/]+/, ""));
            expect(sent.sort()).toEqual([...paths].sort());
            const graphql = paths.filter((path) => path === "/graphql").length;
            const core = paths.length - graphql;
            expect(run.cost()).toEqual({ requests: core + graphql, core, graphql });
            expect(run.built.allowance.spent()).toEqual({ core, graphql, mutations: 0 });
            expect(
                run.store.ledger
                    .decisionsOn(repository, item)
                    .some(({ code }) => code === "wouldApply"),
            ).toBe(true);
        },
    );

    it("measures inactivity disabled, then newly enabled, on an existing repository", async () => {
        const run = rehearsal();
        const disabled = await run.fire();
        expect(run.cost()).toEqual({ requests: 1, core: 1, graphql: 0 });

        run.state.enabled = true;
        run.state.now = new Date(START.getTime() + HOUR);
        const cold = await run.fire();
        expect(run.cost(1)).toEqual({ requests: 10, core: 9, graphql: 1 });

        expect([disabled, cold]).toMatchObject([
            { decided: 0 },
            { decided: 2, unread: 0, reused: 0, writes: 0 },
        ]);
        expect(run.events.some(({ event }) => event === "sweepFailed")).toBe(false);
    });

    /** The sweep's review group and the dashboard's question are one URL, so the second is a 304. */
    it("asks for a pull request's reviews twice with the dashboard beside inactivity, and is charged once", async () => {
        const run = rehearsal();
        run.state.enabled = true;
        run.state.deliveryCapabilities = `  prDashboard:\n    enabled: true\n${DASHBOARD_CHECKS}`;

        const cold = await run.fire();

        expect(cold).toMatchObject({ decided: 2, unread: 0 });
        const reviews = run.calls.filter(({ path }) => path.endsWith("/pulls/34/reviews"));
        expect(reviews.map(({ status }) => status)).toEqual([200, 304]);
        expect(run.built.allowance.spent().core).toBe(run.cost().core);
    });

    /** The reminder's question is the review group's two lists again, so beside inactivity it is free. */
    it("asks for a waiting pull request's reviews and timeline again for the reminder, and is charged once", async () => {
        const run = rehearsal();
        run.state.enabled = true;
        run.state.deliveryCapabilities =
            "  prDashboard:\n    enabled: true\n    remindReviewers:\n      enabled: true\n";

        const cold = await run.fire();

        expect(cold).toMatchObject({ decided: 2, unread: 0 });
        const statusesOf = (suffix: string) =>
            run.calls.filter(({ path }) => path.endsWith(suffix)).map(({ status }) => status);
        expect(statusesOf("/issues/34/timeline")).toEqual([200, 304]);
        expect(statusesOf("/pulls/34/reviews")).toEqual([200, 304, 304]);
        expect(run.built.allowance.spent().core).toBe(run.cost().core);
    });

    /** The closed list is one URL per login, so an author's second pull request reads it as a 304. */
    it("asks for an author's completed issues on each of their pull requests, and is charged once", async () => {
        const run = rehearsal();
        run.state.deliveryCapabilities = `  prDashboard:\n    enabled: true\n${DASHBOARD_CHECKS}    authorRecord:\n      enabled: true\n`;
        const issueLists = (from: number) =>
            run.calls
                .slice(from)
                .filter(({ path }) => path.endsWith("/issues"))
                .map(({ status }) => status);

        const outcome = await run.deliveries.decide({
            deliveryId: "00000000-0000-4000-8000-000000000002",
            eventName: "pull_request",
            payload: openedByAda(),
            receivedAt: START.toISOString(),
        });
        const delivered = run.calls.length;
        const cold = await run.fire();

        expect(outcome).toEqual({ kind: "completed", record: "decision" });
        expect(cold).toMatchObject({ decided: 2, unread: 0 });
        expect(issueLists(0).slice(0, 1)).toEqual([200]);
        // The sweep's own open list, then the closed list the delivery already paid for.
        expect(issueLists(delivered)).toEqual([200, 304]);
        expect(run.built.allowance.spent().core).toBe(run.cost().core);
    });

    /** The record's two reads: the author's closed list on core, and one search request on GraphQL. */
    it("charges the author's record one list read and one GraphQL point a pull request", async () => {
        const run = rehearsal();
        const record = "    authorRecord:\n      enabled: true\n      pullRequests: true\n";
        run.state.deliveryCapabilities = `  prDashboard:\n    enabled: true\n${DASHBOARD_CHECKS}${record}`;

        const outcome = await run.deliveries.decide({
            deliveryId: "00000000-0000-4000-8000-000000000003",
            eventName: "pull_request",
            payload: openedByAda(),
            receivedAt: START.toISOString(),
        });

        expect(outcome).toEqual({ kind: "completed", record: "decision" });
        const sent = run.calls.map(({ path }) => path.replace(/^\/repos\/[^/]+\/[^/]+/, ""));
        expect(sent.sort()).toEqual(
            [
                "/contents/sdk-automations.yml",
                "/pulls/38/commits",
                "/pulls/38",
                "/graphql",
                "/issues/37",
                "/pulls/38/reviews",
                "/issues/38/timeline",
                "/issues",
                "/graphql",
            ].sort(),
        );
        expect(run.cost()).toEqual({ requests: 9, core: 7, graphql: 2 });
        expect(run.built.allowance.spent()).toEqual({ core: 7, graphql: 2, mutations: 0 });
        const decided = run.store.ledger.decisionsOn(FIXTURE_REPOSITORY, {
            kind: "pullRequest",
            number: 38,
        });
        // Both counts were read: an unread one is a line of its own in the record.
        expect(decided.filter(({ detail }) => detail?.includes("author's record"))).toEqual([]);
        expect(decided.some(({ code }) => code === "wouldApply")).toBe(true);
    });

    it("stops a sweep at the first secondary limit and reads again after it", async () => {
        // The HTTP client keeps the wall clock, so the hold's end is moved on that clock too.
        vi.useFakeTimers({ toFake: ["Date"], now: START });
        const run = rehearsal();
        run.state.enabled = true;
        run.state.limited = true;
        try {
            const held = await run.fire();
            const refused = run.calls.filter(({ status }) => status === 403);
            expect(refused).toHaveLength(1);
            expect(run.calls.at(-1)).toBe(refused[0]);
            // Held reads never leave: both records are decided with their groups unread.
            expect(held).toMatchObject({ decided: 2, unread: 2 });

            run.state.limited = false;
            run.state.now = new Date(START.getTime() + HOUR);
            vi.setSystemTime(run.state.now);
            expect(await run.fire()).toMatchObject({ decided: 2, unread: 0, remaining: 0 });
            expect(run.events.some(({ event }) => event === "sweepFailed")).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    }, 30_000);
});
