/**
 * The sweep, from one firing to one decision per open item.
 *
 * Two halves. The first drives the driver against a SCRIPTED reader, because
 * what the driver owns is order and honesty — pull requests before issues, the
 * inverse links built from their reads, one decision per record, a last line
 * whatever happened — and a scripted reader is the only way to
 * place a failed group exactly where a case is about it.
 *
 * The second wires the REAL reader over recorded GitHub responses into the REAL
 * box with the real `inactivity` capability, and reads what arrived at
 * `decide()` off the report it produced: the issue record judged (its groups
 * were read) and the pull-request record skipped `factsUnread` (its `review`
 * group was not). That is the whole contract of this phase in one case.
 *
 * It sits beside the driver it covers, and reaches the adapter's real reader
 * and its fake under the one allowance `adapter-imported-at-shell-main-only`
 * carries for this directory: the sweep is the seam between the two, and the
 * barrel is how it crosses, the way the composition root does.
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
    UNREAD,
    type Allowance,
    type ConfigSource,
    type EngineCapability,
    type IssueFacts,
    type ItemRef,
    type NeededGroups,
    type PullRequestFacts,
    type RepositoryConfig,
} from "@hiero-hackers/automation-core";
import { CAPABILITIES, inactivity } from "@hiero-hackers/automation-capabilities";
import { createFactsReader, orderingEvidenceSource } from "../../../src/adapter/index.ts";
import {
    createDeliveries,
    createItemDecider,
    createSweep,
    SWEEP_WRITE_CALLS,
    sweepScheduleId,
    type ConfigurationRead,
    type Decided,
    type EffectOutcome,
    type Fired,
    type Firing,
    type ItemInput,
    type ShellEvent,
    type SweepFacts,
    type SweepFactsSource,
    type SweepProcessor,
    type SweptItem,
    type SweptItems,
} from "../../../src/shell/index.ts";
import { parsedConfig } from "../parsed-config.ts";
import { stubbedExternals } from "../stubbed-externals.ts";
import { Store, storedReads, type StoredReads } from "../../../src/store/index.ts";
import { spending, type Spending } from "../spending.ts";
import {
    httpHarness,
    installationToken,
    success,
    type ResponseStep,
} from "../../adapter/harness.ts";

const REPOSITORY = { owner: "hiero-hackers", repo: "sdk-automations" } as const;
const SCHEDULE = sweepScheduleId(REPOSITORY);
const DUE_AT = "2026-09-09T00:00:00.000Z";
const NOW = new Date("2026-09-09T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60_000;

const ISSUE: ItemRef = { kind: "issue", number: 12 };
const PULL: ItemRef = { kind: "pullRequest", number: 34 };

const CONFIG_TEXT = `schemaVersion: 2
mode: dry-run
capabilities:
  inactivity:
    enabled: true
    remindAfter: 14d
    reap:
      after: 21d
    issues:
      enabled: true
      reap:
        enabled: true
    pullRequests:
      enabled: true
mappings:
  commands:
    working: "/working"
`;

const configFrom = (text: string, capabilities: readonly EngineCapability[]): RepositoryConfig =>
    parsedConfig(text, capabilities, "rev-sweep-1");

let store: Store;
/** The stored reads every sweep in a case shares, as one run's firings would. */
let reads: StoredReads;
let logged: ShellEvent[];

beforeEach(() => {
    store = new Store();
    reads = storedReads();
    logged = [];
});

const log = (event: ShellEvent): void => {
    logged.push(event);
};

const events = (name: ShellEvent["event"]): ShellEvent[] =>
    logged.filter((event) => event.event === name);

/** A firing from the top of the list, at an instant no clock in this file reads. */
const FIRING: Firing = { dueAt: DUE_AT, resumeAfter: null };

/** The cursor the last firing reported, which is what the next one is handed (D248). */
const carried = (): number | null => {
    const last = events("sweepFinished").at(-1);
    return last?.event === "sweepFinished" ? last.resumeAfter : null;
};

/** The half of a processor a case scripts; its reader is supplied beside it. */
type Deciding = Omit<SweepProcessor, "facts">;

const sweeping = (processor: Deciding, facts: SweepFactsSource): SweepProcessor => ({
    ...processor,
    facts,
});

/** A sweep over the suite's reads and log, at `NOW` on a fresh allowance, unless a case says otherwise. */
const sweepOver = (
    processor: SweepProcessor,
    more: Partial<Parameters<typeof createSweep>[0]> = {},
) =>
    createSweep({
        reads,
        capabilities: CAPABILITIES,
        repository: REPOSITORY,
        processor,
        clock: () => NOW,
        writeCap: SWEEP_WRITE_CALLS,
        allowance: spending(),
        log,
        ...more,
    });

// ─── The scripted halves ─────────────────────────────────────────────

const listedItem = (item: ItemRef): SweptItem => ({
    item,
    author: "opener",
    labels: [],
    assignees: ["ada"],
    closedBy: null,
    updatedAt: new Date("2026-09-01T00:00:00.000Z"),
    entry: { locked: false },
});

const CLOCK = [
    { login: "ada", assignedAt: new Date("2026-08-01T00:00:00.000Z"), lastWorkingAt: null },
];

const POSITION = {
    kind: "position",
    state: { meaning: null, blocked: false, closedBy: null },
    ignored: [],
} as const;

/** What a scripted reader is told to answer with; everything else is read. */
interface Script {
    readonly items?: SweptItems;
    /** The issues one pull request closes, or `"unread"` for a query that failed. */
    readonly closes?: readonly ItemRef[] | "unread";
}

interface ScriptedReader {
    readonly facts: (config: RepositoryConfig) => SweepFacts;
}

function scriptedReader(script: Script = {}): ScriptedReader {
    const facts = (_config: RepositoryConfig): SweepFacts => ({
        openItems: () =>
            Promise.resolve(
                script.items ?? { ok: true, items: [listedItem(ISSUE), listedItem(PULL)] },
            ),
        linksFor: (numbers) =>
            Promise.resolve(new Map(numbers.map((number) => [number, script.closes ?? [ISSUE]]))),
        issueFacts: (listed, links) => {
            const record: IssueFacts = {
                kind: "issue",
                repository: REPOSITORY,
                item: listed.item,
                observedAt: NOW,
                trigger: { kind: "sweep" },
                author: listed.author,
                actor: null,
                locked: false,
                arrival: null,
                skills: [],
                position: POSITION,
                assignees: CLOCK,
                links: links === UNREAD ? UNREAD : { openPullRequests: links },
                command: UNREAD,
            };
            return Promise.resolve(record);
        },
        pullRequestFacts: (listed, _openIssues, closes) => {
            const record: PullRequestFacts = {
                kind: "pullRequest",
                repository: REPOSITORY,
                item: listed.item,
                observedAt: NOW,
                trigger: { kind: "sweep" },
                author: listed.author,
                actor: null,
                position: POSITION,
                assignees: CLOCK,
                links:
                    closes === "unread"
                        ? UNREAD
                        : { issues: closes.map((item) => ({ item, assignees: CLOCK })) },
                // Never filled: the three reads it is built from are unconfirmed.
                review: UNREAD,
                readiness: { draft: false, openedAt: new Date("2026-07-01T00:00:00.000Z") },
            };
            return Promise.resolve(record);
        },
    });
    return { facts };
}

