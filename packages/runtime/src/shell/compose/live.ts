/**
 * The live fill: the run's token in, one repository's seams out.
 * The only directory of the runtime allowed to reach the adapter at all.
 */

import type {
    AdmittedCapability,
    Allowance,
    Externals,
    RepositoryRef,
} from "@hiero-hackers/automation-core";
import {
    causeFingerprintOf,
    createAllowance,
    createFactsReader,
    createGitHubHttpClient,
    createReadBack,
    createWriteVerbs,
    githubConfigSource,
    installationGrants,
    liveExternalsForDelivery,
    orderingEvidenceSource,
    pullRequestRunsOf,
    staticTokenSource,
    wait,
    type AppIdentity,
    type FactsReader,
    type OrderingEvidenceOptions,
    type PullRequestRuns,
    type StaticTokenOptions,
} from "../../adapter/index.ts";
import type { Log } from "../log.ts";
import type { SweepFacts } from "../sweep/sweep.ts";
import type { RepositorySeams } from "./seams.ts";

/**
 * The sweep's seam, held against the adapter object that fills it.
 * The ONLY file allowed to see both, so the only place a drift can be caught. A CONSTRAINT rather than a conditional, which would evaluate to `never` and compile.
 */
type Satisfies<Contract, Given extends Contract> = Given;
type _SweepSeamIsTheAdapterSurface = Satisfies<SweepFacts, FactsReader>;

export interface LiveGitHub {
    readonly seams: RepositorySeams;
    /** The one allowance every request of the run is charged to (D192). */
    readonly allowance: Allowance;
    /** Whether a workflow's pull-request runs start; the Action asks (D256). */
    pullRequestRuns(workflow: string | null): Promise<PullRequestRuns>;
}

/** A run has no brake of its own: a maintainer disarms writes or disables the workflow. */
const KILL_SWITCH_ACTIVE = false;

/** The record's own fields, plus the seams a record cannot carry. */
export interface LiveOptions {
    /** The one repository the run serves (D264). */
    readonly repository: RepositoryRef;
    /** The token the run was handed, with what it grants and when it lapses. */
    readonly token: StaticTokenOptions;
    /** Who that token writes as, so the read-back knows the run's own comments. */
    readonly identity: AppIdentity;
    readonly writes: boolean;
    readonly clock: () => Date;
    /** The GitHub API origin; absent is api.github.com. */
    readonly apiOrigin?: string;
    /** Handed down because the adapter may not import the capabilities package. */
    readonly knownCapabilities: readonly AdmittedCapability[];
    /** The run's landed calls, as the adapter's ordering read asks for them (D159). */
    readonly ownWrites: OrderingEvidenceOptions["ownWrites"];
    readonly log: Log;
    /** Told when the configuration was read under its earlier name. */
    readonly onLegacyPath?: () => void;
}

export function liveGitHub({
    repository,
    token,
    identity,
    writes,
    clock,
    apiOrigin,
    knownCapabilities,
    ownWrites,
    log,
    onLegacyPath,
}: LiveOptions): LiveGitHub {
    const tokenSource = staticTokenSource(token);
    const http = createGitHubHttpClient({
        tokenSource,
        ...(apiOrigin === undefined ? {} : { apiOrigin }),
    });
    /** The whole of GitHub's pools, for the run. The clock rolls a window nobody can report (D196). */
    const allowance = createAllowance({
        share: 1,
        clock: () => clock().getTime(),
        onWindow: ({ pool, limit, remaining, resetAt }) => {
            log({ event: "limits", pool, limit, remaining, resetAt });
        },
    });
    const charged = { allowance };
    /** The item as GitHub holds it; the absence rule waits a real second. */
    const reader = createReadBack({ http, repository, ...charged, identity, clock, sleep: wait });

    /** The applier's externals, built FRESH on every call, excluding the delivery's own cause. */
    const effectExternals = async (payload?: unknown): Promise<Externals> => {
        const grants = await installationGrants(tokenSource);
        if (!grants.ok) {
            throw new Error(`the installation's grants could not be read: ${grants.failure.kind}`);
        }
        const cause = causeFingerprintOf(payload);
        return {
            killSwitchActive: KILL_SWITCH_ACTIVE,
            installationGrants: grants.grants,
            latestHumanChangeAt: orderingEvidenceSource({
                http,
                repository,
                ownWrites,
                ...charged,
                ...(cause === undefined ? {} : { cause }),
            }),
        };
    };

    const seams: RepositorySeams = {
        facts: (config, groups, mergesAsked) =>
            createFactsReader({ http, repository, config, clock, groups, mergesAsked, ...charged }),
        configSource: githubConfigSource({
            client: http,
            repository,
            ...charged,
            ...(onLegacyPath === undefined ? {} : { onLegacyPath }),
        }),
        // One call per delivery, so the seam below is bound to that delivery.

        externals: async ({ payload, deliveryId, config }) => {
            const outcome = await liveExternalsForDelivery(
                {
                    tokenSource,
                    http,
                    repository,
                    config,
                    knownCapabilities,
                    ...charged,
                    comments: reader.comments,
                    ownWrites,
                    onUnknownOrdering: (detail) => {
                        log({ event: "orderingUnknown", deliveryId, detail });
                    },
                },
                payload,
            );
            // Stryker disable next-line all: see above — no arrangement of the composition lets a test reach this branch; the config read fails on the same token first.
            // The config read always runs first on the same token source, so every way of
            // breaking the token surfaces there; this guards a token dying between reads.

            if (!outcome.ok) {
                // Stryker disable next-line all: as above.
                throw new Error(`live externals unavailable: ${outcome.failure.kind}`);
            }
            return { killSwitchActive: KILL_SWITCH_ACTIVE, ...outcome.facts };
        },
        writePath: writes
            ? {
                  writer: createWriteVerbs({ http, repository }),
                  reader,
                  externals: effectExternals,
              }
            : null,
        reader,
    };

    return {
        seams,
        allowance,
        pullRequestRuns: (workflow) =>
            pullRequestRunsOf({ client: http, repository, workflow, now: clock(), allowance }),
    };
}
