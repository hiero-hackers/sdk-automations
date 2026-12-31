/**
 * The webhook lane: prepare the run's one delivery and hand the shared box one item.
 * The reading key: a delivery always ends as exactly ONE of four records —
 * `repositoryMismatch`, `configRejected`, `modeUnsupported`, or a decision, with no fifth exit.
 * A pass that threw, or whose read this lane's allowance refused, ends as none of them:
 * it leaves one failure line. The try/catch in `decide` is routing.
 */

import {
    parseConfigDocument,
    repositoryNamedBy,
    UNREADABLE_CONFIG_REVISION,
    type Allowance,
    type ConfigResult,
    type ConfigError,
    type ConfigSource,
    type EngineCapability,
    type Lane,
    type Report,
    type RepositoryConfig,
    type Refusal,
    type RepositoryRef,
} from "@hiero-hackers/automation-core";
import type { DecideItem } from "../decide/item.ts";
import type { EffectOutcome } from "../effects.ts";
import { detailOf, type Log } from "../log.ts";

/** What the run's delivery is read and decided through. */
export interface DeliveryLane {
    readonly configSource: ConfigSource;
    /** The shared box: this lane decides nothing itself (D172). */
    readonly decideItem: DecideItem;
}

/** The one event a run holds, as the runner handed it over. */
export interface Delivery {
    readonly deliveryId: string;
    readonly eventName: string;
    readonly payload: Uint8Array;
    readonly receivedAt: string;
}

export interface DeliveriesOptions {
    readonly capabilities: readonly EngineCapability[];
    readonly lane: DeliveryLane;
    /** The one repository the run serves: a payload naming another is a `repositoryMismatch`. */
    readonly repository: RepositoryRef;
    /** This lane's share of GitHub's limits: a read it refuses fails the delivery (D192). */
    readonly allowance?: Allowance;
    readonly clock: () => Date;
    /** Every line here names its delivery. */
    readonly log: Log;
    /** Told the configuration this lane parsed, before it decides anything. */
    readonly configured?: (config: RepositoryConfig) => void;
}

/** What every persisted record says about which delivery it answers. */
interface RecordIdentity {
    readonly deliveryId: string;
    readonly event: string;
    readonly receivedAt: string;
    readonly decidedAt: string;
    readonly configRevision: string;
}

/** What one delivery came to; only its `kind` leaves the lane, on the completion line (D173). */
export type ShellRecord =
    | (RecordIdentity & {
          readonly kind: "decision";
          readonly report: Report;
          /** What became of each approved effect. Empty outside active mode. */
          readonly effects: readonly EffectOutcome[];
      })
    | (RecordIdentity & {
          /** The config failed to parse. Fail-closed: nothing was decided. */
          readonly kind: "configRejected";
          readonly errors: readonly ConfigError[];
      })
    | (RecordIdentity & {
          /** The runnable shell has no external effect path. */
          readonly kind: "modeUnsupported";
          readonly reason: string;
      })
    | (RecordIdentity & {
          /** The payload names no repository, or one this endpoint does not serve. */
          readonly kind: "repositoryMismatch";
          /** `owner/repo`; `observed` is `"none"` where the payload names no repository. */
          readonly expected: string;
          readonly observed: string;
      });

/** Stamped when a record was reached without consulting the configuration. */
const CONFIG_NOT_CONSULTED_REVISION = "sha256:unconsulted";

/** Invalid JSON flows onward as an unreadable payload; the shell has no opinion. */
function parsePayload(bytes: Uint8Array): unknown {
    try {
        return JSON.parse(Buffer.from(bytes).toString("utf8"));
        // Stryker disable next-line BlockStatement: an emptied catch falls through to the same implicit undefined — the mutant is equivalent.
    } catch {
        return undefined;
    }
}

/** What a payload that names no repository observed. */
const NO_REPOSITORY = "none";

/** The one spelling every comparison and every record uses. */
function repositorySpelledBy(repository: RepositoryRef): string {
    return `${repository.owner}/${repository.repo}`;
}