/** One call the driver made on the shared box, as the box's own signature takes it. */
interface Handed {
    readonly input: Extract<ItemInput, { kind: "facts" }>;
    readonly config: RepositoryConfig;
    readonly at: string;
    readonly allowance: Allowance | undefined;
}

interface ScriptedProcessor {
    readonly processor: Deciding;
    readonly decided: Handed[];
}

/** What one decided swept item comes back as, carrying what became of its effects. */
const decidedAs = (config: RepositoryConfig, outcomes: readonly EffectOutcome[]): Decided => ({
    kind: "decided",
    report: {
        revision: config.revision,
        mode: config.mode,
        repository: REPOSITORY,
        findings: [],
    },
    outcomes,
});

/** Every call recorded, with the facts arm narrowed: the sweep sends no deliveries. */
function handedIn(
    decided: Handed[],
): (...args: Parameters<SweepProcessor["decideItem"]>) => Handed {
    return (input, config, at, allowance) => {
        expect(input.kind, "the sweep decides fact records").toBe("facts");
        const handed = {
            input: input as Extract<ItemInput, { kind: "facts" }>,
            config,
            at,
            allowance,
        };
        decided.push(handed);
        return handed;
    };
}

/** The file as a lane read it: `null` is a read that failed. */
const readAs = (config: RepositoryConfig | null): ConfigurationRead =>
    config === null
        ? { ok: false, reason: "unreadable", detail: "the file could not be read" }
        : { ok: true, config };

function scriptedProcessor(
    config: RepositoryConfig | null,
    onFacts?: () => never,
): ScriptedProcessor {
    const decided: Handed[] = [];
    const record = handedIn(decided);
    return {
        decided,
        processor: {
            configuration: () => Promise.resolve(readAs(config)),
            decideItem: (...args) => {
                record(...args);
                onFacts?.();
                return Promise.resolve(decidedAs(args[1], []));
            },
        },
    };
}

interface Driven {
    readonly reader: ScriptedReader;
    readonly decided: Handed[];
    /** What each firing told the reader to read (D195). */
    readonly groups: NeededGroups[];
    run(): Promise<Fired>;
}

function driven(script: Script = {}, config = configFrom(CONFIG_TEXT, CAPABILITIES)): Driven {
    const reader = scriptedReader(script);
    const { processor, decided } = scriptedProcessor(config);
    const groups: NeededGroups[] = [];
    const sweep = sweepOver(
        sweeping(processor, (given, needed) => {
            groups.push(needed);
            return reader.facts(given);
        }),
    );
    return { reader, decided, groups, run: () => sweep.fire(FIRING) };
}

// ─── The driver ──────────────────────────────────────────────────────

describe("one firing", () => {
    it("builds one record per open item and hands each to the box once", async () => {
        const { decided, run } = driven();

        await run();

        // Number order, whatever the kind: what a firing read is a prefix of the list.
        expect(decided.map(({ input }) => input.facts.item)).toEqual([ISSUE, PULL]);
        expect(decided.every(({ input }) => input.scheduleId === SCHEDULE)).toBe(true);
        expect(decided.map(({ input }) => input.facts.trigger)).toEqual([
            { kind: "sweep" },
            { kind: "sweep" },
        ]);
        expect(decided.every(({ at }) => at === DUE_AT)).toBe(true);
    });

    it("tells the reader which groups this repository's enabled capabilities need", async () => {
        const { groups, run } = driven();

        await run();

        // `inactivity` is the one sweep capability; its pull-request ladder
        // never reads `links`, so the sweep does not read them there (D214).
        expect(groups).toEqual([
            {
                issue: ["assignees", "links"],
                pullRequest: ["assignees", "review", "readiness"],
            },
        ]);
    });

    it("gives each issue the pull requests that close it, from the sweep's own reads", async () => {
        const { decided, run } = driven();

        // The pull request is read after the issue, so the links are completed once
        // every pull request this firing read is in.
        await run();

        expect(decided[0]?.input.facts.links).toEqual({ openPullRequests: [PULL] });
    });

    it("gives an issue nothing closes an empty list, which is a read answer", async () => {
        const { decided, run } = driven({ closes: [] });

        await run();

        expect(decided[0]?.input.facts.links).toEqual({ openPullRequests: [] });
    });

    it("leaves every issue's links unread when one pull request's links were not read, and its own too", async () => {
        const { decided, run } = driven({ closes: "unread" });

        await run();

        expect(decided.map(({ input }) => input.facts.links)).toEqual([UNREAD, UNREAD]);
    });

    it("says when it started and what it read, in two lines, and returns the same numbers", async () => {
        const fired = await driven().run();

        expect(events("sweepClaimed")).toEqual([
            {
                event: "sweepClaimed",
                scheduleId: "sweep:hiero-hackers/sdk-automations",
                dueAt: DUE_AT,
            },
        ]);
        // The scripted pull request never reads `review`, a group its kind needs.
        expect(fired).toEqual({
            swept: {
                items: 2,
                decided: 2,
                unread: 1,
                writes: 0,
                heldBack: 0,
                remaining: 0,
                stoppedBy: null,
                resumeAfter: null,
                reused: 0,
                spent: { core: 0, graphql: 0, mutations: 0 },
                deferred: false,
            },
            stopped: null,
            failure: null,
        });
        expect(events("sweepFinished")).toEqual([
            { event: "sweepFinished", scheduleId: SCHEDULE, ...fired.swept },
        ]);
    });
});

describe("a firing that reads nothing", () => {
    it("says the list was unreadable, and still says it finished", async () => {
        const { decided, run } = driven({
            items: { ok: false, detail: "GitHub refused the read" },
        });

        const fired = await run();

        expect(decided).toEqual([]);
        expect(events("sweepUnreadable")).toMatchObject([
            { scheduleId: SCHEDULE, detail: "GitHub refused the read" },
        ]);
        expect(events("sweepFinished")).toMatchObject([{ items: 0, decided: 0 }]);
        expect(fired).toMatchObject({
            swept: { items: 0, decided: 0 },
            stopped: { kind: "sweepUnreadable", detail: "GitHub refused the read" },
            failure: null,
        });
    });

    it("reads no item when the configuration could not be read, and reports that read", async () => {
        const reader = scriptedReader();
        const { processor, decided } = scriptedProcessor(null);
        const allowance = spending();
        const configuration = (): Promise<ConfigurationRead> => {
            allowance.charge("core");
            return processor.configuration();
        };
        const sweep = sweepOver(sweeping({ ...processor, configuration }, reader.facts), {
            allowance,
        });

        const fired = await sweep.fire(FIRING);

        expect(decided).toEqual([]);
        expect(events("sweepFinished")).toMatchObject([
            { items: 0, spent: { core: 1, graphql: 0, mutations: 0 } },
        ]);
        expect(fired).toEqual({
            swept: expect.objectContaining({
                items: 0,
                spent: { core: 1, graphql: 0, mutations: 0 },
            }),
            stopped: {
                kind: "configurationUnavailable",
                reason: "unreadable",
                detail: "the file could not be read",
            },
            failure: null,
        });
    });

    it("reads no item when the repository enables no clock-driven capability", async () => {
        const { decided, run } = driven(
            {},
            configFrom("schemaVersion: 2\nmode: dry-run\n", CAPABILITIES),
        );

        const fired = await run();

        expect(decided).toEqual([]);
        expect(events("sweepFinished")).toMatchObject([{ items: 0 }]);
        expect(fired).toMatchObject({ swept: { items: 0 }, stopped: null, failure: null });
    });

    it("contains a decision that threw, and still says it finished", async () => {
        const reader = scriptedReader();
        const { processor } = scriptedProcessor(configFrom(CONFIG_TEXT, CAPABILITIES), () => {
            throw new Error("the store is closed");
        });
        const sweep = sweepOver(sweeping(processor, reader.facts));

        const fired = await sweep.fire(FIRING);

        expect(events("sweepFailed")).toMatchObject([
            { detail: expect.stringContaining("closed") },
        ]);
        expect(fired.stopped).toBeNull();
        expect(events("sweepFailed")).toEqual([{ event: "sweepFailed", detail: fired.failure }]);
        expect(fired.failure).toMatch(/^Error: the store is closed\n/);
        expect(events("sweepFinished")).toMatchObject([{ items: 0, decided: 0 }]);
    });
});

