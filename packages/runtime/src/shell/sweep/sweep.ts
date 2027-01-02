/**
 * The sweep driver: one firing becomes one fact record per open item, and each
 * becomes one decision (architecture.md §3). This lane exists because nobody told us.
 */

import {
    factGroupUnread,
    groupsNeeded,
    keptOn,
    resolverAsked,
    UNREAD,
    type Allowance,
    type EngineCapability,
    type FactGroup,
    type IssueFacts,
    type ItemRef,
    type KeptGroups,
    type NeededGroups,
    type PullRequestFacts,
    type RepositoryConfig,
    type RepositoryRef,
    type Spent,
    type Unread,
} from "@hiero-hackers/automation-core";
import {
    decodeSnapshot,
    encodeSnapshot,
    snapshotAnswers,
    type ItemSnapshot,
    type SnapshotFacts,
    type StoredReads,
} from "../../store/index.ts";
import { REVIEW_SETTLE_MS, SNAPSHOT_MAX_AGE_MS } from "./budgets.ts";
import type { DecideItem, Decided } from "../decide/item.ts";
import { sweepScheduleId, wantsSweeping } from "../decide/schedule.ts";
import type { ConfigurationRead } from "../inbound/deliveries.ts";
import { detailOf, type Log } from "../log.ts";

// ─── The seams ───────────────────────────────────────────────────────

/**
 * One open item as the list carries it — the adapter's `OpenItem`, restated.
 * Restated rather than imported: only `main.ts` may name the adapter, and that is where the two shapes are checked against each other.
 */
export interface SweptItem {
    readonly item: ItemRef;
    readonly author: string;
    readonly labels: readonly string[];
    readonly assignees: readonly string[];
    readonly closedBy: string | null;
    readonly updatedAt: Date;
    readonly entry: unknown;
}

/** Every open item, or the reason the list is unusable. */
export type SweptItems =
    | { readonly ok: true; readonly items: readonly SweptItem[] }
    | { readonly ok: false; readonly detail: string };

/** What one pull request closes, as the reader answered it. */
export type SweptLinks = readonly ItemRef[] | Unread;

/** What the driver reads its records through — the adapter's `FactsReader`. */
export interface SweepFacts {
    openItems(): Promise<SweptItems>;
    linksFor(numbers: readonly number[]): Promise<ReadonlyMap<number, SweptLinks>>;
    /** `stored` fills the groups in place of the reads that made them, and sends nothing (D193). */
    issueFacts(
        listed: SweptItem,
        links: readonly ItemRef[] | Unread,
        stored?: KeptGroups<"issue">,
    ): Promise<IssueFacts>;
    pullRequestFacts(
        listed: SweptItem,
        openIssues: readonly SweptItem[],
        closes: SweptLinks,
        stored?: KeptGroups<"pullRequest">,
    ): Promise<PullRequestFacts>;
}

/**
 * A reader built FRESH for each firing.
 * Never one for the process: it memoises each item's clocks for one sweep only.
 */
export type SweepFactsSource = (
    config: RepositoryConfig,
    groups: NeededGroups,
    /** An enabled capability asks `mergeability`, so the reader has GitHub judge every merge first. */
    mergesAsked: boolean,
) => SweepFacts;

/** How ONE repository is swept: its reader, the shared box, and the file both lanes gate on. */
export interface SweepProcessor {
    configuration(): Promise<ConfigurationRead>;
    decideItem: DecideItem;
    facts: SweepFactsSource;
}

export interface SweepOptions {
    /** This repository's stored reads; a run that carries none hands an empty one (D193). */
    readonly reads: StoredReads;
    readonly capabilities: readonly EngineCapability[];
    readonly repository: RepositoryRef;
    readonly processor: SweepProcessor;
    readonly clock: () => Date;
    /** How many writes one firing may send; the default is `SWEEP_WRITE_CALLS` (D192). */
    readonly writeCap: number;
    /** One for the run: the share of GitHub's limits the firing spends from (D192). */
    readonly allowance: Allowance;
    /** How long a stored read may be decided from; the default is `SNAPSHOT_MAX_AGE_MS` (D193). */
    readonly snapshotMaxAgeMs?: number;
    /** How long one firing may walk before it stops and keeps its place; unset never stops it. */
    readonly timeBudgetMs?: number;
    readonly log: Log;
}