/** Case-insensitively, because GitHub's names are: no two repositories differ only in case. */
function sameRepository(named: string, served: string): boolean {
    return named.toLowerCase() === served.toLowerCase();
}

/** What the run's one delivery came to: the kind of record it ended as, or why it ended as none. */
export type DeliveryOutcome =
    | {
          readonly kind: "completed";
          readonly record: ShellRecord["kind"];
          /** What an undecided record found: the errors, the mismatch, the reason. */
          readonly detail?: string;
      }
    | {
          readonly kind: "failed";
          /** The lane whose allowance refused a read of this pass, where one did (D192). */
          readonly pool?: Lane;
          readonly detail: string;
      };

/** The configuration as this lane read it, or why there is none: a rejected file, or a failed read. */
export type ConfigurationRead =
    | { readonly ok: true; readonly config: RepositoryConfig }
    | { readonly ok: false; readonly reason: "rejected" | "unreadable"; readonly detail: string };

export interface Deliveries {
    /** Decide the run's one delivery. Contained: a failure is a line and a value, never a throw. */
    decide(delivery: Delivery): Promise<DeliveryOutcome>;
    /**
     * The current configuration as this lane reads it.
     * Exposed for the sweep, so a firing is gated on the same file: two readers could disagree about active mode, and that disagreement writes to GitHub.
     */
    configuration(): Promise<ConfigurationRead>;
}

/** The one line an undecided record leaves behind, since nothing else stores it (D173). */
function undecidedDetail(record: ShellRecord): string | undefined {
    switch (record.kind) {
        case "configRejected":
            return record.errors
                .map(
                    (error) =>
                        `${error.code}${error.path === null ? "" : ` at ${error.path}`}: ${error.message}`,
                )
                .join("; ");
        case "repositoryMismatch":
            return `expected ${record.expected}, observed ${record.observed}`;
        case "modeUnsupported":
            return record.reason;
        default:
            return undefined;
    }
}