// ─── The write cap ───────────────────────────────────────────────────

/** One approved effect's outcome, as the applier reports it for a swept item. */
const effectOn = (
    item: ItemRef,
    outcome: EffectOutcome["outcome"],
    code: EffectOutcome["code"] = null,
): EffectOutcome => ({
    effectId: `effect:${item.kind}#${String(item.number)}`,
    capability: "inactivity",
    operation: "postManagedComment",
    item,
    outcome,
    code,
    detail: null,
});

interface Writing {
    readonly processor: Deciding;
    /** Every call the firing handed down, to see whether they shared one allowance. */
    readonly handed: Handed[];
    /** The item numbers a write landed on, in order. */
    readonly written: number[];
}

/**
 * A box that spends the tick's mutation lane the way the applier does: one write
 * per item nothing has written to, nothing for one already written, and a
 * `sweepWriteCap` refusal once the lane is spent.
 */
function writing(config: RepositoryConfig): Writing {
    const handed: Handed[] = [];
    const record = handedIn(handed);
    const written: number[] = [];
    return {
        handed,
        written,
        processor: {
            configuration: () => Promise.resolve(readAs(config)),
            decideItem: (...args) => {
                const { input, config: under, allowance } = record(...args);
                const { item } = input.facts;
                if (written.includes(item.number)) {
                    return Promise.resolve(decidedAs(under, [effectOn(item, "already")]));
                }
                if (allowance === undefined || allowance.exhausted() === "mutations") {
                    return Promise.resolve(
                        decidedAs(under, [effectOn(item, "refused", "sweepWriteCap")]),
                    );
                }
                (allowance as Spending).charge("mutations");
                written.push(item.number);
                return Promise.resolve(decidedAs(under, [effectOn(item, "applied")]));
            },
        },
    };
}

describe("the writes one firing may send", () => {
    it("sends up to the cap, carries the rest, and decides them again next firing", async () => {
        const items = [12, 13, 14].map((number) => listedItem({ kind: "issue", number }));
        const reader = scriptedReader({ items: { ok: true, items } });
        const { processor, handed, written } = writing(configFrom(CONFIG_TEXT, CAPABILITIES));
        const allowance = spending();
        let now = NOW;
        const sweep = sweepOver(sweeping(processor, reader.facts), {
            clock: () => now,
            writeCap: 2,
            allowance,
        });

        await sweep.fire(FIRING);

        expect(written).toEqual([12, 13]);
        expect(events("sweepFinished")).toMatchObject([
            { items: 3, decided: 3, writes: 2, heldBack: 1 },
        ]);
        // One allowance for the tick, not one per record.
        expect(new Set(handed.map((call) => call.allowance)).size).toBe(1);

        now = new Date(NOW.getTime() + DAY_MS);
        await sweep.fire(FIRING);

        // Nothing was journalled for the item held back, so its act stands.
        expect(written).toEqual([12, 13, 14]);
        expect(events("sweepFinished")[1]).toMatchObject({ writes: 1, heldBack: 0 });
    });

    it("counts no write for a record that never reached a write path", async () => {
        const reader = scriptedReader();
        const allowance = spending();
        const sweep = sweepOver(
            sweeping(
                {
                    configuration: () =>
                        Promise.resolve(readAs(configFrom(CONFIG_TEXT, CAPABILITIES))),
                    // A box with no write path answers an active file this way.
                    decideItem: () =>
                        Promise.resolve({
                            kind: "modeUnsupported",
                            reason: "active mode is unsupported by the runnable shell",
                        }),
                },
                reader.facts,
            ),
            {
                writeCap: 2,
                allowance,
            },
        );

        await sweep.fire(FIRING);

        expect(events("sweepFinished")).toMatchObject([{ decided: 2, writes: 0, heldBack: 0 }]);
    });
});

// ─── The allowance ───────────────────────────────────────────────────

/** Five open issues, listed out of order: the numbers a cursor walks through (D170). */
const FIVE: readonly SweptItem[] = [13, 11, 15, 12, 14].map((number) =>
    listedItem({ kind: "issue", number }),
);

/** What a firing spent, as `sweepFinished` reports it: reads are core requests. */
const CORE = (core: number): { core: number; graphql: number; mutations: number } => ({
    core,
    graphql: 0,
    mutations: 0,
});

/** What the counted reader below charges: one for the list, one for the links, two for an item. */
const LIST_COST = 1;
const LINKS_COST = 1;
const ITEM_COST = 2;

interface Budgeted {
    /** The item numbers handed to the box, across every firing, in order. */
    read(): number[];
    facts(): Array<IssueFacts | PullRequestFacts>;
    readonly cost: { item: number };
    readonly allowance: Spending;
    /** The issue after whose reads GitHub's window rolls, mid-firing; `null` rolls none. */
    readonly window: { rollsAfter: number | null };
    /** What the next firing's list answers; a case may make it unreadable. */
    readonly listing: { items: SweptItems };
    /** Fire once, `days` days on, resumed where the last firing stopped. */
    fire(days: number): Promise<Fired>;
}

/** One sweep under an allowance of `coreCap` requests, fired as often as a case likes. */
function budgeted(coreCap: number, items: readonly SweptItem[] = FIVE): Budgeted {
    const listing: { items: SweptItems } = { items: { ok: true, items } };
    const { processor, decided } = scriptedProcessor(configFrom(CONFIG_TEXT, CAPABILITIES));
    const cost = { item: ITEM_COST };
    const window: { rollsAfter: number | null } = { rollsAfter: null };
    const allowance = spending({ core: coreCap });
    /** The scripted reader, charging what the live one's reads would cost. */
    const counted = (config: RepositoryConfig): SweepFacts => {
        const reader = scriptedReader(listing).facts(config);
        const spend = (cost: number): void => {
            allowance.charge("core", cost);
        };
        return {
            openItems: () => {
                spend(LIST_COST);
                return reader.openItems();
            },
            // One POST for the whole list, and none at all when no pull request is listed.
            linksFor: (numbers) => {
                if (numbers.length > 0) spend(LINKS_COST);
                return reader.linksFor(numbers);
            },
            issueFacts: (listed, links) => {
                spend(cost.item);
                if (listed.item.number === window.rollsAfter) allowance.openWindow();
                return reader.issueFacts(listed, links);
            },
            pullRequestFacts: (listed, openIssues, closes) => {
                spend(cost.item);
                return reader.pullRequestFacts(listed, openIssues, closes);
            },
        };
    };
    let now = NOW;
    const sweep = sweepOver(sweeping(processor, counted), {
        clock: () => now,
        allowance,
    });
    return {
        read: () => decided.map(({ input }) => input.facts.item.number),
        facts: () => decided.map(({ input }) => input.facts),
        cost,
        allowance,
        window,
        listing,
        fire: (days) => {
            now = new Date(NOW.getTime() + days * DAY_MS);
            // A day apart: GitHub's own window has rolled between these firings (D192).

            allowance.openWindow();
            return sweep.fire({ dueAt: DUE_AT, resumeAfter: carried() });
        },
    };
}