const NOTHING: Spent = { core: 0, graphql: 0, mutations: 0 };

/** What one firing spent: what the allowance charged, before against after. */
const since = (before: Spent, after: Spent): Spent => ({
    core: after.core - before.core,
    graphql: after.graphql - before.graphql,
    mutations: after.mutations - before.mutations,
});

/** One firing, as the composition root hands it over. */
export interface Firing {
    /** The one instant every decision of this firing carries. */
    readonly dueAt: string;
    /** The item number the last firing stopped reading at; null starts the list again (D170). */
    readonly resumeAfter: number | null;
}

/**
 * What one firing produced, for the line it ends with.
 * `unread` separates "nothing is stale" from "this sweep could not tell".
 * `writes` is what the cap spent and `heldBack` what it turned away (D167).
 */
export interface Swept {
    readonly items: number;
    readonly decided: number;
    readonly unread: number;
    readonly writes: number;
    readonly heldBack: number;
    /** Items the allowance or the time budget left for the next firing (D192). */
    readonly remaining: number;
    /** What left them: the run's time budget, or GitHub's request allowance; null when none were left. */
    readonly stoppedBy: "time" | "allowance" | null;
    /** Where the next firing starts reading; null reads the list again from the beginning. */
    readonly resumeAfter: number | null;
    /** Items answered from their stored read rather than read again (D193). */
    readonly reused: number;
    /** What this repository spent of the allowance, per lane (D192). */
    readonly spent: Spent;
    /** This repository was left untouched for the next firing because the allowance was spent. */
    readonly deferred: boolean;
}

/** Why a firing read no item: the file it is gated on, or the open-item list, gave it nothing. */
export type SweepStop =
    | {
          readonly kind: "configurationUnavailable";
          readonly reason: "rejected" | "unreadable";
          readonly detail: string;
      }
    | { readonly kind: "sweepUnreadable"; readonly detail: string };

/** What one firing came to: its numbers, and the one thing that stopped or failed it, where one did. */
export interface Fired {
    readonly swept: Swept;
    readonly stopped: SweepStop | null;
    /** What threw while the firing read or decided, as its `sweepFailed` line says it. */
    readonly failure: string | null;
}

/** What the composition root holds: one firing, run when the workflow's clock says. */
export interface Sweep {
    fire(firing: Firing): Promise<Fired>;
}

// ─── The driver ──────────────────────────────────────────────────────

/**
 * A firing that read nothing — an unusable list, a suspension, or a repository that wants none.
 * The cursor is handed back as it stood: nothing was read, so nothing moved it.
 */
const nothingRead = (firing: Firing, spent: Spent = NOTHING): Swept => ({
    items: 0,
    decided: 0,
    unread: 0,
    writes: 0,
    heldBack: 0,
    remaining: 0,
    stoppedBy: null,
    resumeAfter: firing.resumeAfter,
    reused: 0,
    spent,
    deferred: false,
});

const deferred = (firing: Firing, spent: Spent = NOTHING): Swept => ({
    ...nothingRead(firing, spent),
    deferred: true,
});

/** A firing nothing stopped. */
const ran = (swept: Swept): Fired => ({ swept, stopped: null, failure: null });

/** Did the request allowance hold back one of this item's effects? The write cap is not that. */
const cutShort = (decided: Decided): boolean =>
    decided.kind === "decided" &&
    decided.outcomes.some((outcome) => outcome.code === "sweepRequestCap");

/** How many of one item's effects the write cap turned away. */
const heldBackIn = (decided: Decided): number =>
    decided.kind === "decided"
        ? decided.outcomes.filter(
              (outcome) => outcome.code === "sweepRequestCap" || outcome.code === "sweepWriteCap",
          ).length
        : 0;

/**
 * What this firing may read: past the cursor, by number ascending (D170).
 * The allowance stops the walk over these; nothing here knows about it.
 */
