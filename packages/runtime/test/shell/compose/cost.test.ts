import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import type { RepositoryRef } from "@hiero-hackers/automation-core";
import { capture } from "@hiero-hackers/automation-testkit";
import { liveGitHub } from "../../../src/shell/compose/live.js";
import { createItemDecider } from "../../../src/shell/decide/item.js";
import { createDeliveries } from "../../../src/shell/inbound/deliveries.js";
import { sweepScheduleId } from "../../../src/shell/decide/schedule.js";
import type { ShellEvent } from "../../../src/shell/log.js";
import { createSweep } from "../../../src/shell/sweep/sweep.js";
import { Store, storedReads } from "../../../src/store/index.js";
import { HOUR, scriptedGitHub } from "./scripted-github.js";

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

function rehearsal(repositoryCount: number, poolLimit?: number) {
    const state = { now: START, enabled: false, deliveryCapabilities: "", limited: false };
    const github = scriptedGitHub({
        now: () => state.now,
        config: () => configText(state),
        ...(poolLimit === undefined ? {} : { poolLimit }),
        secondaryLimited: (route) =>
            state.limited && route !== "/contents/sdk-automations.yml" && route !== "/issues",
    });
    const events: ShellEvent[] = [];
    const repositories = Array.from({ length: repositoryCount }, (_, index) => ({
        owner: "fixture",
        repo: `repo-${String(index).padStart(3, "0")}`,
    }));
    const store = new Store();
    const clock = () => state.now;
    const built = liveGitHub({
        token: {
            value: "fixture-token",
            grants: ["contents:read", "issues:write", "pull_requests:read"],
            expiresAt: new Date("2099-01-01T00:00:00Z"),
        },
        identity: { appId: "15368", botLogin: "github-actions[bot]" },
        writes: false,
        clock,
        knownCapabilities: CAPABILITIES.map(({ declaration }) => declaration),
        ownWrites: () => () => [],
        log: (event) => events.push(event),
    });
    const servingFor = (repository: RepositoryRef) => {
        const seams = built.seamsFor(repository);
        return {
            ...seams,
            decideItem: createItemDecider({
                store,
                repository,
                capabilities: CAPABILITIES,
                externals: seams.externals,
                clock,
            }),
        };
    };
    /** The delivery lane of a run serving `repository`. */
    const deliveriesFor = (repository: RepositoryRef) =>
        createDeliveries({
            capabilities: CAPABILITIES,
            lane: servingFor,
            repository,
            allowance: built.allowance,
            clock,
            log: (event) => events.push(event),
        });
    const sweeps = repositories.map((repository) => {
        const serving = servingFor(repository);
        return createSweep({
            reads: storedReads(),
            capabilities: CAPABILITIES,
            repository,
            processor: {
                ...serving,
                configuration: () =>
                    deliveriesFor(repository).configuration(repository, serving.configSource),
            },
            clock,
            writeCap: 20,
            allowance: built.allowance,
            log: (event) => events.push(event),
        });
    });
    /** The cursor a repository's last firing reported, as its next one is handed it. */
    const carried = (repository: RepositoryRef): number | null => {
        const id = sweepScheduleId(repository);
        const last = events
            .filter((event) => event.event === "sweepFinished")
            .filter((event) => event.scheduleId === id)
            .at(-1);
        return last?.resumeAfter ?? null;
    };
    /** Every repository fired once, in order, under the one allowance. */
    const fireAll = async (): Promise<void> => {
        for (const [index, repository] of repositories.entries()) {
            await sweeps[index]!.fire({
                dueAt: state.now.toISOString(),
                resumeAfter: carried(repository),
            });
        }
    };
    return {
        state,
        store,
        fireAll,
        built,
        deliveriesFor,
        events,
        ...github,
    };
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
            paths: [
                "/contents/sdk-automations.yml",
                "/pulls/38/files",
                "/pulls/38",
                "/contents/sdk-automations.yml",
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
            const run = rehearsal(0);
            run.state.deliveryCapabilities = `  ${name}:\n    enabled: true\n${settings}`;
            const deliveryId = "00000000-0000-4000-8000-000000000001";
            await run.deliveriesFor(repository).decide({
                deliveryId,
                eventName: event,
                payload: payload(),
                receivedAt: START.toISOString(),
            });
            expect(run.events.filter(({ event }) => event === "deliveryCompleted")).toMatchObject([
                { deliveryId, kind: "decision" },
            ]);
            expect(run.calls.map(({ path }) => path.replace(/^\/repos\/[^/]+\/[^/]+/, ""))).toEqual(
                paths,
            );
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

    it("measures disabled, newly enabled and warm inactivity on an existing repository", async () => {
        const run = rehearsal(1);
        await run.fireAll();
        expect(run.cost()).toEqual({ requests: 1, core: 1, graphql: 0 });

        run.state.enabled = true;
        run.state.now = new Date(START.getTime() + HOUR);
        await run.fireAll();
        expect(run.cost(1)).toEqual({ requests: 10, core: 9, graphql: 1 });

        run.state.now = new Date(START.getTime() + 2 * HOUR);
        await run.fireAll();
        expect(run.cost(11)).toEqual({ requests: 2, core: 0, graphql: 0 });
        expect(run.events.filter(({ event }) => event === "sweepFinished")).toMatchObject([
            { decided: 0 },
            { decided: 2, unread: 0, reused: 0, writes: 0 },
            { decided: 2, unread: 0, reused: 2, writes: 0 },
        ]);
        expect(run.events.some(({ event }) => event === "sweepFailed")).toBe(false);
    });

    it("stops a fleet's sweep at the first secondary limit and reads again after it", async () => {
        // The HTTP client keeps the wall clock, so the hold's end is moved on that clock too.
        vi.useFakeTimers({ toFake: ["Date"], now: START });
        const run = rehearsal(20);
        run.state.enabled = true;
        run.state.limited = true;
        try {
            await run.fireAll();
            const refused = run.calls.filter(({ status }) => status === 403);
            expect(refused).toHaveLength(1);
            expect(run.calls.at(-1)).toBe(refused[0]);

            run.state.limited = false;
            run.state.now = new Date(START.getTime() + HOUR);
            vi.setSystemTime(run.state.now);
            await run.fireAll();
            const decided = run.events
                .filter((event) => event.event === "sweepFinished")
                .slice(-20)
                .filter(({ decided }) => decided === 2);
            expect(decided).toHaveLength(20);
            expect(run.events.some(({ event }) => event === "sweepFailed")).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    }, 30_000);

    it("bounds a hundred-repository onboarding burst and resumes across windows", async () => {
        const run = rehearsal(100, 400);
        run.state.enabled = true;
        for (let window = 0; window < 3; window += 1) {
            run.state.now = new Date(START.getTime() + window * HOUR);
            const from = run.calls.length;
            await run.fireAll();
            expect(run.cost(from).core).toBeLessThanOrEqual(400);
            expect(run.cost(from).graphql).toBeLessThanOrEqual(400);
            expect(run.built.allowance.spent()).toEqual({
                core: run.cost(from).core,
                graphql: run.cost(from).graphql,
                mutations: 0,
            });
            if (window === 0) expect(run.cost(from).core).toBe(400);
        }
        const completed = run.events
            .filter((event) => event.event === "sweepFinished")
            .filter(({ remaining, decided }) => remaining === 0 && decided > 0);
        expect(new Set(completed.map(({ scheduleId }) => scheduleId)).size).toBe(100);
        expect(run.events.some(({ event }) => event === "sweepFailed")).toBe(false);
    }, 30_000);
});