export function createDeliveries(options: DeliveriesOptions): Deliveries {
    const { capabilities, lane, repository, allowance, clock, log, configured } = options;
    const { configSource, decideItem } = lane;

    /** Station 4: fetch the text, parse it. Every rejection is a value. */
    const loadConfig = async (): Promise<{
        readonly revision: string;
        readonly result: ConfigResult;
    }> => {
        const loaded = await configSource.load();
        if (!loaded.ok) {
            if (loaded.permanent) {
                return {
                    revision: loaded.revision ?? UNREADABLE_CONFIG_REVISION,
                    result: {
                        ok: false,
                        // documentUnparseable, not a new code: the catalogue only admits codes a DOCUMENT can reach (D76).

                        errors: [
                            {
                                code: "documentUnparseable",
                                message: `unreadable before parsing: ${loaded.detail}`,
                                path: null,
                            },
                        ],
                    },
                };
            }
            // Transient: the throw fails this run, and the next event reads the file again.

            throw new Error(`configuration unavailable: ${loaded.detail}`);
        }
        const { document } = loaded;
        return {
            revision: document.revision,
            result: parseConfigDocument(document.text, {
                revision: document.revision,
                // Full declarations, not names: the parser reads each settings block against its own spec.

                knownCapabilities: capabilities.map((c) => c.declaration),
            }),
        };
    };

    const identityFor = (
        delivery: Delivery,
        configRevision: string,
        decidedAt: Date,
    ): RecordIdentity => ({
        deliveryId: delivery.deliveryId,
        event: delivery.eventName,
        receivedAt: delivery.receivedAt,
        decidedAt: decidedAt.toISOString(),
        configRevision,
    });

    const served = repositorySpelledBy(repository);

    /**
     * Build one delivery's canonical record, stations ③ to ⑤ in reading order.
     * The repository comes FIRST, before the configuration is read: which one a payload names is a permanent property of the bytes, so a config outage cannot turn a refusal into a failure.
     */
    const recordFor = async (delivery: Delivery): Promise<ShellRecord> => {
        const payload = parsePayload(delivery.payload);
        const spelled = repositoryNamedBy(payload);
        const observed = spelled === null ? NO_REPOSITORY : repositorySpelledBy(spelled);
        if (spelled === null || !sameRepository(observed, served)) {
            return {
                kind: "repositoryMismatch",
                ...identityFor(delivery, CONFIG_NOT_CONSULTED_REVISION, clock()),
                expected: served,
                observed,
            };
        }
        const config = await loadConfig();
        // One instant is the record's `decidedAt` AND the rows' `at`, so the ledger
        // never disagrees with the record it holds.

        const identity = identityFor(delivery, config.revision, clock());

        if (!config.result.ok) {
            // Fail closed and COMPLETE: the fixed file arrives as its own future delivery.

            return { kind: "configRejected", ...identity, errors: config.result.errors };
        }
        const parsed = config.result.config;
        configured?.(parsed);
        const decided = await decideItem(
            {
                kind: "delivery",
                deliveryId: identity.deliveryId,
                event: identity.event,
                payload,
            },
            parsed,
            identity.decidedAt,
            allowance,
        );
        return decided.kind === "modeUnsupported"
            ? { kind: "modeUnsupported", ...identity, reason: decided.reason }
            : { kind: "decision", ...identity, report: decided.report, effects: decided.outcomes };
    };

    /** What this lane's allowance turned away while the pass ran, or `null` (D192). */
    const refusedSince = (turnedAway: number): Refusal | null => {
        if (allowance === undefined || allowance.refusals() === turnedAway) return null;
        return allowance.lastRefusal();
    };

    /** A delivery that ended as no record: the one line it leaves, and the same as a value. */
    const notCompleted = (
        delivery: Delivery,
        error: unknown,
        refusal: Refusal | null,
    ): DeliveryOutcome => {
        const failed = {
            ...(refusal === null ? {} : { pool: refusal.lane }),
            detail: detailOf(error),
        };
        log({ event: "deliveryAttemptFailed", deliveryId: delivery.deliveryId, ...failed });
        return { kind: "failed", ...failed };
    };

    /** No configuration: the one line that says why, and the same as a value. */
    const unavailable = (reason: "rejected" | "unreadable", detail: string): ConfigurationRead => {
        log({ event: "configurationUnavailable", reason, detail });
        return { ok: false, reason, detail };
    };

    return {
        async decide(delivery: Delivery): Promise<DeliveryOutcome> {
            const turnedAway = allowance?.refusals() ?? 0;
            try {
                const record = await recordFor(delivery);
                // A record decided around a refused read is not this delivery's answer (D192).

                const refusal = refusedSince(turnedAway);
                if (refusal !== null) {
                    const spent = new Error(
                        `the webhook lane's ${refusal.lane} allowance refused a read`,
                    );
                    return notCompleted(delivery, spent, refusal);
                }
                const detail = undecidedDetail(record);
                const found = detail === undefined ? {} : { detail };
                log({
                    event: "deliveryCompleted",
                    deliveryId: delivery.deliveryId,
                    kind: record.kind,
                    ...found,
                });
                return { kind: "completed", record: record.kind, ...found };
            } catch (error) {
                return notCompleted(delivery, error, refusedSince(turnedAway));
            }
        },
        /** A read, never a decision: a rejected file and a failed read both end the caller's pass. */
        async configuration(): Promise<ConfigurationRead> {
            let loaded: Awaited<ReturnType<typeof loadConfig>>;
            try {
                loaded = await loadConfig();
            } catch (error) {
                return unavailable(
                    "unreadable",
                    error instanceof Error ? error.message : String(error),
                );
            }
            if (loaded.result.ok) return { ok: true, config: loaded.result.config };
            return unavailable(
                "rejected",
                loaded.result.errors.map((error) => `${error.code}: ${error.message}`).join("; "),
            );
        },
    };
}
