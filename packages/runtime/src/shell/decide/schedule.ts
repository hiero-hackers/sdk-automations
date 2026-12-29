/** When a repository wants sweeping, and what its sweep is called in a decision row (architecture.md §3). */

import type {
    EngineCapability,
    RepositoryConfig,
    RepositoryRef,
} from "@hiero-hackers/automation-core";

/** The one spelling of a repository's sweep, as every decision it makes names its source. */
export function sweepScheduleId(repository: RepositoryRef): string {
    return `sweep:${repository.owner}/${repository.repo}`;
}

/** Does this repository enable a capability that runs on a clock? */
export function wantsSweeping(
    config: RepositoryConfig,
    capabilities: readonly EngineCapability[],
): boolean {
    return capabilities.some(
        ({ declaration }) =>
            config.capabilities[declaration.name]?.enabled === true &&
            declaration.triggers.some((trigger) => trigger.kind === "schedule"),
    );
}

/** Does this repository enable a capability a pull-request event wakes? */
export function hearsPullRequests(
    config: RepositoryConfig,
    capabilities: readonly EngineCapability[],
): boolean {
    return capabilities.some(
        ({ declaration }) =>
            config.capabilities[declaration.name]?.enabled === true &&
            declaration.triggers.some(
                (trigger) => trigger.kind === "event" && trigger.event === "pull_request",
            ),
    );
}
