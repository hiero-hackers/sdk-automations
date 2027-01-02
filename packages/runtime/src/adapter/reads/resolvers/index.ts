/**
 * The adapter's answers to the questions core lets a capability ask: one arm per
 * name in core's `RESOLVER_NAMES`, and nothing else. Every answer is VERIFIED on
 * this side — whatever fails a check becomes a typed failure, never a shorter list
 * (`design/architecture.md` §2, "unknown is not an answer"). A read the endpoint
 * matrix has not confirmed is implemented here and answered `unavailable`, never sent.
 */

import {
    isAutomationLogin,
    type AdmittedCapability,
    type CommitAttestation,
    type ConfigAtHead,
    type ContributionCounts,
    type ItemRef,
    type RepositoryConfig,
    type RepositoryRef,
    type ResolverAnswer,
    type ResolverName,
    type ResolverSource,
    type ReviewActivity,
} from "@hiero-hackers/automation-core";
import type { Allowance } from "../../client/allowance.ts";
import { repoPath, type GitHubHttpClient } from "../../client/contract.ts";
import { completedAssignments, openAssignments } from "./assignments.ts";
import { readCommitAttestations } from "./commits.ts";
import { readConfigAtHead } from "./config-at-head.ts";
import { readContributionCounts } from "./counts.ts";
import type { RepositoryReads } from "../facts.ts";
import { httpFailure, unavailable } from "../failures.ts";
import { readChangesRequestedAt, readReviewActivity } from "../items.ts";
import { readLinkedIssues } from "../links.ts";
import { field, jsonRecordOf } from "../../client/untrusted.ts";

