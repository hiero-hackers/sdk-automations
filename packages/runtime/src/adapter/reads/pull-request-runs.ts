/**
 * Whether GitHub lets a workflow's `pull_request_target` runs start. On a public repository it
 * refuses them unless an Actions policy allows the event (D256).
 */

import type { RepositoryRef } from "@hiero-hackers/automation-core";
import type { Allowance } from "../client/allowance.ts";
import {
    repoPath,
    type GitHubHttpClient,
    type GitHubHttpFailureClass,
} from "../client/contract.ts";
import { field, jsonRecordOf } from "../client/untrusted.ts";

/** How far back a refused run still says the event is refused now. */
const RECENT_MS = 7 * 24 * 60 * 60_000;

/** `unconfirmed`: a public repository whose runs this token may not read. `unknown`: nobody could say. */
export type PullRequestRuns = "starting" | "refused" | "unconfirmed" | "unknown";

export interface PullRequestRunsOptions {
    readonly client: GitHubHttpClient;
    readonly repository: RepositoryRef;
    /** The workflow file's name, or `null` where the runner named none. */
    readonly workflow: string | null;
    readonly now: Date;
    readonly allowance?: Allowance;
}

/** The refusals that mean the token lacks `actions: read`, which GitHub words three ways. */
function withheld({ kind }: GitHubHttpFailureClass): boolean {
    return (
        kind === "permissionMissing" ||
        kind === "forbiddenUnrecognized" ||
        kind === "notFoundOrNotInstalled"
    );
}

export async function pullRequestRunsOf({
    client,
    repository,
    workflow,
    now,
    allowance,
}: PullRequestRunsOptions): Promise<PullRequestRuns> {
    const repo = await client.request({ method: "GET", url: repoPath(repository) }, allowance);
    if (!repo.ok) return "unknown";
    const hidden = field(jsonRecordOf(repo.body), "private");
    if (hidden === true) return "starting";
    if (hidden !== false) return "unknown";
    if (workflow === null) return "unconfirmed";

    const since = new Date(now.getTime() - RECENT_MS).toISOString();
    const runs = await client.request(
        {
            method: "GET",
            url:
                `${repoPath(repository)}/actions/workflows/${encodeURIComponent(workflow)}/runs` +
                `?event=pull_request_target&created=${encodeURIComponent(`>${since}`)}&per_page=1`,
        },
        allowance,
    );
    if (!runs.ok) return withheld(runs.failure) ? "unconfirmed" : "unknown";
    const listed = field(jsonRecordOf(runs.body), "workflow_runs");
    if (!Array.isArray(listed)) return "unknown";
    return field(listed[0], "conclusion") === "startup_failure" ? "refused" : "starting";
}
