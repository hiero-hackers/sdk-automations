/**
 * The adapter's answers to the questions core lets a capability ask: one arm per
 * name in core's `RESOLVER_NAMES`, and nothing else. Every answer is VERIFIED on
 * this side — whatever fails a check becomes a typed failure, never a shorter list
 * (`design/architecture.md` §2, "unknown is not an answer"). A read the endpoint
 * matrix has not confirmed is implemented here and answered `unavailable`, never sent.
 */

import {
    managedMarkerPayload,
    matchesManagedComment,
    ABSENT_CONFIG_REVISION,
    CONFIG_PATH,
    CONFIG_PATHS,
    LEGACY_CONFIG_PATH,
    isAutomationLogin,
    meaningsOfLabels,
    parseConfig,
    revisionOf,
    skillsOfLabels,
    parseConfigDocument,
    type AdmittedCapability,
    type CommitAttestation,
    type ConfigAtHead,
    type ConfigBefore,
    type ConfigResult,
    type ContributionCounts,
    type ItemRef,
    type RepositoryConfig,
    type RepositoryRef,
    type ResolverAnswer,
    type ResolverName,
    type ResolverOutput,
    type ResolverSource,
    type ReviewActivity,
} from "@hiero-hackers/automation-core";
import type { Allowance } from "../client/allowance.ts";
import {
    advertisesNextPage,
    lastPageFromLink,
    repoPath,
    type GitHubHttpClient,
} from "../client/contract.ts";
import { wait } from "../client/http.ts";
import { decodeContents } from "./config.ts";
import { readContributionCounts } from "./counts.ts";
import type { RepositoryReads } from "./facts.ts";
import { httpFailure, unavailable, type ResolverFailure } from "./failures.ts";
import { instant, MAX_COMMITS, readChangesRequestedAt, readReviewActivity } from "./items.ts";
import { readLinkedIssues } from "./links.ts";
import { readTestMerge, type FileAt, type TestMerge } from "./test-merge.ts";
import { field, jsonArrayOf, jsonRecordOf } from "../client/untrusted.ts";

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
    /** The read-back's comment list, which knows who the run writes as; unset answers no notices. */
    // Spelled out, not imported: the read-back imports this file.
    readonly comments?: (item: ItemRef) => Promise<
        | {
              readonly ok: true;
              readonly value: readonly { readonly body: string; readonly authoredByApp: boolean }[];
          }
        | { readonly ok: false; readonly detail: string }
    >;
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

/** GitHub's maximum, so one question costs as few calls as it can. */
const PAGE_SIZE = 100;

/** How many pages one list read may walk before the honest answer is that nobody read it. */
const MAX_LIST_PAGES = 10;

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

/** Enough pages to reach the ceiling, and not one more. */
const MAX_COMMIT_PAGES = Math.ceil(MAX_COMMITS / PAGE_SIZE);

/** Does this commit message carry a DCO trailer? */
function hasSignoff(message: string): boolean {
    return message.split("\n").some((line) => /^\s*Signed-off-by:\s*\S/i.test(line));
}

/** One entry of the commits list, or `null` when the shape is not GitHub's. */
function attestationOf(entry: unknown): CommitAttestation | null {
    const sha = field(entry, "sha");
    const commit = field(entry, "commit");
    const message = field(commit, "message");
    const parents = field(entry, "parents");
    const committedAt = instant(field(field(commit, "committer"), "date"));
    if (typeof sha !== "string" || sha.length === 0 || typeof message !== "string") return null;
    if (!Array.isArray(parents) || committedAt === null) return null;
    return {
        sha,
        // The subject line alone; no check reads the body.

        summary: message.split("\n")[0] ?? "",
        signedOff: hasSignoff(message),
        verified: field(field(commit, "verification"), "verified") === true,
        committedAt,
        merge: parents.length > 1,
    };
}

/**
 * Every commit of a pull request, or the reason there is no complete answer.
 * `verified` is GitHub's word and not a signature this file checks.
 */