describe("the requests one firing may spend", () => {
    it("leaves the repository untouched when the allowance was spent before it fired", async () => {
        const allowance = spending({ core: 1 });
        allowance.charge("core");
        const { processor } = scriptedProcessor(configFrom(CONFIG_TEXT, CAPABILITIES));
        let configured = 0;
        const sweep = sweepOver(
            sweeping(
                {
                    ...processor,
                    configuration: () => {
                        configured += 1;
                        return processor.configuration();
                    },
                },
                scriptedReader().facts,
            ),
            {
                allowance,
            },
        );

        await sweep.fire({ dueAt: DUE_AT, resumeAfter: 12 });

        expect(configured).toBe(0);
        // The cursor it was handed is the one it hands on.
        expect(events("sweepFinished")).toMatchObject([
            { items: 0, deferred: true, resumeAfter: 12, spent: CORE(0) },
        ]);
    });

    it("stops after the configuration when reading it spent the allowance", async () => {
        const allowance = spending({ core: 1 });
        const { processor } = scriptedProcessor(configFrom(CONFIG_TEXT, CAPABILITIES));
        let listed = 0;
        const sweep = sweepOver(
            sweeping(
                {
                    ...processor,
                    configuration: () => {
                        allowance.charge("core");
                        return processor.configuration();
                    },
                },
                (config) => {
                    listed += 1;
                    return scriptedReader().facts(config);
                },
            ),
            {
                allowance,
            },
        );

        await sweep.fire({ dueAt: DUE_AT, resumeAfter: 12 });

        expect(listed).toBe(0);
        expect(events("sweepFinished")).toMatchObject([
            { items: 0, deferred: true, resumeAfter: 12, spent: CORE(1) },
        ]);
    });

    /**
     * The links of every LISTED pull request are read before the walk, so what the
     * walk reached decides nothing about them: a firing cut short at item three
     * still answers item two's links, from a pull request it never built a record for.
     */
    it("answers an issue's links though the firing stopped before the pull request", async () => {
        const mixed = [11, 12, 13, 14, 15].map((number) =>
            listedItem({ kind: number === 13 ? "pullRequest" : "issue", number }),
        );
        const firing = budgeted(LIST_COST + LINKS_COST + 2 * ITEM_COST, mixed);

        await firing.fire(0);

        expect(firing.read()).toEqual([11, 12]);
        expect(firing.facts().map((facts) => facts.links)).toEqual([
            { openPullRequests: [] },
            { openPullRequests: [{ kind: "pullRequest", number: 13 }] },
        ]);
    });

    it("stops at the budget in number order, says what remains, and keeps the cursor", async () => {
        // The list and two items: the third would be read past the budget.
        const firing = budgeted(LIST_COST + 2 * ITEM_COST);

        await firing.fire(0);

        // The two LOWEST numbers, though the list arrived in neither order.
        expect(firing.read()).toEqual([11, 12]);
        expect(events("sweepPartial")).toEqual([
            {
                event: "sweepPartial",
                scheduleId: SCHEDULE,
                read: 2,
                remaining: 3,
                stoppedBy: "allowance",
                resumeAfter: 12,
                requests: 5,
            },
        ]);
        expect(events("sweepFinished")).toMatchObject([
            {
                items: 5,
                decided: 2,
                remaining: 3,
                stoppedBy: "allowance",
                resumeAfter: 12,
                spent: CORE(5),
            },
        ]);
        expect(carried()).toBe(12);
        // It stopped at the cap: the third item was never asked for, so nothing was turned away.
        expect(firing.allowance.refusals()).toBe(0);
    });

    it("reports every request of a firing GitHub's window rolled under", async () => {
        const firing = budgeted(100);
        firing.allowance.charge("graphql", 7);
        firing.window.rollsAfter = 13;

        await firing.fire(0);

        expect(events("sweepFinished")).toMatchObject([
            { decided: 5, spent: CORE(LIST_COST + 5 * ITEM_COST) },
        ]);
    });

    it("does not keep or skip an item whose reads crossed the cap", async () => {
        const firing = budgeted(LIST_COST + ITEM_COST + 1);

        await firing.fire(0);

        expect(firing.read()).toEqual([11]);
        expect(events("sweepFinished")).toMatchObject([
            { decided: 1, remaining: 4, resumeAfter: 11, spent: CORE(4) },
        ]);

        await firing.fire(1);

        expect(firing.read()).toEqual([11, 12]);
    });

    it("keeps an existing cursor when the first resumed item crosses the cap", async () => {
        const firing = budgeted(LIST_COST + ITEM_COST);

        await firing.fire(0);
        firing.cost.item = ITEM_COST + 1;
        await firing.fire(1);

        expect(firing.read()).toEqual([11]);
        expect(events("sweepFinished")[1]).toMatchObject({
            decided: 0,
            remaining: 4,
            resumeAfter: 11,
            spent: CORE(3),
        });

        firing.cost.item = ITEM_COST;
        await firing.fire(2);

        expect(firing.read()).toEqual([11, 12]);
    });

    it("reads the next two from the cursor on the next firing", async () => {
        const firing = budgeted(5);

        await firing.fire(0);
        await firing.fire(1);

        expect(firing.read()).toEqual([11, 12, 13, 14]);
        expect(events("sweepPartial")[1]).toMatchObject({
            read: 2,
            remaining: 1,
            resumeAfter: 14,
            requests: 5,
        });
        expect(carried()).toBe(14);
    });

    it("clears the cursor on the firing that finishes the list, and starts over", async () => {
        const firing = budgeted(5);

        await firing.fire(0);
        await firing.fire(1);
        await firing.fire(2);

        expect(firing.read()).toEqual([11, 12, 13, 14, 15]);
        // Nothing remained, so the third firing says nothing about a cursor.
        expect(events("sweepPartial")).toHaveLength(2);
        expect(events("sweepFinished")[2]).toMatchObject({
            items: 5,
            decided: 1,
            remaining: 0,
            resumeAfter: null,
            spent: CORE(LIST_COST + ITEM_COST),
        });
        expect(carried()).toBeNull();
    });

    it("reads the whole list in one firing when the budget reaches it", async () => {
        const firing = budgeted(LIST_COST + 5 * ITEM_COST);

        await firing.fire(0);

        expect(firing.read()).toEqual([11, 12, 13, 14, 15]);
        expect(events("sweepPartial")).toEqual([]);
        expect(events("sweepFinished")).toMatchObject([
            { decided: 5, remaining: 0, resumeAfter: null, spent: CORE(11) },
        ]);
        expect(carried()).toBeNull();
    });

    it("reads no item when the list alone spends the budget", async () => {
        const firing = budgeted(LIST_COST);

        await firing.fire(0);

        // Nothing was read, so there is no cursor: the next firing starts the list again.
        expect(firing.read()).toEqual([]);
        expect(events("sweepPartial")).toEqual([]);
        expect(events("sweepFinished")).toMatchObject([
            { items: 5, decided: 0, remaining: 5, resumeAfter: null, spent: CORE(LIST_COST) },
        ]);
        expect(carried()).toBeNull();
    });

    it("leaves the cursor where it stood when the list could not be read", async () => {
        const firing = budgeted(5);

        await firing.fire(0);
        firing.listing.items = { ok: false, detail: "GitHub refused the read" };
        await firing.fire(1);

        expect(firing.read()).toEqual([11, 12]);
        expect(events("sweepUnreadable")).toHaveLength(1);
        // The list read is spent whether or not it answered.
        expect(events("sweepFinished")[1]).toMatchObject({
            items: 0,
            resumeAfter: 12,
            spent: CORE(LIST_COST),
        });
        expect(carried()).toBe(12);
    });
});

