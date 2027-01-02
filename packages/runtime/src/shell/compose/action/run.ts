/**
 * The one-shot composition: one GitHub Actions run decides one event or one sweep, then exits.
 * The run is the durable record, so the store lives in memory and is gone at exit, all but the
 * sweep's cursor, which the caller carries (D248); every seam is built once for the one
 * repository the runner names.
 */

import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import {
    ABSENT_CONFIG_REVISION,
    anyCapabilityActive,
    loweredTo,
    type DestructiveWarning,
    type EngineCapability,
    type ItemRef,
} from "@hiero-hackers/automation-core";
import { Store, storedReads } from "../../../store/index.ts";
import { createApplier, recordedWarningsIn } from "../../apply/apply.ts";
import { createItemDecider, type DecideItem } from "../../decide/item.ts";
import { hearsPullRequests, wantsSweeping } from "../../decide/schedule.ts";
import { hydrateWarnings } from "../../decide/warnings.ts";
import type { EffectOutcome } from "../../effects.ts";
import { createDeliveries, type DeliveryOutcome } from "../../inbound/deliveries.ts";
import { contained, createLogger, type Log } from "../../log.ts";
import { SNAPSHOT_MAX_AGE_MS, SWEEP_WRITE_CALLS } from "../../sweep/budgets.ts";
import { createSweep, type Fired, type SweepStop, type Swept } from "../../sweep/sweep.ts";
import { liveGitHub } from "../live.ts";
import { itemNamedBy, RUNNER_GRANTS, type ActionRun } from "./inputs.ts";

/** Why a run decided nothing, or what failed it; `kind` is the record or the log line that says so. */
export type RunStop =
    | SweepStop
    | {
          readonly kind:
              | "configRejected"
              | "modeUnsupported"
              | "repositoryMismatch"
              | "deliveryAttemptFailed"
              | "sweepFailed";
          readonly detail: string | null;
      };

/** What one run came to, for the summary and the exit code. */
export interface RunOutcome {
    readonly kind: "delivery" | "sweep" | "idle";
    /** The items decided, in order; the summary explains each from the store. */
    readonly items: readonly ItemRef[];
    /** What became of every effect the run applied, in order. */
    readonly effects: readonly EffectOutcome[];
    /** A capability's `active` was decided as `dry-run` because the workflow did not arm writes. */
    readonly modeLowered: boolean;
    /** No configuration file at the default branch: the run decided with nothing enabled. */
    readonly configAbsent: boolean;
    /** The file was read under its earlier name, `sdk-automations.yml`. */
    readonly configLegacyPath: boolean;
    /** GitHub refuses this workflow's pull-request runs, or may: only the sweep reaches them (D256). */
    readonly pullRequestEvents: "refused" | "unconfirmed" | null;
    /** Why a run that completed decided nothing. */
    readonly undecided: RunStop | null;
    /** What made the run exit non-zero. */
    readonly failure: RunStop | null;
    /** The firing's numbers when the sweep fired; the caller keeps its cursor (D248). */
    readonly swept: Swept | null;
    readonly exitCode: 0 | 1;
}

/** Where a run stopped short of deciding; empty when it did not. */
type Ending = Partial<Pick<RunOutcome, "undecided" | "failure">>;

/** How the one delivery ended: a record that says why nothing was decided, or no record at all. */
function deliveryEnding(ended: DeliveryOutcome): Ending {
    if (ended.kind === "failed") {
        return { failure: { kind: "deliveryAttemptFailed", detail: ended.detail } };
    }
    const detail = ended.detail ?? null;
    if (ended.record === "decision") return {};
    // A payload naming another repository completes as a mismatch: the workflow is misplaced.
    if (ended.record === "repositoryMismatch") return { failure: { kind: ended.record, detail } };
    return { undecided: { kind: ended.record, detail } };
}

/** How the firing ended: a throw fails the run, a stop says why nothing was read. */
function firingEnding(fired: Fired | null): Ending {
    if (fired === null) return {};
    if (fired.failure !== null) return { failure: { kind: "sweepFailed", detail: fired.failure } };
    return { undecided: fired.stopped };
}

export interface RunActionOptions {
    readonly payload: Uint8Array;
    readonly store: Store;
    readonly clock?: () => Date;
    readonly log?: Log;
    readonly capabilities?: readonly EngineCapability[];
    /** Where the previous scheduled run left the sweep's cursor (D248). */
    readonly resumeAfter?: number | null;
}

/** The runner token outlives any job; a job is six hours at most. */
const TOKEN_LIFETIME_MS = 6 * 60 * 60_000;