function afterCursor(items: readonly SweptItem[], after: number | null): readonly SweptItem[] {
    return items
        .filter(({ item }) => after === null || item.number > after)
        .sort((left, right) => left.item.number - right.item.number);
}

/** What of a record is kept: the groups the read paid for, and the batch its links came from (D193). */
function storedOf(
    record: IssueFacts | PullRequestFacts,
    groups: readonly FactGroup[],
    closes: SweptLinks,
): SnapshotFacts {
    const held = record as unknown as Readonly<Record<string, unknown>>;
    const kept = Object.fromEntries(keptOn(record.kind).map((group) => [group, held[group]]));
    // THE ONE CAST: `keptOn` names exactly the keys `KeptGroups` does, from the same registry.
    return (
        record.kind === "issue"
            ? { kind: "issue", groups, ...kept }
            : { kind: "pullRequest", groups, ...kept, closes }
    ) as SnapshotFacts;
}

/** What every listed pull request closes: its stored answer where one stands, one batch read for the rest. */
async function closesOf(
    items: readonly SweptItem[],
    standing: ReadonlyMap<number, SnapshotFacts>,
    reader: SweepFacts,
): Promise<ReadonlyMap<number, SweptLinks>> {
    const closes = new Map<number, SweptLinks>();
    for (const [number, held] of standing) {
        if (held.kind === "pullRequest") closes.set(number, held.closes);
    }
    const fresh = await reader.linksFor(
        items
            .filter(({ item }) => item.kind === "pullRequest" && !closes.has(item.number))
            .map(({ item }) => item.number),
    );
    for (const [number, closing] of fresh) closes.set(number, closing);
    return closes;
}

/**
 * Each issue's open pull requests, reversed from what every pull request closes.
 * A partial inverse is a shorter list, not a shorter answer, so one unread makes every issue's unread.
 */
function openPullRequestsIn(
    closes: ReadonlyMap<number, SweptLinks>,
): (issue: number) => readonly ItemRef[] | Unread {
    const inverse = new Map<number, ItemRef[]>();
    let linksUnread = false;
    for (const [number, closing] of closes) {
        if (closing === "unread") {
            linksUnread = true;
            continue;
        }
        for (const issue of closing) {
            const held = inverse.get(issue.number) ?? [];
            held.push({ kind: "pullRequest", number });
            inverse.set(issue.number, held);
        }
    }
    return (number) => (linksUnread ? "unread" : (inverse.get(number) ?? []));
}