// ─── One item at a time ──────────────────────────────────────────────

interface Walking {
    /** Every read and every decision, in the order the driver made them. */
    readonly order: string[];
    /** Fire once, resumed where the last firing stopped, GitHub's window rolled between. */
    fire(): Promise<Fired>;
}

/** What deciding one item spends, and what came of its effects. */
type DecideScript = (item: ItemRef, allowance: Spending) => readonly EffectOutcome[];

/** What each read of an item costs the run's clock here. */
const MINUTE_MS = 60_000;

/**
 * FIVE under an allowance of `coreCap`, where deciding an item does what a case scripts.
 * Each read takes a minute of the run's clock; `timeBudgetMs` is how long a firing may walk.
 */
function walking(
    coreCap: number,
    onDecide: DecideScript = () => [],
    timeBudgetMs?: number,
): Walking {
    const config = configFrom(CONFIG_TEXT, CAPABILITIES);
    const allowance = spending({ core: coreCap });
    const order: string[] = [];
    let now = NOW;
    const scripted = scriptedReader({ items: { ok: true, items: FIVE } });
    const sweep = sweepOver(
        sweeping(
            {
                configuration: () => Promise.resolve(readAs(config)),
                decideItem: (input) => {
                    const { item } = (input as Extract<ItemInput, { kind: "facts" }>).facts;
                    order.push(`decide ${String(item.number)}`);
                    return Promise.resolve(decidedAs(config, onDecide(item, allowance)));
                },
            },
            (given) => {
                const facts = scripted.facts(given);
                return {
                    ...facts,
                    issueFacts: (listed, links) => {
                        order.push(`read ${String(listed.item.number)}`);
                        now = new Date(now.getTime() + MINUTE_MS);
                        return facts.issueFacts(listed, links);
                    },
                };
            },
        ),
        { allowance, clock: () => now, ...(timeBudgetMs === undefined ? {} : { timeBudgetMs }) },
    );
    return {
        order,
        fire: () => {
            allowance.openWindow();
            return sweep.fire({ dueAt: DUE_AT, resumeAfter: carried() });
        },
    };
}

/** A script that does `act` the first time item 13 is decided, and nothing after. */
const onceOn13 = (act: DecideScript): DecideScript => {
    let done = false;
    return (item, allowance) => {
        if (item.number !== 13 || done) return [];
        done = true;
        return act(item, allowance);
    };
};

describe("one item at a time", () => {
    it("decides each item before it reads the next", async () => {
        const walk = walking(100);

        await walk.fire();

        expect(walk.order).toEqual(
            [11, 12, 13, 14, 15].flatMap((number) => [
                `read ${String(number)}`,
                `decide ${String(number)}`,
            ]),
        );
    });

    it("starts the next firing at an item whose decision a pool turned a read away from", async () => {
        // Deciding 13 asks for one request more than the pool holds.
        const walk = walking(
            2,
            onceOn13((_item, allowance) => {
                allowance.charge("core", 3);
                return [];
            }),
        );

        await walk.fire();

        expect(walk.order.at(-1)).toBe("decide 13");
        expect(events("sweepFinished")).toMatchObject([
            { decided: 3, remaining: 3, resumeAfter: 12 },
        ]);

        await walk.fire();

        expect(walk.order.slice(6)).toEqual([
            "read 13",
            "decide 13",
            "read 14",
            "decide 14",
            "read 15",
            "decide 15",
        ]);
        expect(carried()).toBeNull();
    });

    it("starts the next firing at an item whose effect the request allowance held back", async () => {
        const walk = walking(
            100,
            onceOn13((item) => [effectOn(item, "refused", "sweepRequestCap")]),
        );

        await walk.fire();

        expect(walk.order.at(-1)).toBe("decide 13");
        expect(events("sweepFinished")).toMatchObject([
            { decided: 3, heldBack: 1, remaining: 3, resumeAfter: 12 },
        ]);

        await walk.fire();

        expect(walk.order[6]).toBe("read 13");
        expect(carried()).toBeNull();
    });

    it("walks on past an item whose effect the write cap held back", async () => {
        const walk = walking(
            100,
            onceOn13((item) => [effectOn(item, "refused", "sweepWriteCap")]),
        );

        await walk.fire();

        expect(walk.order.at(-1)).toBe("decide 15");
        expect(events("sweepFinished")).toMatchObject([
            { decided: 5, heldBack: 1, remaining: 0, resumeAfter: null },
        ]);
    });

    it("walks on past an item the write cap turned a write away from", async () => {
        const walk = walking(
            100,
            onceOn13((_item, allowance) => {
                allowance.charge("mutations", SWEEP_WRITE_CALLS + 1);
                return [];
            }),
        );

        await walk.fire();

        expect(walk.order.at(-1)).toBe("decide 15");
        expect(events("sweepFinished")).toMatchObject([{ decided: 5, remaining: 0 }]);
    });
});

// ─── The time budget ─────────────────────────────────────────────────

describe("the time one firing may walk for", () => {
    const readsOf = (walk: Walking): string[] =>
        walk.order.filter((step) => step.startsWith("read"));

    it("stops once the budget is spent, keeps its place, and says time stopped it", async () => {
        // Three reads take three minutes: the fourth item is met past the budget.
        const walk = walking(100, () => [], 2.5 * MINUTE_MS);

        const fired = await walk.fire();

        expect(walk.order.at(-1)).toBe("decide 13");
        expect(fired.swept).toMatchObject({
            decided: 3,
            remaining: 2,
            stoppedBy: "time",
            resumeAfter: 13,
        });
        expect(events("sweepPartial")).toMatchObject([
            { read: 3, remaining: 2, stoppedBy: "time", resumeAfter: 13 },
        ]);
    });

    it("gives the next firing a budget of its own, from the item the last one stopped before", async () => {
        const walk = walking(100, () => [], 2.5 * MINUTE_MS);

        await walk.fire();
        const second = await walk.fire();

        expect(readsOf(walk).slice(3)).toEqual(["read 14", "read 15"]);
        expect(second.swept).toMatchObject({ remaining: 0, stoppedBy: null, resumeAfter: null });
    });

    it("stops at an item met exactly as the budget runs out", async () => {
        const walk = walking(100, () => [], 2 * MINUTE_MS);

        await walk.fire();

        expect(readsOf(walk)).toEqual(["read 11", "read 12"]);
    });

    it("walks the whole list inside its budget, and any list with none", async () => {
        const inside = walking(100, () => [], 6 * MINUTE_MS);
        const unbounded = walking(100);

        const fired = await inside.fire();
        await unbounded.fire();

        expect(readsOf(inside)).toHaveLength(5);
        expect(fired.swept).toMatchObject({ remaining: 0, stoppedBy: null });
        expect(readsOf(unbounded)).toHaveLength(5);
    });

    it("names the allowance, not the clock, when a pool stopped the walk inside the budget", async () => {
        // Deciding 13 asks for one request more than the pool holds.
        const walk = walking(
            2,
            onceOn13((_item, allowance) => {
                allowance.charge("core", 3);
                return [];
            }),
            6 * MINUTE_MS,
        );

        const fired = await walk.fire();

        expect(fired.swept).toMatchObject({ stoppedBy: "allowance" });
    });
});

