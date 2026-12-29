/**
 * The lane's failure honesty: a pass that threw, or whose read the allowance
 * refused, completes nothing and leaves one failure line, and `decide` itself
 * never throws.
 *
 * Failures here are injected through the externals seam, which is the one
 * this lane actually meets (`live externals unavailable`) and the one
 * whose throw the lane sees: a capability that throws is contained by
 * `decide()` and reported, never raised.
 *
 * One case here is not about failure at all: the delivery that is refused
 * because it names another repository. It sits with these because it is
 * the fourth way a delivery can end, and because what it must NOT do —
 * fail, or read a configuration — is what everything else in this file is about.
 *
 * What the shared box decides and writes down is `decide/item.test.ts`;
 * every case here drives the lane through the real one.
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
    toEngine,
    type Allowance,
    type ConfigSource,
    type Effect,
    type EngineCapability,
    type RepositoryRef,
} from "@hiero-hackers/automation-core";
import { Store } from "../../../src/store/index.js";
import { triageQueue } from "@hiero-hackers/automation-capabilities";
import { capture } from "@hiero-hackers/automation-testkit";
import { createDeliveries, type Delivery } from "../../../src/shell/inbound/deliveries.js";
import { createItemDecider } from "../../../src/shell/decide/item.js";
import type { Applier } from "../../../src/shell/apply/apply.js";
import type { ExternalsForDelivery } from "../../../src/shell/decide/externals.js";
import { stubbedExternals } from "../stubbed-externals.js";
import type { Log, ShellEvent } from "../../../src/shell/log.js";
import { spending, type Spending } from "../spending.js";

/**
 * Every lane here logs into one list, cleared per test. The event stream is
 * the run's only view of the lane, so several cases below assert on it rather
 * than on the store.
 */
let logged: ShellEvent[] = [];
const log: Log = (event) => logged.push(event);

const GUID = "94f5384a-ee9a-33a5-a3cd-6eb589fe2b7a";
const FIXTURE = capture("issues.opened.json").bytes();

/**
 * The repository the captured fixture names, and therefore the one every
 * lane here is configured to serve: a delivery from anywhere else is
 * now refused before anything is read, which is its own case below.
 */
const REPOSITORY = { owner: "scrubbed-1", repo: "scrubbed-2" } as const;

/** The issue that fixture opens, which is what every decision row here is about. */
const ITEM = { kind: "issue", number: 37 } as const;

// Maps awaitingTriage because triageQueue requires it: enabling without the
// mapping is now a configRejected, which has its own coverage in core.
const CONFIG_TEXT = `schemaVersion: 2
mode: dry-run
capabilities:
  triageQueue:
    enabled: true
    welcome: false
mappings:
  labels:
    awaitingTriage: "status: triage"
`;
const configSource: ConfigSource = {
    load: async () => ({ ok: true, document: { revision: "rev-test-1", text: CONFIG_TEXT } }),
};

const BASE = new Date("2026-08-07T10:00:00.000Z");

/** The captured event, as the run hands it to the lane. */
const DELIVERY: Delivery = {
    deliveryId: GUID,
    eventName: "issues",
    payload: FIXTURE,
    receivedAt: BASE.toISOString(),
};

let store: Store;
beforeEach(() => {
    logged = [];
    store = new Store();
});
/** Everything a case may vary about the lane and the box beneath it. */
interface Wiring {
    readonly capabilities: readonly EngineCapability[];
    readonly configSource: ConfigSource;
    readonly clock: () => Date;
    readonly repository?: RepositoryRef;
    readonly externals?: ExternalsForDelivery;
    readonly applier?: Applier;
    readonly allowance?: Allowance;
}

/** One lane over the REAL box, which is the only thing any case here drives. */
function laneWith(wiring: Wiring) {
    const repository = wiring.repository ?? REPOSITORY;
    const externals = wiring.externals ?? (() => stubbedExternals());
    return createDeliveries({
        capabilities: wiring.capabilities,
        lane: {
            configSource: wiring.configSource,
            decideItem: createItemDecider({
                store,
                capabilities: wiring.capabilities,
                externals,
                repository,
                clock: wiring.clock,
                ...(wiring.applier === undefined ? {} : { applier: wiring.applier }),
            }),
        },
        repository,
        log,
        clock: wiring.clock,
        ...(wiring.allowance === undefined ? {} : { allowance: wiring.allowance }),
    });
}

/** The healthy lane most cases want: one capability, and a clock that advances a second a call. */
function lane(capability: EngineCapability, firstTickMs = 1_000) {
    let tick = 0;
    return laneWith({
        capabilities: [capability],
        configSource,
        clock: () => new Date(BASE.getTime() + firstTickMs + 1000 * tick++),
    });
}