export async function readCommitAttestations(
    { http, repository, allowance }: ResolverSourceOptions,
    number: number,
): Promise<ResolverAnswer<readonly CommitAttestation[]>> {
    const base = `${repoPath(repository)}/pulls/${String(number)}/commits`;
    const commits: CommitAttestation[] = [];
    for (let page = 1; page <= MAX_COMMIT_PAGES; page += 1) {
        const outcome = await http.request(
            {
                url: `${base}?per_page=${String(PAGE_SIZE)}&page=${String(page)}`,
                method: "GET",
            },
            allowance,
        );
        if (!outcome.ok) return httpFailure(outcome, allowance);
        const entries = jsonArrayOf(outcome.body);
        if (entries === null) return unavailable("GitHub returned malformed commit data");
        for (const entry of entries) {
            const attestation = attestationOf(entry);
            if (attestation === null) return unavailable("GitHub returned malformed commit data");
            commits.push(attestation);
        }
        if (entries.length < PAGE_SIZE) break;
    }
    // A list AT the ceiling is no answer, not a short one.

    return commits.length >= MAX_COMMITS
        ? unavailable(
              `GitHub lists at most ${String(MAX_COMMITS)} commits per pull request, and this one reached that limit`,
          )
        : { ok: true, value: commits };
}

/** The `commitAttestations` arm: the item's number, then the reader above. */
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