// ─── The merge question ──────────────────────────────────────────────

describe("what the reader is told of the merge question", () => {
    /** What each firing's reader was handed, under a repository configured as `text`. */
    async function toldUnder(text: string): Promise<boolean[]> {
        const { processor } = scriptedProcessor(configFrom(text, CAPABILITIES));
        const reader = scriptedReader();
        const told: boolean[] = [];
        const sweep = sweepOver(
            sweeping(processor, (given, _groups, mergesAsked) => {
                told.push(mergesAsked);
                return reader.facts(given);
            }),
        );
        await sweep.fire(FIRING);
        return told;
    }

    it("is asked by an enabled dashboard, so GitHub judges every merge before the walk", async () => {
        const dashboard =
            "schemaVersion: 2\nmode: dry-run\ncapabilities:\n  prDashboard:\n    enabled: true\n";

        await expect(toldUnder(dashboard)).resolves.toEqual([true]);
    });

    it("is asked by nobody where inactivity runs alone", async () => {
        await expect(toldUnder(CONFIG_TEXT)).resolves.toEqual([false]);
    });
});

// ─── The snapshot ────────────────────────────────────────────────────

/** One listed issue, with the change date a case gives it (D193). */
const changedAt = (number: number, updatedAt: string): SweptItem => ({
    ...listedItem({ kind: "issue", number }),
    updatedAt: new Date(updatedAt),
});

/** Every item of this suite's list, settled long before any firing below. */
const SETTLED = "2026-09-01T00:00:00.000Z";

interface Snapshotting {
    /** What the next firing's list answers; a case may drop an item from it. */
    readonly listing: { items: SweptItems };
    /** Fire at `at`. */
    fire(at: string): Promise<Fired>;
}

/**
 * One sweep over a scripted reader, fired at instants a case chooses.
 * The reader answers every group of an ISSUE, so what a firing decides from is the one variable.
 */
function snapshotting(items: readonly SweptItem[], snapshotMaxAgeMs?: number): Snapshotting {
    const listing: { items: SweptItems } = { items: { ok: true, items } };
    const { processor } = scriptedProcessor(configFrom(CONFIG_TEXT, CAPABILITIES));
    let now = NOW;
    const sweep = sweepOver(
        sweeping(processor, (config) => scriptedReader(listing).facts(config)),
        {
            clock: () => now,
            ...(snapshotMaxAgeMs === undefined ? {} : { snapshotMaxAgeMs }),
        },
    );
    return {
        listing,
        fire: (at) => {
            now = new Date(at);
            return sweep.fire(FIRING);
        },
    };
}

const readOf = (number: number) => reads.snapshotOf({ kind: "issue", number });

describe("what a firing decides from a stored read", () => {
    it("answers an unchanged item without reading it, and says how many", async () => {
        const { fire } = snapshotting([changedAt(11, SETTLED), changedAt(12, SETTLED)]);

        await fire("2026-09-09T12:00:00.000Z");
        await fire("2026-09-09T13:00:00.000Z");

        expect(events("sweepFinished")).toMatchObject([
            { items: 2, decided: 2, reused: 0 },
            { items: 2, decided: 2, reused: 2 },
        ]);
    });

    it("reads the one item the list says has changed", async () => {
        const { listing, fire } = snapshotting([changedAt(11, SETTLED), changedAt(12, SETTLED)]);

        await fire("2026-09-09T12:00:00.000Z");
        listing.items = {
            ok: true,
            items: [changedAt(11, SETTLED), changedAt(12, "2026-09-09T12:30:00.000Z")],
        };
        await fire("2026-09-09T13:00:00.000Z");

        expect(events("sweepFinished")).toMatchObject([{ reused: 0 }, { decided: 2, reused: 1 }]);
        expect(readOf(12)?.updatedAt).toBe("2026-09-09T12:30:00.000Z");
    });

    /** A review reaches `updated_at` up to thirty seconds late, so a fresh change is read (D193). */
    it("reads an item whose change is still settling, and reuses it once it has settled", async () => {
        const { fire } = snapshotting([changedAt(11, "2026-09-09T11:59:50.000Z")]);

        await fire("2026-09-09T12:00:00.000Z");
        await fire("2026-09-09T12:00:30.000Z");
        await fire("2026-09-09T12:02:00.000Z");

        expect(events("sweepFinished")).toMatchObject([
            { reused: 0 },
            { reused: 0 },
            { reused: 1 },
        ]);
    });

    it("reads an item again once its stored read is a day old", async () => {
        const { fire } = snapshotting([changedAt(11, SETTLED)]);

        await fire("2026-09-09T12:00:00.000Z");
        await fire("2026-09-10T13:00:00.000Z");

        expect(events("sweepFinished")).toMatchObject([{ reused: 0 }, { reused: 0 }]);
    });

    /** Reuse writes nothing back, so a read can never carry itself past the age. */
    it("stops at the age the operator set, counted from the read itself", async () => {
        const { fire } = snapshotting([changedAt(11, SETTLED)], 2 * 60 * 60_000);

        await fire("2026-09-09T12:00:00.000Z");
        await fire("2026-09-09T13:00:00.000Z");
        await fire("2026-09-09T15:00:01.000Z");

        expect(events("sweepFinished")).toMatchObject([
            { reused: 0 },
            { reused: 1 },
            { reused: 0 },
        ]);
    });

    it("drops the read of an item the list no longer carries", async () => {
        const { listing, fire } = snapshotting([changedAt(11, SETTLED), changedAt(12, SETTLED)]);

        await fire("2026-09-09T12:00:00.000Z");
        expect(readOf(12)).not.toBeNull();
        listing.items = { ok: true, items: [changedAt(11, SETTLED)] };
        await fire("2026-09-09T13:00:00.000Z");

        expect(readOf(12)).toBeNull();
        expect(readOf(11)).not.toBeNull();
    });

    /** An unusable list says nothing about which items are still open, so no row is dropped. */
    it("keeps every read when the list could not be read", async () => {
        const { listing, fire } = snapshotting([changedAt(11, SETTLED)]);

        await fire("2026-09-09T12:00:00.000Z");
        listing.items = { ok: false, detail: "the open-item list page 1: transient" };
        await fire("2026-09-09T13:00:00.000Z");

        expect(readOf(11)).not.toBeNull();
    });

    it("reads an item whose stored read it cannot decode, says so once, and rewrites it", async () => {
        const { fire } = snapshotting([changedAt(11, SETTLED), changedAt(12, SETTLED)]);

        await fire("2026-09-09T12:00:00.000Z");
        for (const number of [11, 12]) {
            reads.putSnapshot({
                item: { kind: "issue", number },
                updatedAt: SETTLED,
                readAt: "2026-09-09T12:00:00.000Z",
                facts: "{",
            });
        }
        await fire("2026-09-09T13:00:00.000Z");

        expect(events("snapshotUnreadable")).toMatchObject([{ scheduleId: SCHEDULE, rows: 2 }]);
        expect(events("sweepFinished")).toMatchObject([{ reused: 0 }, { decided: 2, reused: 0 }]);
        expect(readOf(11)?.facts).toContain("assignees");
    });
});