/** What the completion lines said about an undecided record, in order. */
function details(): (string | undefined)[] {
    return logged.flatMap((event) => (event.event === "deliveryCompleted" ? [event.detail] : []));
}

/** What the lane finished, as its own completion line names it (D173). */
function completions(): { readonly deliveryId: string; readonly kind: string }[] {
    return logged.flatMap((event) =>
        event.event === "deliveryCompleted"
            ? [{ deliveryId: event.deliveryId, kind: event.kind }]
            : [],
    );
}

const failures = () =>
    logged.flatMap((event) => (event.event === "deliveryAttemptFailed" ? [event] : []));

describe("a config source that cannot answer", () => {
    const withSource = (load: ConfigSource["load"], atMs = 1000) =>
        laneWith({
            capabilities: [toEngine(triageQueue)],
            configSource: { load },
            clock: () => new Date(BASE.getTime() + atMs),
        });

    /** Named or nameless, the file is broken and no redelivery can fix it. */
    it.each([["deadbeef"], [undefined]])(
        "completes a permanent defect at revision %s as configRejected",
        async (revision) => {
            const wedged = withSource(async () => ({
                ok: false,
                permanent: true,
                detail: "the config file is not valid UTF-8",
                ...(revision === undefined ? {} : { revision }),
            }));

            const outcome = await wedged.decide(DELIVERY);

            expect(completions()).toEqual([{ deliveryId: GUID, kind: "configRejected" }]);
            expect(details()[0]).toContain("the config file is not valid UTF-8");
            expect(outcome).toEqual({
                kind: "completed",
                record: "configRejected",
                detail: details()[0],
            });
        },
    );

    it("fails the delivery on a transient failure, and completes nothing", async () => {
        const failing = withSource(async () => ({
            ok: false,
            permanent: false,
            detail: "config read failed: transient",
        }));

        const outcome = await failing.decide(DELIVERY);

        expect(completions()).toEqual([]);
        expect(failures()).toEqual([
            {
                event: "deliveryAttemptFailed",
                deliveryId: GUID,
                detail: expect.stringContaining(
                    "configuration unavailable: config read failed: transient",
                ),
            },
        ]);
        expect(outcome).toEqual({ kind: "failed", detail: failures()[0]?.detail });
    });
});

describe("a delivery from another repository", () => {
    /** One lane serving `serves`, with every config read counted. */
    function servingLane(serves: { owner: string; repo: string }) {
        let reads = 0;
        return {
            reads: () => reads,
            lane: laneWith({
                capabilities: [toEngine(triageQueue)],
                configSource: {
                    load: async () => {
                        reads += 1;
                        return configSource.load();
                    },
                },
                repository: serves,
                clock: () => new Date(BASE.getTime() + 1000),
            }),
        };
    }

    it("completes as repositoryMismatch, having read nothing about it", async () => {
        const serving = servingLane({ owner: "some-other", repo: "repository" });

        const outcome = await serving.lane.decide(DELIVERY);

        expect(completions()).toEqual([{ deliveryId: GUID, kind: "repositoryMismatch" }]);
        expect(details()[0]).toMatch(/^expected some-other\/repository, observed /);
        expect(outcome).toEqual({
            kind: "completed",
            record: "repositoryMismatch",
            detail: details()[0],
        });
        // Not merely unused: never asked for. A config outage must not turn
        // a permanent property of the delivery into a failure.
        expect(serving.reads()).toBe(0);
        expect(failures()).toEqual([]);
    });

    it("holds a matching payload to nothing: GitHub's names are case-blind", async () => {
        const serving = servingLane({ owner: "Scrubbed-1", repo: "SCRUBBED-2" });

        const outcome = await serving.lane.decide(DELIVERY);

        expect(completions()).toEqual([{ deliveryId: GUID, kind: "decision" }]);
        // A decision says nothing more: the rows are its detail.
        expect(outcome).toEqual({ kind: "completed", record: "decision" });
    });

    /**
     * A payload that does not READABLY name a repository names no seams to
     * read, decide or write through, and every one of these shapes is a way
     * to fall short of naming one. `observed: "none"` is what each is worth.
     */
    it.each([
        ["not an object at all", "not json at all"],
        // `typeof null === "object"`, so null is the shape that reads as a
        // record to anything that forgets to say otherwise.
        ["a literal null", "null"],
        ["no repository", '{"action":"opened"}'],
        ["a repository that is not an object", '{"repository":"scrubbed-1/2"}'],
        ["no owner", '{"repository":{"name":"scrubbed-2"}}'],
        ["an owner without a login", '{"repository":{"owner":{},"name":"x"}}'],
        ["no name", '{"repository":{"owner":{"login":"scrubbed-1"}}}'],
    ])("refuses %s, having read nothing about it", async (_shape, payload) => {
        const serving = servingLane({ owner: "some-other", repo: "repository" });

        await serving.lane.decide({ ...DELIVERY, payload: Buffer.from(payload) });

        expect(completions()).toEqual([{ deliveryId: GUID, kind: "repositoryMismatch" }]);
        expect(details()[0]).toBe("expected some-other/repository, observed none");
        expect(serving.reads()).toBe(0);
    });
});