/** GitHub login syntax, anchored to the greeting rather than any mention in the body. */
const REFUSAL_GREETING =
    /^<!-- hiero-automation:\{[^\r\n]*\} -->\r?\n\r?\nHi @([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?), (?:only an issue marked\b|this issue is at the\b|this issue cannot be claimed\b)/;

/**
 * Implemented but not dispatched until the lab probe has a result for it. The marker publishes only a digest, so recover the topic from
 * the exact refusal greeting and retain it only when the reconstructed identity matches.
 */
export async function readNoticesOn(
    { comments }: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<ResolverOutput<"noticesOn">>> {
    const number = itemNumber(input, "issue");
    const capability = field(input, "capability");
    if (number === null || typeof capability !== "string" || capability === "") {
        return unavailable("noticesOn requires a valid issue item and a capability");
    }
    if (comments === undefined) return unavailable("noticesOn has no comment reader");
    const item = { kind: "issue", number } as const;
    const read = await comments(item);
    if (!read.ok) return unavailable(read.detail);
    // The injected reader is expected to validate the GitHub response as a whole.
    // Keep this boundary defensive as it is also replaceable in tests and compositions.
    if (!Array.isArray(read.value)) {
        return unavailable("noticesOn received an unreadable comments list");
    }

    const notices = new Map<string, { login: string; body: string }>();
    for (const entry of read.value) {
        if (
            typeof entry !== "object" ||
            entry === null ||
            typeof entry.body !== "string" ||
            typeof entry.authoredByApp !== "boolean"
        ) {
            return unavailable("noticesOn received an unreadable comment");
        }
        const { body, authoredByApp } = entry;
        const login = REFUSAL_GREETING.exec(body)?.[1];
        if (login === undefined) continue;
        const marker = managedMarkerPayload({ capability, item, kind: "notice", topic: login });
        const key = login.toLowerCase();
        if (matchesManagedComment({ body, authoredByApp }, marker).matches && !notices.has(key)) {
            notices.set(key, { login, body });
        }
    }
    return { ok: true, value: [...notices.values()] };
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

/**
 * Every entry of one login's issue list in one state, or the reason there is no complete answer.
 * A list still advertising a successor past the walk's bound is a failure, not a short list.
 */
async function assignedPages(
    { http, repository, allowance }: RepositoryReads,
    login: string,
    state: "open" | "closed",
): Promise<{ readonly ok: true; readonly entries: readonly unknown[] } | ResolverFailure> {
    const url = `${repoPath(repository)}/issues`;
    const entries: unknown[] = [];
    let lastPage = 1;
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
        const outcome = await http.request(
            {
                url:
                    `${url}?per_page=${String(PAGE_SIZE)}&page=${String(page)}` +
                    `&state=${state}&assignee=${encodeURIComponent(login)}`,
                method: "GET",
            },
            allowance,
        );
        if (!outcome.ok) return httpFailure(outcome, allowance);
        const read = jsonArrayOf(outcome.body);
        if (read === null) return unavailable("GitHub returned malformed assignment data");
        entries.push(...read);
        const link = outcome.headers["link"];
        if (page === 1) lastPage = lastPageFromLink(link) ?? lastPage;
        if (page >= lastPage && !advertisesNextPage(link)) return { ok: true, entries };
    }
    return unavailable(`GitHub assignment pagination exceeded ${String(MAX_LIST_PAGES)} pages`);
}

/** One issue of an assigned list, as far as either reader needs it. */
interface AssignedIssue {
    readonly number: number;
    readonly labels: readonly string[];
    /** GitHub's `state_reason`, unjudged. */
    readonly closedAs: unknown;
}

/**
 * One list entry: `null` is a pull request, or an issue the login does not hold.
 * The `assignee=` filter's answer is re-checked, and a shape that is not GitHub's is `"unparsable"`.
 */
function assignedIssue(entry: unknown, wanted: string): AssignedIssue | null | "unparsable" {
    const number = field(entry, "number");
    const labels = field(entry, "labels");
    const assignees = field(entry, "assignees");
    if (
        typeof number !== "number" ||
        !Number.isSafeInteger(number) ||
        number < 1 ||
        !Array.isArray(labels) ||
        !Array.isArray(assignees)
    ) {
        return "unparsable";
    }
    if (field(entry, "pull_request") !== undefined) return null;

    const names: string[] = [];
    for (const label of labels) {
        const name = field(label, "name");
        if (typeof name !== "string") return "unparsable";
        names.push(name);
    }
    // Read every login before judging any: a bad shape must REFUSE, not fail to match.

    const holders: string[] = [];
    for (const assignee of assignees) {
        const each = field(assignee, "login");
        if (typeof each !== "string") return "unparsable";
        holders.push(each.toLowerCase());
    }
    return holders.includes(wanted)
        ? { number, labels: names, closedAs: field(entry, "state_reason") }
        : null;
}

/** One login's issues in one state, every entry parsed, or the reason nobody read them. */
async function assignedIssues(
    options: ResolverSourceOptions,
    input: unknown,
    state: "open" | "closed",
    asked: ResolverName,
): Promise<{ readonly ok: true; readonly issues: readonly AssignedIssue[] } | ResolverFailure> {
    const login = field(input, "login");
    if (typeof login !== "string" || login.length === 0) {
        return unavailable(`${asked} requires a valid login`);
    }

    const listed = await assignedPages(options, login, state);
    if (!listed.ok) return listed;

    const wanted = login.toLowerCase();
    const issues: AssignedIssue[] = [];
    for (const entry of listed.entries) {
        const issue = assignedIssue(entry, wanted);
        if (issue === "unparsable") return unavailable("GitHub returned malformed assignment data");
        if (issue !== null) issues.push(issue);
    }
    return { ok: true, issues };
}

/** Every open issue one login is assigned to, with the meanings its labels projected to. */
async function openAssignments(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<ResolverOutput<"openAssignments">>> {
    const read = await assignedIssues(options, input, "open", "openAssignments");
    if (!read.ok) return read;
    return {
        ok: true,
        value: read.issues.map(({ number, labels }) => ({
            item: { kind: "issue", number },
            meanings: meaningsOfLabels(options.config, labels),
        })),
    };
}

/** GitHub's reason for an issue closed as done; any other reason is no completion (D272). */
const COMPLETED = "completed";

/**
 * Every issue one login is assigned to that closed as completed, with its skill tiers.
 * A closed issue carrying no reason is a failure to read, never a completion.
 */
async function completedAssignments(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<ResolverOutput<"completedAssignments">>> {
    const read = await assignedIssues(options, input, "closed", "completedAssignments");
    if (!read.ok) return read;
    if (read.issues.some(({ closedAs }) => typeof closedAs !== "string")) {
        return unavailable("GitHub returned malformed assignment data");
    }
    return {
        ok: true,
        value: read.issues
            .filter(({ closedAs }) => closedAs === COMPLETED)
            .map(({ number, labels }) => ({
                item: { kind: "issue", number },
                skills: skillsOfLabels(options.config, labels),
            })),
    };
}

// ─── The configuration a pull request proposes ───────────────────────

/**
 * How this pull request changes each configuration file it touches, by path. A status is
 * GitHub's own word and is only ever compared; a path the pull request leaves alone has none.
 */
type ConfigStatuses = ReadonlyMap<string, string>;
type ConfigFileChanges = { readonly ok: true; readonly statuses: ConfigStatuses } | ResolverFailure;

/** How much of a commit's name a report prints. */
const SHORT_SHA = 7;

const isConfigPath = (value: unknown): value is string =>
    typeof value === "string" && CONFIG_PATHS.some((path) => path === value);

/**
 * Did this pull request change a configuration file, and how?
 * A rename AWAY from a path is its removal; a path is matched exactly (`CONFIG_PATHS`, D93).
 */
async function configFileChanges(
    { http, repository, allowance }: RepositoryReads,
    number: number,
): Promise<ConfigFileChanges> {
    const url = `${repoPath(repository)}/pulls/${String(number)}/files`;
    const statuses = new Map<string, string>();
    let lastPage = 1;
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
        const outcome = await http.request(
            {
                url: `${url}?per_page=${String(PAGE_SIZE)}&page=${String(page)}`,
                method: "GET",
            },
            allowance,
        );
        if (!outcome.ok) return httpFailure(outcome, allowance);
        const entries = jsonArrayOf(outcome.body);
        if (entries === null) return unavailable("GitHub returned malformed pull request files");

        for (const entry of entries) {
            const filename = field(entry, "filename");
            const status = field(entry, "status");
            const previous = field(entry, "previous_filename");
            if (typeof filename !== "string" || typeof status !== "string") {
                return unavailable("GitHub returned malformed pull request files");
            }
            if (isConfigPath(previous) && !statuses.has(previous))
                statuses.set(previous, "removed");
            if (isConfigPath(filename)) statuses.set(filename, status);
        }
        if (statuses.size === CONFIG_PATHS.length) return { ok: true, statuses };

        const link = outcome.headers["link"];
        if (page === 1) lastPage = lastPageFromLink(link) ?? lastPage;
        if (page >= lastPage && !advertisesNextPage(link)) return { ok: true, statuses };
    }
    return unavailable(`GitHub pull request files exceeded ${String(MAX_LIST_PAGES)} pages`);
}

/** One copy of the file, parsed; `null` is no file, which reads as the parser's own no-file answer. */
function parsedAt(
    text: string | null,
    knownCapabilities: readonly AdmittedCapability[],
): { readonly revision: string; readonly result: ConfigResult } {
    if (text === null) {
        const revision = ABSENT_CONFIG_REVISION;
        return { revision, result: parseConfig(null, { revision, knownCapabilities }) };
    }
    const revision = revisionOf(text);
    return { revision, result: parseConfigDocument(text, { revision, knownCapabilities }) };
}

const textOf = (file: FileAt): string | null => (file.present ? file.text : null);

/** One file at a commit; `null` is a 404, which only the caller can read as absence. */
async function fileAtCommit(
    { http, repository, allowance }: RepositoryReads,
    path: string,
    sha: string,
): Promise<ResolverAnswer<string | null>> {
    const outcome = await http.request(
        {
            url: `${repoPath(repository)}/contents/${path}?ref=${encodeURIComponent(sha)}`,
            method: "GET",
        },
        allowance,
    );
    if (!outcome.ok) {
        return outcome.failure.kind === "notFoundOrNotInstalled"
            ? { ok: true, value: null }
            : httpFailure(outcome, allowance);
    }
    const decoded = decodeContents(outcome.body);
    if (decoded.kind !== "document") {
        return unavailable(
            decoded.kind === "defective"
                ? `the proposed config file is unreadable: ${decoded.detail}`
                : "GitHub returned an unrecognized contents response",
        );
    }
    return { ok: true, value: decoded.text };
}

/**
 * The pull request's own copy at its head commit, for when GitHub holds no test merge: the
 * first of `CONFIG_PATHS` there. The file list says which are gone and which must be there. A
 * path it does not name is absent on a 404: the test merge was just read from this repository.
 */
async function configAtCommit(
    reads: RepositoryReads,
    sha: string,
    statuses: ConfigStatuses,
): Promise<ResolverAnswer<string | null>> {
    for (const path of CONFIG_PATHS) {
        const status = statuses.get(path);
        if (status === "removed") continue;
        const file = await fileAtCommit(reads, path, sha);
        if (!file.ok || file.value !== null) return file;
        if (status !== undefined) {
            return unavailable(
                "the head commit holds no config file where the file list names one",
            );
        }
    }
    return { ok: true, value: null };
}

/** GitHub's words for a file the pull request's list says was not at the path before. */
const ARRIVES = ["added", "renamed", "copied"];

/** Whether one path's two copies in the test merge are what the file list says of it. */
function agrees(status: string | undefined, before: FileAt, after: FileAt): boolean {
    if (status === undefined) return before.present === after.present;
    if (after.present === (status === "removed")) return false;
    return before.present || ARRIVES.includes(status);
}

const DISAGREE = "the test merge and the pull request's file list disagree about the file";

/** The configuration on each side of a test merge, and the read that says how the merge stands. */
interface MergedConfig {
    readonly read: TestMerge;
    /** `null` where GitHub holds no merge. */
    readonly sides: {
        readonly base: string;
        readonly before: FileAt;
        readonly after: FileAt;
        /** The default branch's tip no longer holds the copy the merge was made on. */
        readonly stale: boolean;
    } | null;
}

/**
 * The configuration before and after a pull request, from its test merge: on each side the
 * first of `CONFIG_PATHS` present. The earlier name is read only where `CONFIG_PATH` is
 * missing from a side, and only from the same merge.
 */
async function mergedConfig(
    options: ResolverSourceOptions,
    number: number,
    statuses: ConfigStatuses,
): Promise<ResolverAnswer<MergedConfig>> {
    const sleep = options.sleep ?? wait;
    const staleAt = (read: TestMerge, before: FileAt): boolean =>
        read.tipBlob !== (before.present ? before.blob : null);

    const current = await readTestMerge(options, number, CONFIG_PATH, sleep);
    if (!current.ok) return current;
    const read = current.value;
    const { merge } = read;
    if (merge === null) return { ok: true, value: { read, sides: null } };
    if (!agrees(statuses.get(CONFIG_PATH), merge.before, merge.after)) return unavailable(DISAGREE);
    const stale = staleAt(read, merge.before);
    if (merge.before.present && merge.after.present) {
        return { ok: true, value: { read, sides: { ...merge, stale } } };
    }

    const earlier = await readTestMerge(options, number, LEGACY_CONFIG_PATH, sleep);
    if (!earlier.ok) return earlier;
    const legacy = earlier.value.merge;
    if (legacy === null || legacy.base !== merge.base) {
        return unavailable("the test merge changed between its two reads");
    }
    if (!agrees(statuses.get(LEGACY_CONFIG_PATH), legacy.before, legacy.after)) {
        return unavailable(DISAGREE);
    }
    return {
        ok: true,
        value: {
            read,
            sides: {
                base: merge.base,
                before: merge.before.present ? merge.before : legacy.before,
                after: merge.after.present ? merge.after : legacy.after,
                stale: stale || staleAt(earlier.value, legacy.before),
            },
        },
    };
}

/**
 * What the configuration would be if this pull request were merged, and the file it was
 * merged onto — report inputs only. A file missing from one side is absence only where the
 * pull request's own file list said so (D51, D122); the comparison is the test merge's (D283).
 */
async function configAtHead(
    options: ResolverSourceOptions,
    input: unknown,
): Promise<ResolverAnswer<ConfigAtHead>> {
    const { knownCapabilities } = options;
    const number = itemNumber(input, "pullRequest");
    if (number === null) return unavailable("configAtHead requires a valid pull request item");

    const change = await configFileChanges(options, number);
    if (!change.ok) return change;
    if (change.statuses.size === 0) return { ok: true, value: { touched: false } };

    const merged = await mergedConfig(options, number, change.statuses);
    if (!merged.ok) return merged;
    const { read, sides } = merged.value;
    const { verdict, baseBranch, defaultBranch } = read;
    const elsewhere: ConfigBefore | null =
        baseBranch === defaultBranch
            ? null
            : { compared: false, why: "notDefaultBranch", branch: baseBranch };

    if (sides === null) {
        const own = await configAtCommit(options, read.headSha, change.statuses);
        if (!own.ok) return own;
        return {
            ok: true,
            value: {
                touched: true,
                ...parsedAt(own.value, knownCapabilities),
                before: elsewhere ?? {
                    compared: false,
                    why: verdict === "CONFLICTING" ? "conflicting" : "mergeUnknown",
                },
            },
        };
    }

    return {
        ok: true,
        value: {
            touched: true,
            ...parsedAt(textOf(sides.after), knownCapabilities),
            before: elsewhere ?? {
                compared: true,
                branch: defaultBranch,
                commit: sides.base.slice(0, SHORT_SHA),
                stale: sides.stale,
                result: parsedAt(textOf(sides.before), knownCapabilities).result,
            },
        },
    };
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