// ─── The whole seam ──────────────────────────────────────────────────

/** Recorded GitHub, routed by path; anything unrouted is a failing 404. */
function routed(routes: Readonly<Record<string, unknown>>): ResponseStep {
    return (url) => {
        for (const [fragment, body] of Object.entries(routes)) {
            if (url.includes(fragment)) return success(JSON.stringify(body));
        }
        return new Response('{"message":"no route"}', { status: 404 });
    };
}

/**
 * One stale issue with one assignee, and one pull request that closes it —
 * the smallest repository that exercises every group the sweep can fill.
 */
const RECORDED = {
    "/issues?": [
        {
            number: 12,
            state: "open",
            locked: false,
            updated_at: "2026-08-01T00:00:00Z",
            labels: [],
            user: { login: "ada" },
            assignees: [{ login: "ada" }],
        },
        {
            number: 34,
            state: "open",
            locked: false,
            updated_at: "2026-08-02T00:00:00Z",
            labels: [],
            user: { login: "ada" },
            assignees: [{ login: "ada" }],
            pull_request: { url: "https://api.github.com/pulls/34" },
        },
    ],
    "/issues/12/timeline": [
        { event: "assigned", assignee: { login: "ada" }, created_at: "2026-07-01T00:00:00Z" },
    ],
    "/issues/12/comments": [
        { user: { login: "ada" }, created_at: "2026-07-02T00:00:00Z", body: "/working" },
    ],
    "/issues/34/timeline": [
        { event: "assigned", assignee: { login: "ada" }, created_at: "2026-07-01T00:00:00Z" },
    ],
    "/issues/34/comments": [],
    // The driver reads links for the whole list, so the answer is the aliased one (D194).
    "/graphql": {
        data: {
            repository: {
                p0: {
                    number: 34,
                    closingIssuesReferences: {
                        nodes: [
                            {
                                number: 12,
                                repository: {
                                    nameWithOwner: `${REPOSITORY.owner}/${REPOSITORY.repo}`,
                                },
                            },
                        ],
                        pageInfo: { hasNextPage: false, endCursor: null },
                    },
                },
            },
        },
    },
};

/** The pull request's own four reads, which `RECORDED` alone leaves 404 and unread. */
const REVIEWED = {
    "/pulls/34/reviews": [],
    "/pulls/34/commits": [{ commit: { committer: { date: "2026-08-02T00:00:00Z" } } }],
    "/pulls/34": { draft: false, created_at: "2026-07-01T00:00:00Z" },
};

describe("the reader and the driver together", () => {
    it("carries a recorded repository into decide(), groups read and unread as they are", async () => {
        const capabilities: readonly EngineCapability[] = [inactivity];
        const configSource: ConfigSource = {
            load: () =>
                Promise.resolve({
                    ok: true,
                    document: { revision: "rev-sweep-1", text: CONFIG_TEXT },
                }),
        };
        const http = httpHarness([routed(RECORDED)], {
            outcomes: [
                {
                    ok: true,
                    token: {
                        ...installationToken("sweep-token"),
                        grants: ["issues:write", "pull_requests:read"],
                    },
                },
            ],
        });
        const decideItem = createItemDecider({
            store,
            capabilities,
            externals: () => stubbedExternals(),
            repository: REPOSITORY,
            clock: () => NOW,
        });
        const lane = createDeliveries({
            capabilities,
            lane: { configSource, decideItem },
            repository: REPOSITORY,
            clock: () => NOW,
            log,
        });
        const answers: Decided[] = [];
        const handed: Handed[] = [];
        const record = handedIn(handed);
        const sweep = sweepOver(
            sweeping(
                {
                    configuration: () => lane.configuration(),
                    decideItem: async (input, config, at, allowance) => {
                        record(input, config, at, allowance);
                        const answer = await decideItem(input, config, at, allowance);
                        answers.push(answer);
                        return answer;
                    },
                },
                (config, groups) =>
                    createFactsReader({
                        http: http.client,
                        repository: REPOSITORY,
                        config,
                        groups,
                        clock: () => NOW,
                    }),
            ),
            {
                capabilities,
            },
        );

        await sweep.fire(FIRING);

        const codesOf = (answer: Decided): string[] =>
            answer.kind === "decided" ? answer.report.findings.map((finding) => finding.code) : [];
        const [issue, pull] = answers;

        // The pull request's `review` group is built from three reads no
        // protocol has confirmed, so the ladder is skipped rather than guessing.
        expect(handed[1]?.input.facts.item).toEqual(PULL);
        expect(codesOf(pull!)).toEqual(["factsUnread"]);

        // The issue's are both read, so it is judged — and nothing it needs is
        // reported unread. The record it was judged from carries the clocks the
        // timeline and comments dated, and the pull request that closes it.
        expect(handed[0]?.input.facts.item).toEqual(ISSUE);
        expect(codesOf(issue!)).not.toContain("factsUnread");
        const judged = handed[0]?.input.facts;
        expect(judged).toMatchObject({
            kind: "issue",
            item: ISSUE,
            trigger: { kind: "sweep" },
            observedAt: NOW,
            assignees: [
                {
                    login: "ada",
                    assignedAt: new Date("2026-07-01T00:00:00Z"),
                    lastWorkingAt: new Date("2026-07-02T00:00:00Z"),
                },
            ],
            links: { openPullRequests: [PULL] },
        });
        // And the pull request's own record says `review` is the group nobody
        // read — the three reads it is built from have no citation yet — and
        // carries no `links`, which nothing enabled needs on a pull request (D214).
        expect(handed[1]?.input.facts).toMatchObject({
            kind: "pullRequest",
            assignees: [{ login: "ada" }],
            links: UNREAD,
            review: UNREAD,
        });
        expect(events("sweepFinished")).toMatchObject([{ items: 2, decided: 2 }]);
    });
});

/**
 * The same seam, fired twice: what a warm firing costs, and what a sweep built anew costs.
 * The box is scripted, because what these cases ask is what the driver SENT.
 */