describe("a pass that threw", () => {
    it("leaves one failure line, completes nothing, and does not throw itself", async () => {
        const failing = laneWith({
            capabilities: [toEngine(triageQueue)],
            configSource,
            externals: () => {
                throw new Error("live externals unavailable");
            },
            clock: () => new Date(BASE.getTime() + 1000),
        });

        const outcome = await failing.decide(DELIVERY);

        expect(completions()).toEqual([]);
        expect(failures()).toEqual([
            {
                event: "deliveryAttemptFailed",
                deliveryId: GUID,
                detail: expect.stringContaining("live externals unavailable"),
            },
        ]);
        expect(outcome).toEqual({ kind: "failed", detail: failures()[0]?.detail });
        expect(store.ledger.decisionsOn(REPOSITORY, ITEM)).toEqual([]);
    });
});

/**
 * The lane's own share of GitHub's limits (D192). A delivery decided around a
 * read the allowance refused is NOT the answer to that delivery, so it is not
 * completed: it fails, naming the pool that refused.
 */
describe("a read this lane's allowance refused", () => {
    /** A lane charged one core read per delivery. */
    function charged(allowance: Spending) {
        return laneWith({
            capabilities: [toEngine(triageQueue)],
            configSource,
            externals: () => {
                allowance.charge("core");
                return stubbedExternals();
            },
            clock: () => new Date(BASE.getTime() + 1_000),
            allowance,
        });
    }

    it("fails the delivery, naming the pool, and decides once the window has rolled", async () => {
        // The cap is the fake's own record, so the case can open the window on it.
        const caps = { core: 0 };
        const allowance = spending(caps);
        const refusing = charged(allowance);

        const refused = await refusing.decide(DELIVERY);

        expect(completions()).toEqual([]);
        expect(failures()).toEqual([
            {
                event: "deliveryAttemptFailed",
                deliveryId: GUID,
                pool: "core",
                detail: expect.stringContaining("the webhook lane's core allowance refused a read"),
            },
        ]);
        expect(refused).toEqual({ kind: "failed", pool: "core", detail: failures()[0]?.detail });

        caps.core = 10;
        await refusing.decide(DELIVERY);

        expect(completions()).toEqual([{ deliveryId: GUID, kind: "decision" }]);
    });

    /** A throw around a refused read is still the pool's failure, and says so. */
    it("names the pool on a pass that threw after a read was refused", async () => {
        const allowance = spending({ core: 0 });
        const throwing = laneWith({
            capabilities: [toEngine(triageQueue)],
            configSource,
            externals: () => {
                allowance.charge("core");
                throw new Error("the read was refused");
            },
            clock: () => new Date(BASE.getTime() + 1_000),
            allowance,
        });

        const outcome = await throwing.decide(DELIVERY);

        expect(failures()).toMatchObject([
            { pool: "core", detail: expect.stringContaining("the read was refused") },
        ]);
        expect(outcome).toMatchObject({ kind: "failed", pool: "core" });
    });

    /** The refusal must be this delivery's own: an older one cannot keep the lane from finishing. */
    it("counts only what was refused while its own pass ran", async () => {
        const allowance = spending({ core: 0 });
        allowance.charge("core");
        expect(allowance.refusals()).toBe(1);

        const quiet = laneWith({
            capabilities: [toEngine(triageQueue)],
            configSource,
            clock: () => new Date(BASE.getTime() + 1_000),
            allowance,
        });

        await quiet.decide(DELIVERY);

        expect(completions()).toEqual([{ deliveryId: GUID, kind: "decision" }]);
        expect(failures()).toEqual([]);
    });
});

/**
 * What the lane makes of the box's two answers. The gate itself, and what a
 * wired applier is handed, are `decide/item.test.ts`; here the question is
 * only which record each answer becomes, and what the completion line names.
 */