export async function runAction(run: ActionRun, options: RunActionOptions): Promise<RunOutcome> {
    const clock = options.clock ?? (() => new Date());
    const log: Log = contained(options.log ?? createLogger({ clock }));
    const capabilities = options.capabilities ?? CAPABILITIES;
    const { store, payload } = options;
    const sweeping = run.eventName === "schedule";
    let modeLowered = false;
    let configAbsent = false;
    let configLegacyPath = false;
    const items: ItemRef[] = [];
    const effects: EffectOutcome[] = [];

    const { seams, allowance, pullRequestRuns } = liveGitHub({
        repository: run.repository,
        token: {
            value: run.token,
            expiresAt: new Date(clock().getTime() + TOKEN_LIFETIME_MS),
            grants: RUNNER_GRANTS,
        },
        identity: run.identity,
        writes: run.armWrites,
        clock,
        ...(run.apiOrigin === null ? {} : { apiOrigin: run.apiOrigin }),
        knownCapabilities: capabilities.map(({ declaration }) => declaration),
        ownWrites: (item) => store.ledger.landedOn(run.repository, item),
        log,
        onLegacyPath: () => {
            configLegacyPath = true;
        },
    });

    const applier =
        seams.writePath === null
            ? undefined
            : createApplier({ ledger: store.ledger, ...seams.writePath, clock });
    const recorded = recordedWarningsIn(store.ledger);
    /** One item's box. Its warning seam is asked only for a destructive act: the comments are read once, then the store answers. */
    const boxFor = (item: ItemRef | null): DecideItem => {
        let read: Promise<number> | undefined;
        const warningFor = async (effectId: string): Promise<DestructiveWarning | null> => {
            if (item !== null) {
                read ??= hydrateWarnings({
                    ledger: store.ledger,
                    reader: seams.reader,
                    repository: run.repository,
                    item,
                });
                await read;
            }
            return recorded(effectId);
        };
        return createItemDecider({
            store,
            capabilities,
            externals: async (delivery) => ({
                ...(await seams.externals(delivery)),
                warningFor,
            }),
            repository: run.repository,
            clock,
            ...(applier === undefined ? {} : { applier }),
        });
    };
    /** The shared box, with the arming ceiling and the item list on it. */
    const decideItem: DecideItem = async (input, config, at, charged) => {
        const item = input.kind === "facts" ? input.facts.item : itemNamedBy(payload);
        if (item !== null) items.push(item);
        // The file and every stated `active` together, so no block outlives the lowered file.
        const lowered = !run.armWrites && anyCapabilityActive(config);
        if (lowered) modeLowered = true;
        const decided = await boxFor(item)(
            input,
            lowered ? loweredTo(config, "dry-run") : config,
            at,
            charged,
        );
        // Stryker disable next-line ConditionalExpression: armed writes wire the path, so an active decision never ends unsupported here.
        if (decided.kind === "decided") effects.push(...decided.outcomes);
        return decided;
    };

    const deliveries = createDeliveries({
        capabilities,
        lane: { configSource: seams.configSource, decideItem },
        repository: run.repository,
        allowance,
        clock,
        log,
        configured: (config) => {
            if (config.revision === ABSENT_CONFIG_REVISION) configAbsent = true;
        },
    });

    /** The run's outcome from where it ended; the exit code is the failure's. */
    const outcomeOf = (
        kind: RunOutcome["kind"],
        { undecided = null, failure = null }: Ending,
        swept: Swept | null = null,
        pullRequestEvents: RunOutcome["pullRequestEvents"] = null,
    ): RunOutcome => ({
        kind,
        items,
        effects,
        modeLowered,
        configAbsent,
        configLegacyPath,
        pullRequestEvents,
        swept,
        undecided,
        failure,
        exitCode: failure === null ? 0 : 1,
    });

    if (!sweeping) {
        const ended = await deliveries.decide({
            deliveryId: run.deliveryId,
            eventName: run.eventName,
            payload,
            receivedAt: clock().toISOString(),
        });
        return outcomeOf("delivery", deliveryEnding(ended));
    }

    const read = await deliveries.configuration();
    if (!read.ok) {
        const { reason, detail } = read;
        const stop = { kind: "configurationUnavailable", reason, detail } as const;
        // A rejected file is the repository's to fix and completes; a failed read is the run's failure.
        return outcomeOf("idle", reason === "unreadable" ? { failure: stop } : { undecided: stop });
    }
    const { config } = read;
    configAbsent = config.revision === ABSENT_CONFIG_REVISION;
    const sweep = createSweep({
        reads: storedReads(),
        capabilities,
        repository: run.repository,
        processor: {
            decideItem,
            facts: seams.facts,
            configuration: () => deliveries.configuration(),
        },
        clock,
        writeCap: SWEEP_WRITE_CALLS,
        allowance,
        snapshotMaxAgeMs: SNAPSHOT_MAX_AGE_MS,
        timeBudgetMs: run.sweepMinutes * 60_000,
        log,
    });
    const fired = wantsSweeping(config, capabilities)
        ? await sweep.fire({
              dueAt: clock().toISOString(),
              resumeAfter: options.resumeAfter ?? null,
          })
        : null;
    // Asked after the sweep, so the items are read first from the one allowance.
    const runs =
        fired !== null && hearsPullRequests(config, capabilities)
            ? await pullRequestRuns(run.workflow)
            : "starting";
    return outcomeOf(
        fired === null ? "idle" : "sweep",
        firingEnding(fired),
        fired?.swept ?? null,
        runs === "refused" || runs === "unconfirmed" ? runs : null,
    );
}

/** The store one run decides through. */
export function runStore(): Store {
    return new Store();
}