describe("a second firing over an unchanged list", () => {
    const REPO = `/repos/${REPOSITORY.owner}/${REPOSITORY.repo}`;

    /** Every read of this repository answered, so no group is left unread by a 404. */
    const WHOLE = { ...RECORDED, ...REVIEWED };

    /** The real reader over recorded GitHub, driving a scripted box. */
    function live(held: StoredReads, clock: () => Date) {
        const http = httpHarness([routed(WHOLE)], {
            outcomes: [
                {
                    ok: true,
                    token: {
                        ...installationToken("sweep-token"),
                        grants: ["issues:write", "pull_requests:read"],
                    },
                },
            ],
        });
        const { processor } = scriptedProcessor(configFrom(CONFIG_TEXT, CAPABILITIES));
        const sweep = sweepOver(
            sweeping(processor, (config, groups) =>
                createFactsReader({
                    http: http.client,
                    repository: REPOSITORY,
                    config,
                    groups,
                    clock,
                }),
            ),
            {
                reads: held,
                clock,
            },
        );
        return {
            sweep,
            sent: (): string[] => http.scripted.calls.map(({ url }) => new URL(url).pathname),
        };
    }

    it("sends the list alone, and answers every item from its own last read", async () => {
        let now = NOW;
        const { sweep, sent } = live(reads, () => now);

        await sweep.fire(FIRING);
        const cold = sent().length;
        now = new Date(NOW.getTime() + 60 * 60_000);
        await sweep.fire(FIRING);

        // Cold: the list, the batch for the whole list, then five reads for the pull
        // request and two for the issue (D194, architecture.md §3).
        expect(sent().slice(0, cold)).toEqual([
            `${REPO}/issues`,
            "/graphql",
            `${REPO}/issues/12/timeline`,
            `${REPO}/issues/12/comments`,
            `${REPO}/issues/34/timeline`,
            `${REPO}/issues/34/comments`,
            `${REPO}/pulls/34/reviews`,
            `${REPO}/pulls/34`,
            `${REPO}/pulls/34/commits`,
        ]);
        // Warm: the list pages, and nothing else at all — the batch included (D193).
        expect(sent().slice(cold)).toEqual([`${REPO}/issues`]);
        expect(events("sweepFinished")).toMatchObject([
            { items: 2, decided: 2, reused: 0 },
            { items: 2, decided: 2, reused: 2 },
        ]);
    });

    /** The seam is what a later run would carry: the same reads, a sweep built anew. */
    it("is warm again in a second sweep handed the same reads", async () => {
        await live(reads, () => NOW).sweep.fire(FIRING);

        const second = live(reads, () => new Date(NOW.getTime() + 60 * 60_000));
        await second.sweep.fire(FIRING);

        expect(second.sent()).toEqual([`${REPO}/issues`]);
        expect(events("sweepFinished").at(-1)).toMatchObject({ decided: 2, reused: 2 });
    });

    it("is cold in a second sweep handed none", async () => {
        await live(reads, () => NOW).sweep.fire(FIRING);

        const second = live(storedReads(), () => new Date(NOW.getTime() + 60 * 60_000));
        await second.sweep.fire(FIRING);

        expect(events("sweepFinished").at(-1)).toMatchObject({ decided: 2, reused: 0 });
    });
});

// ─── The release the platform made itself ────────────────────────────

/**
 * D159. GitHub attributes an `unassigned` event to the ASSIGNEE even when the App
 * made the release, so the item's own journal is the only record that the change
 * was the platform's. `decide()` takes a ONE-argument ordering seam, so the journal
 * is bound to the reader where it is built; unbound, the App's own release reads
 * back as a human change and refuses the next act over it.
 *
 * The reader here is the real one over a recorded timeline and the row is written
 * as the applier writes it, so what the case pins is the binding and nothing else.
 */
describe("an item the platform released within the minute", () => {
    /**
     * The release landed as this firing was reading, which is what makes it bite: the
     * rule compares against the record's own instant, and a tie goes to the human (D33).
     * The same instant twice, because GitHub dates an event to the second and the ledger
     * records in milliseconds; the read-back landed the call 30s later, inside the window.
     */
    const RELEASED_AT = "2026-09-09T12:00:00Z";
    const DECLARED_AT = "2026-09-09T12:00:00.000Z";
    const JOURNAL_CLOSED_AT = "2026-09-09T12:00:30.000Z";

    /**
     * One stale issue whose OTHER assignee the platform released.
     * `bob` is gone from the list because the release landed; the event below is it.
     */
    const RECORDED = {
        "/issues?": [
            {
                number: ISSUE.number,
                state: "open",
                locked: false,
                updated_at: "2026-08-01T00:00:00Z",
                labels: [],
                user: { login: "ada" },
                assignees: [{ login: "ada" }],
            },
        ],
        "/issues/12/timeline": [
            {
                event: "assigned",
                actor: { type: "User", login: "ada" },
                assignee: { login: "ada" },
                created_at: "2026-07-01T00:00:00Z",
            },
            {
                event: "unassigned",
                actor: { type: "User", login: "bob" },
                assignee: { login: "bob" },
                created_at: RELEASED_AT,
            },
        ],
        "/issues/12/comments": [
            { user: { login: "ada" }, created_at: "2026-07-02T00:00:00Z", body: "/working" },
        ],
    };

    /** The facts the applier leaves behind for a release it saw through. */
    function journalTheRelease(into: Store): void {
        const fact = {
            effectId: "released-bob",
            seq: 1,
            capability: "inactivity",
            repository: REPOSITORY,
            item: ISSUE,
            verb: "releaseAssignment",
            login: "bob",
            code: null,
            detail: null,
        } as const;
        into.ledger.record({
            ...fact,
            kind: "sent",
            at: DECLARED_AT,
            payload: null,
        });
        into.ledger.record({ ...fact, kind: "landed", at: JOURNAL_CLOSED_AT, payload: null });
    }

    /** One firing over `into`, and the codes the issue's decision came to. */
    async function sweptCodes(into: Store): Promise<string[]> {
        const capabilities: readonly EngineCapability[] = [inactivity];
        const http = httpHarness([routed(RECORDED)]);
        const decideItem = createItemDecider({
            store: into,
            capabilities,
            // Live-shaped: the seam the composition root hands down carries the journal.
            externals: () =>
                stubbedExternals({
                    latestHumanChangeAt: orderingEvidenceSource({
                        http: http.client,
                        repository: REPOSITORY,
                        ownWrites: (item) => into.ledger.landedOn(REPOSITORY, item),
                    }),
                }),
            repository: REPOSITORY,
            clock: () => NOW,
        });
        const lane = createDeliveries({
            capabilities,
            lane: {
                configSource: {
                    load: () =>
                        Promise.resolve({
                            ok: true,
                            document: { revision: "rev-sweep-1", text: CONFIG_TEXT },
                        }),
                },
                decideItem,
            },
            repository: REPOSITORY,
            clock: () => NOW,
            log,
        });
        const answers: Decided[] = [];
        const sweep = sweepOver(
            sweeping(
                {
                    configuration: () => lane.configuration(),
                    decideItem: async (input, config, at, allowance) => {
                        const answer = await decideItem(input, config, at, allowance);
                        answers.push(answer);
                        return answer;
                    },
                },
                (config, groups) =>
                    createFactsReader({
                        http: http.client,
                        repository: REPOSITORY,
                        config,
                        groups,
                        clock: () => NOW,
                    }),
            ),
            {
                reads: storedReads(),
                capabilities,
            },
        );

        await sweep.fire(FIRING);
        const [answer] = answers;
        expect(answer?.kind, "the swept issue was decided").toBe("decided");
        return answer?.kind === "decided"
            ? answer.report.findings.map((finding) => finding.code)
            : [];
    }

    it("reads its own release off the ledger, and the same event without one as a human's", async () => {
        const journalled = new Store();
        const unjournalled = new Store();
        journalTheRelease(journalled);

        // Recorded rather than acted because the mode is dry-run; what matters is
        // that the ladder got PAST the ordering rule.
        expect(await sweptCodes(journalled)).toEqual([
            "capabilityExplained",
            "modeRecordsOnly",
            "wouldApply",
        ]);
        // The same timeline with no fact behind it: the App's release is a human's.
        expect(await sweptCodes(unjournalled)).toEqual(["newerHumanChange"]);
    });
});