describe("the two answers the box gives this lane", () => {
    const ACTIVE_CONFIG = CONFIG_TEXT.replace("mode: dry-run", "mode: active");

    /** An applier that reports one outcome per approved effect. */
    const applying: Applier = {
        applyAll: (effects: readonly Effect[]) =>
            Promise.resolve(
                effects.map((effect) => ({
                    effectId: effect.intent.idempotencyKey,
                    capability: effect.intent.capability,
                    operation: effect.intent.operation,
                    item: effect.intent.item,
                    outcome: "applied" as const,
                    code: null,
                    detail: null,
                })),
            ),
    };

    function withConfig(text: string, applier?: Applier) {
        return laneWith({
            capabilities: [toEngine(triageQueue)],
            configSource: {
                load: async () => ({ ok: true, document: { revision: "rev-a", text } }),
            },
            clock: () => new Date(BASE.getTime() + 1000),
            ...(applier === undefined ? {} : { applier }),
        });
    }

    it("still refuses active mode before deciding when nothing wired a write path", async () => {
        const outcome = await withConfig(ACTIVE_CONFIG).decide(DELIVERY);

        expect(completions()).toEqual([{ deliveryId: GUID, kind: "modeUnsupported" }]);
        expect(outcome).toEqual({
            kind: "completed",
            record: "modeUnsupported",
            detail: "active mode is unsupported by the runnable shell",
        });
    });

    /** A record kind is not added: what the applier made of the effects is a row. */
    it("stays a decision, and the applier's outcome is a row of its own", async () => {
        await withConfig(ACTIVE_CONFIG, applying).decide(DELIVERY);

        expect(completions()).toEqual([{ deliveryId: GUID, kind: "decision" }]);
        expect(store.ledger.decisionsOn(REPOSITORY, ITEM)).toContainEqual(
            expect.objectContaining({
                capability: "triageQueue",
                verdict: "applied",
                effectId: expect.any(String),
            }),
        );
    });

    /** One instant for the whole pass, so the rows cannot disagree with each other. */
    it("stamps every row the box wrote with the instant the lane read once", async () => {
        await lane(toEngine(triageQueue)).decide(DELIVERY);

        const rows = store.ledger.decisionsOn(REPOSITORY, ITEM);
        expect(rows.length).toBeGreaterThan(0);
        // The first tick, though the clock moved on with every call after it.
        expect(new Set(rows.map((row) => row.at))).toEqual(
            new Set([new Date(BASE.getTime() + 1000).toISOString()]),
        );
    });
});

/**
 * The one read the sweep borrows from this lane. It exists so a firing gates
 * on the same file a delivery would, rather than growing a second reader that
 * could disagree about whether a repository is still in active mode.
 */
describe("the configuration this lane reads", () => {
    const reading = (load: ConfigSource["load"]) =>
        laneWith({
            capabilities: [toEngine(triageQueue)],
            configSource: { load },
            clock: () => BASE,
        });

    /** The one line the lane left about a read that gave no configuration. */
    const unavailable = () => logged.filter((event) => event.event === "configurationUnavailable");

    it("answers with the parsed configuration, and leaves no line", async () => {
        expect(await reading(configSource.load).configuration()).toMatchObject({
            ok: true,
            config: { mode: "dry-run", revision: "rev-test-1" },
        });
        expect(unavailable()).toEqual([]);
    });

    it("answers that the file was rejected, with every error, in the value and the line", async () => {
        const broken = async () => ({
            ok: true as const,
            document: { revision: "rev-x", text: "schemaVersion: 9\nmode: sideways" },
        });

        const read = await reading(broken).configuration();

        expect(read).toMatchObject({ ok: false, reason: "rejected" });
        if (read.ok) return;
        expect(read.detail.split("; ").length).toBeGreaterThan(1);
        expect(read.detail).toMatch(/^[A-Za-z]+: \S/);
        expect(unavailable()).toEqual([
            { event: "configurationUnavailable", reason: "rejected", detail: read.detail },
        ]);
    });

    it("answers that the file was unreadable when the source could not be reached at all", async () => {
        const unreachable = async () => ({
            ok: false as const,
            permanent: false,
            detail: "config read failed: transient",
        });

        const read = await reading(unreachable).configuration();

        const detail = "configuration unavailable: config read failed: transient";
        expect(read).toEqual({ ok: false, reason: "unreadable", detail });
        expect(unavailable()).toEqual([
            { event: "configurationUnavailable", reason: "unreadable", detail },
        ]);
    });

    it("says what a source threw that was not an error", async () => {
        const read = await reading(() => Promise.reject("a bare string")).configuration();

        expect(read).toEqual({ ok: false, reason: "unreadable", detail: "a bare string" });
    });
});