export function createSweep(options: SweepOptions): Sweep {
    const {
        reads,
        capabilities,
        repository,
        processor,
        clock,
        writeCap,
        allowance,
        snapshotMaxAgeMs = SNAPSHOT_MAX_AGE_MS,
        timeBudgetMs = Number.POSITIVE_INFINITY,
        log,
    } = options;

    const scheduleId = sweepScheduleId(repository);

    /** Has a pool this firing reads from reached its cap? The mutation lane is not one. */
    const readsStalled = (): boolean => {
        const lane = allowance.exhausted();
        return lane === "core" || lane === "graphql";
    };

    /** Has a firing that began at `startedAt` walked for its whole time budget? */
    const outOfTime = (startedAt: number): boolean => clock().getTime() - startedAt >= timeBudgetMs;

    /** Has a pool turned a request away since `turnedAway` refusals? The write cap is not a pool. */
    const refusedSince = (turnedAway: number): boolean =>
        allowance.refusals() > turnedAway && allowance.lastRefusal()?.lane !== "mutations";

    /** What this repository's enabled capabilities need read, per kind (D195). */
    const groupsFor = (config: RepositoryConfig): NeededGroups => ({
        issue: groupsNeeded(config, capabilities, "issue"),
        pullRequest: groupsNeeded(config, capabilities, "pullRequest"),
    });

    /**
     * Does a stored read carry what this firing asks of it (D193)?
     * A pull request also owes the batch answer, because every issue's links are built from it.
     */
    const answers = (stored: SnapshotFacts, groups: NeededGroups): boolean =>
        snapshotAnswers(stored, groups[stored.kind]) &&
        (stored.kind === "issue" || !groups.issue.includes("links") || stored.closes !== UNREAD);

    /**
     * Does one stored read still stand for this item (D193)?
     * The list's own field unchanged, settled before the list was read, and read inside the age.
     */
    const stillStands = (snapshot: ItemSnapshot, listed: SweptItem, readAt: number): boolean =>
        snapshot.updatedAt === listed.updatedAt.toISOString() &&
        listed.updatedAt.getTime() < readAt - REVIEW_SETTLE_MS &&
        Date.parse(snapshot.readAt) > readAt - snapshotMaxAgeMs;

    /** Every listed item this firing may decide without reading it, and the reads nobody could decode. */
    const standingReads = (
        items: readonly SweptItem[],
        groups: NeededGroups,
        readAt: number,
    ): { readonly held: ReadonlyMap<number, SnapshotFacts>; readonly unreadable: number } => {
        const held = new Map<number, SnapshotFacts>();
        let unreadable = 0;
        for (const listed of items) {
            const snapshot = reads.snapshotOf(listed.item);
            if (snapshot === null || !stillStands(snapshot, listed, readAt)) continue;
            const stored = decodeSnapshot(snapshot.facts);
            if (stored === null) {
                unreadable += 1;
                continue;
            }
            if (stored.kind === listed.item.kind && answers(stored, groups)) {
                held.set(listed.item.number, stored);
            }
        }
        return { held, unreadable };
    };

    /**
     * Every open item the allowance reaches, in number order: read once, then decided, before the next.
     * One list call covers both kinds because GitHub's issue list carries pull requests too.
     */
    const walkItems = async (
        firing: Firing,
        config: RepositoryConfig,
        before: Spent,
        startedAt: number,
    ): Promise<Fired> => {
        const spent = (): Spent => since(before, allowance.charged());
        const groups = groupsFor(config);
        const reader = processor.facts(
            config,
            groups,
            resolverAsked(config, capabilities, "mergeability"),
        );
        const listed = await reader.openItems();
        if (!listed.ok) {
            const { detail } = listed;
            log({ event: "sweepUnreadable", scheduleId, detail });
            return {
                swept: nothingRead(firing, spent()),
                stopped: { kind: "sweepUnreadable", detail },
                failure: null,
            };
        }
        // The list is the whole of what is open, so a read of anything else is past (D193).
        const readAt = clock();
        reads.dropSnapshotsNotIn(listed.items.map(({ item }) => item.number));
        const standing = standingReads(listed.items, groups, readAt.getTime());
        if (standing.unreadable > 0) {
            log({ event: "snapshotUnreadable", scheduleId, rows: standing.unreadable });
        }
        const eligible = afterCursor(listed.items, firing.resumeAfter);
        // Joined against every listed issue, not this firing's window: reading one more
        // item's clocks is a request, and requests are what the allowance counts (D192).
        const issues = listed.items.filter(({ item }) => item.kind === "issue");

        // A pull request's `links` are the only read that says which pull requests an
        // issue has, so EVERY listed one is answered before the walk and reversed here.
        // The walk's own bounds then decide nothing about an issue's links.
        const closes = await closesOf(listed.items, standing.held, reader);
        const openPullRequestsOf = openPullRequestsIn(closes);

        /** One item's record: from its stored read where one stands, from GitHub otherwise. */
        const recordOf = (
            listedItem: SweptItem,
            stored: SnapshotFacts | undefined,
        ): Promise<IssueFacts | PullRequestFacts> => {
            const { kind, number } = listedItem.item;
            return kind === "issue"
                ? reader.issueFacts(
                      listedItem,
                      openPullRequestsOf(number),
                      stored?.kind === "issue" ? stored : undefined,
                  )
                : reader.pullRequestFacts(
                      listedItem,
                      issues,
                      closes.get(number) ?? "unread",
                      stored?.kind === "pullRequest" ? stored : undefined,
                  );
        };

        let read = 0;
        let finished = 0;
        let reused = 0;
        let decided = 0;
        let unread = 0;
        let heldBack = 0;
        let stoppedBy: "time" | "allowance" = "allowance";
        for (const listedItem of eligible) {
            // In number order, one item at a time: what a firing finished is then a prefix
            // of the list, which is what the cursor below hands to the next one.
            if (readsStalled()) break;
            // Stopped here, the run still ends in its own time and keeps its place; killed by
            // the workflow's timeout, it would keep none.
            if (outOfTime(startedAt)) {
                stoppedBy = "time";
                break;
            }
            const turnedAway = allowance.refusals();
            const { kind, number } = listedItem.item;
            const stored = standing.held.get(number);
            const record = await recordOf(listedItem, stored);
            // A record one refusal short of complete is not kept, and the cursor stays
            // before it: the next firing reads the item again (D192).
            if (refusedSince(turnedAway)) break;
            read += 1;
            if (stored === undefined) {
                // Written back as this firing read it; a reused read keeps its own `readAt`,
                // so reuse can never carry a read past `SNAPSHOT_MAX_AGE` (D193).
                reads.putSnapshot({
                    item: listedItem.item,
                    updatedAt: listedItem.updatedAt.toISOString(),
                    readAt: readAt.toISOString(),
                    facts: encodeSnapshot(
                        storedOf(record, groups[kind], closes.get(number) ?? UNREAD),
                    ),
                });
            } else {
                reused += 1;
            }
            if (groups[kind].some((group) => factGroupUnread(record, group))) unread += 1;
            // One mutation lane for the firing: what it holds back is decided again next time.
            const answer = await processor.decideItem(
                { kind: "facts", scheduleId, facts: record },
                config,
                firing.dueAt,
                allowance,
            );
            heldBack += heldBackIn(answer);
            decided += 1;
            // An item the request allowance cut is not finished: the next firing starts at it.
            if (refusedSince(turnedAway) || cutShort(answer)) break;
            finished += 1;
        }
        const total = spent();
        const remaining = eligible.length - finished;
        const resumeAfter =
            remaining === 0 ? null : (eligible[finished - 1]?.item.number ?? firing.resumeAfter);
        if (resumeAfter !== null) {
            log({
                event: "sweepPartial",
                scheduleId,
                read,
                remaining,
                stoppedBy,
                resumeAfter,
                requests: total.core,
            });
        }
        return ran({
            items: listed.items.length,
            decided,
            unread,
            writes: total.mutations,
            heldBack,
            remaining,
            stoppedBy: remaining === 0 ? null : stoppedBy,
            resumeAfter,
            reused,
            spent: total,
            deferred: false,
        });
    };

    /**
     * What this firing read — nothing, where a suspension or the file says so (D171).
     * Contained: a reading that failed still ends in the firing's last line.
     */
    const readingOf = async (firing: Firing): Promise<Fired> => {
        const startedAt = clock().getTime();
        if (allowance.exhausted() !== null) return ran(deferred(firing));
        const before = allowance.charged();
        const spent = (): Spent => since(before, allowance.charged());
        try {
            const read = await processor.configuration();
            if (allowance.exhausted() !== null) return ran(deferred(firing, spent()));
            // Neither an unreadable file nor a repository that wants no sweeping is a
            // reason to read twenty items.
            if (!read.ok) {
                const { reason, detail } = read;
                return {
                    swept: nothingRead(firing, spent()),
                    stopped: { kind: "configurationUnavailable", reason, detail },
                    failure: null,
                };
            }
            if (wantsSweeping(read.config, capabilities)) {
                return await walkItems(firing, read.config, before, startedAt);
            }
            return ran(nothingRead(firing, spent()));
        } catch (error) {
            const failure = detailOf(error);
            log({ event: "sweepFailed", detail: failure });
            return { swept: nothingRead(firing, spent()), stopped: null, failure };
        }
    };

    return {
        async fire(firing) {
            // The pools are GitHub's window; only the mutation lane is this firing's (D192).
            allowance.armMutations(writeCap);
            log({ event: "sweepClaimed", scheduleId, dueAt: firing.dueAt });
            const fired = await readingOf(firing);
            log({ event: "sweepFinished", scheduleId, ...fired.swept });
            return fired;
        },
    };
}