export interface ResolverSourceOptions {
    readonly http: GitHubHttpClient;
    readonly repository: RepositoryRef;
    /** What these reads are charged to; unset spends from no lane (D192). */
    readonly allowance?: Allowance;
    /** The mappings the two assignment lists project each issue's labels through (authoring.md §3.2). */
    readonly config: RepositoryConfig;
    /** The declarations the shell ships; the adapter may not import them itself. */
    readonly knownCapabilities: readonly AdmittedCapability[];
    /** The pause before asking again about a merge GitHub has not judged; unset is the real timer. */
    readonly sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * The reads the endpoint-permission matrix records as confirmed, each with its citation.
 * A name absent from this list is answered `unavailable` rather than sent.
 */
export const CONFIRMED_RESOLVER_READS = [
    // GraphQL `closingIssuesReferences` — Issues R — `2026-08-29T20-51-00.386Z#same-repository`
    "linkedIssues",
    // No call: GitHub gives every App actor the `[bot]` suffix.
    "isAutomationActor",
    // `GET /repos/{o}/{r}/pulls/{n}` — Pull requests R — `2026-07-23T19-41-18-911Z#3`
    "mergeability",
    // `GET /repos/{o}/{r}/issues` — Issues R — `2026-07-23T19-36-29-346Z#1–6`
    "openAssignments",
    // The same list with `state=closed` — Issues R — `2026-07-23T19-36-29-346Z#1–6`
    "completedAssignments",
    // files, the test merge by GraphQL, contents (with `ref`) — Pull requests R, Contents R — `2026-07-23T20-16-41-190Z#7`, protocol 6.19, run 53042973456, `2026-07-23T19-09-37-225Z#2`
    "configAtHead",
    // `GET /repos/{o}/{r}/pulls/{n}/commits` — Pull requests R — `2026-09-12T06-31-36-229Z#23`
    "commitAttestations",
    // `GET /repos/{o}/{r}/issues/{n}` — Issues R — `2026-09-12T06-31-36-229Z#27`
    "assigneesOf",
    // `GET /repos/{o}/{r}/pulls/{n}/reviews` — Pull requests R — `2026-09-12T06-31-36-229Z#10`
    "changesRequested",
    // the same reviews list, and the item timeline on a pull request number — Pull requests R — `2026-09-12T06-31-36-229Z#10`, `#15`
    "reviewActivity",
    // GraphQL `search(type: ISSUE) { issueCount }`, three aliases — Issues R + Pull requests R — protocol 6.17, run 53005875695
    "contributionCounts",
] as const satisfies readonly ResolverName[];

/** One of `CONFIRMED_RESOLVER_READS` — a name the dispatch below must answer. */
type ConfirmedRead = (typeof CONFIRMED_RESOLVER_READS)[number];

function isConfirmedRead(query: ResolverName): query is ConfirmedRead {
    return (CONFIRMED_RESOLVER_READS as readonly ResolverName[]).includes(query);
}

// ─── The item reads ──────────────────────────────────────────────────

/**
 * Which item is this about? An input naming no plausible one is `unavailable`.
 * Never a throw: a resolver runs inside a capability's own evaluation.
 */
function itemNumber(input: unknown, kind: ItemRef["kind"]): number | null {
    const item = field(input, "item");
    const number = field(item, "number");
    return field(item, "kind") === kind &&
        typeof number === "number" &&
        Number.isSafeInteger(number) &&
        number >= 1
        ? number
        : null;
}

/** The `linkedIssues` arm: the item's number, then the per-item read (`links.ts`). */
async function linkedIssues(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<readonly ItemRef[]>> {
    const number = itemNumber(input, "pullRequest");
    return number === null
        ? unavailable("linkedIssues requires a valid pull request item")
        : readLinkedIssues(options, number);
}

/** The `commitAttestations` arm: the item's number, then the reader (`commits.ts`). */
async function commitAttestations(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<readonly CommitAttestation[]>> {
    const number = itemNumber(input, "pullRequest");
    return number === null
        ? unavailable("commitAttestations requires a valid pull request item")
        : readCommitAttestations(options, number);
}

/**
 * Can GitHub merge this pull request cleanly?
 * GitHub reports `null` while it is still computing; that is neither `true` nor `false`.
 */
async function mergeability(
    { http, repository, allowance }: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<boolean>> {
    const number = itemNumber(input, "pullRequest");
    if (number === null) return unavailable("mergeability requires a valid pull request item");

    const outcome = await http.request(
        { url: `${repoPath(repository)}/pulls/${String(number)}`, method: "GET" },
        allowance,
    );
    if (!outcome.ok) return httpFailure(outcome, allowance);
    const body = jsonRecordOf(outcome.body);
    if (body === null) return unavailable("GitHub returned malformed pull request data");
    if (body["number"] !== number) {
        return unavailable("GitHub answered about a different pull request");
    }
    const mergeable = body["mergeable"];
    if (typeof mergeable !== "boolean") {
        return unavailable("GitHub has not finished computing whether this branch merges cleanly");
    }
    return { ok: true, value: mergeable };
}

/**
 * The logins assigned to one item. Unpaged: GitHub caps assignees at ten.
 * Takes only what it reads through, so the release's read-back can call it without a configuration it has no business holding.
 */
export async function readAssigneesOf(
    { http, repository, allowance }: RepositoryReads,
    number: number,
): Promise<ResolverAnswer<readonly string[]>> {
    const outcome = await http.request(
        { url: `${repoPath(repository)}/issues/${String(number)}`, method: "GET" },
        allowance,
    );
    if (!outcome.ok) return httpFailure(outcome, allowance);
    const body = jsonRecordOf(outcome.body);
    if (body === null) return unavailable("GitHub returned malformed issue data");
    if (body["number"] !== number) return unavailable("GitHub answered about a different issue");

    const assignees = body["assignees"];
    if (!Array.isArray(assignees)) return unavailable("GitHub returned malformed issue data");
    const logins: string[] = [];
    for (const assignee of assignees) {
        const login = field(assignee, "login");
        if (typeof login !== "string" || login.length === 0) {
            return unavailable("GitHub returned malformed issue data");
        }
        logins.push(login);
    }
    return { ok: true, value: logins };
}

/**
 * The `assigneesOf` arm: the item's number, then the reader above.
 * An ISSUE number only; the matrix row was cited on an issue.
 */
async function assigneesOf(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<readonly string[]>> {
    const number = itemNumber(input, "issue");
    return number === null
        ? unavailable("assigneesOf requires a valid issue item")
        : readAssigneesOf(options, number);
}

/** The `changesRequested` arm: the reviews list, folded by the sweep's own fold (`items.ts`). */
async function changesRequested(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<Date | null>> {
    const number = itemNumber(input, "pullRequest");
    if (number === null) return unavailable("changesRequested requires a valid pull request item");
    const read = await readChangesRequestedAt(options, number);
    return read.ok ? read : unavailable(read.detail);
}

/** The `reviewActivity` arm: the reviews list and the timeline, each read whole or not answered. */
async function reviewActivity(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<ReviewActivity>> {
    const number = itemNumber(input, "pullRequest");
    if (number === null) return unavailable("reviewActivity requires a valid pull request item");
    const read = await readReviewActivity(options, number);
    return read.ok ? read : unavailable(read.detail);
}

/** The `configAtHead` arm: the item's number, then the reader (`config-at-head.ts`). */
async function configAtHead(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<ConfigAtHead>> {
    const number = itemNumber(input, "pullRequest");
    if (number === null) return unavailable("configAtHead requires a valid pull request item");
    return readConfigAtHead(options, number);
}

/** GitHub gives every App actor the `[bot]` suffix, so no call is needed. */
function isAutomationActor(input: unknown): ResolverAnswer<boolean> {
    const login = field(input, "login");
    return typeof login === "string" && login.length > 0
        ? { ok: true, value: isAutomationLogin(login) }
        : unavailable("isAutomationActor requires a valid login");
}

/** The `contributionCounts` arm: the login, then the search read (`counts.ts`). */
async function contributionCounts(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<ContributionCounts>> {
    const login = field(input, "login");
    return typeof login === "string"
        ? readContributionCounts(options, login)
        : unavailable("contributionCounts requires a valid login");
}

export function createResolverSource(options: ResolverSourceOptions): ResolverSource {
    // Exhaustive, with no default arm: a new `RESOLVER_NAMES` entry is a compile error.
    const resolve = async (
        query: ResolverName,
        input: unknown,
    ): Promise<ResolverAnswer<unknown>> => {
        // The matrix gate, before the dispatch: an unconfirmed read is implemented, not sent.
        if (!isConfirmedRead(query)) {
            return unavailable(
                `"${query}" reads an endpoint the permission matrix has not confirmed`,
            );
        }
        switch (query) {
            case "linkedIssues":
                return linkedIssues(options, input);
            case "isAutomationActor":
                return isAutomationActor(input);
            case "mergeability":
                return mergeability(options, input);
            case "openAssignments":
                return openAssignments(options, input);
            case "completedAssignments":
                return completedAssignments(options, input);
            case "configAtHead":
                return configAtHead(options, input);
            case "commitAttestations":
                return commitAttestations(options, input);
            case "assigneesOf":
                return assigneesOf(options, input);
            case "changesRequested":
                return changesRequested(options, input);
            case "reviewActivity":
                return reviewActivity(options, input);
            case "contributionCounts":
                return contributionCounts(options, input);
        }
    };
    // The one erasure: the switch above is what makes the per-name pairing true.
    return resolve as ResolverSource;
}
