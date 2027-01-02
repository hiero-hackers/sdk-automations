/**
 * What GitHub says the item looks like now, and when "absent" may be believed.
 * A write is a promise; a read-back is the proof (`design/architecture.md` §5).
 * Presence is answered on FIRST sight; absence only after a second read a full gap
 * later, because a wrong "absent" duplicates a comment (D46). REST only — GraphQL
 * and search reads were never measured, and search indexing is known to lag.
 */

import {
    changesOutstanding,
    labelKey,
    type CommentFact,
    type ItemFacts,
    type ItemRef,
    type Presence,
    type ReadBack,
    type ReadBackOutcome,
    type RepositoryRef,
} from "@hiero-hackers/automation-core";
import type { Allowance } from "../client/allowance.ts";
import {
    advertisesNextPage,
    describeFailure,
    lastPageFromLink,
    repoPath,
    type GitHubHttpClient,
} from "../client/contract.ts";
import {
    readChangesRequestedAt,
    readLastCommitAt,
    readPullRequestActivity,
    readWorkingBy,
} from "../reads/facts.ts";
import { readAssigneesOf } from "../reads/resolvers/index.ts";
import { field, jsonArrayOf, jsonRecordOf } from "../client/untrusted.ts";

// ─── The chosen bounds ───────────────────────────────────────────────

/**
 * The gap two reads must straddle before absence is believed.
 * Protocol 6.7 measured a p95 of 462 ms from write to visible; this is twice that.
 */
export const ABSENCE_CONFIRMATION_GAP_MS = 1_000;

const READ_BACK_PAGE_SIZE = 100;

/**
 * Pages one read-back will walk before it refuses to answer.
 * Past the cap it refuses rather than answering from a partial list.
 */
const MAX_READ_BACK_PAGES = 5;

// ─── What a read-back is built from ──────────────────────────────────

/**
 * Who this process is on GitHub, so it can recognise its own writing. Injected.
 * Two fields rather than one because either can go missing; either match is enough.
 */
export interface AppIdentity {
    readonly appId: string;
    readonly botLogin: string;
}

/**
 * Seams the composition root fills, none of them optional.
 * `clock` and `sleep` are REQUIRED: a default holds the gap to a clock nobody chose.
 */
export interface ReadBackOptions {
    readonly http: GitHubHttpClient;
    readonly repository: RepositoryRef;
    /** What these reads are charged to; unset spends from no lane (D192). */
    readonly allowance?: Allowance;
    readonly identity: AppIdentity;
    readonly clock: () => Date;
    readonly sleep: (milliseconds: number) => Promise<void>;
}

// ─── Reading the bytes ───────────────────────────────────────────────

/**
 * Was this comment written by THIS App? Either signal is enough.
 * GitHub sends the App id as a number; the comparison is made on the string spelling.
 */
function authoredByApp(entry: unknown, identity: AppIdentity): boolean {
    const viaAppId = field(field(entry, "performed_via_github_app"), "id");
    if (typeof viaAppId === "number" && String(viaAppId) === identity.appId) return true;
    const user = field(entry, "user");
    return field(user, "type") === "Bot" && field(user, "login") === identity.botLogin;
}

/** One comment as this file reports it, or `null` when it cannot be read. */
function commentFactOf(entry: unknown, identity: AppIdentity): CommentFact | null {
    const id = field(entry, "id");
    const body = field(entry, "body");
    if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof body !== "string") {
        return null;
    }
    const createdAt = field(entry, "created_at");
    const updatedAt = field(entry, "updated_at");
    return {
        id,
        body,
        authoredByApp: authoredByApp(entry, identity),
        ...(typeof createdAt === "string" ? { createdAt } : {}),
        ...(typeof updatedAt === "string" ? { updatedAt } : {}),
    };
}

/** One label's name, or `null` when the entry does not carry one. */
function labelNameOf(entry: unknown): string | null {
    const name = field(entry, "name");
    return typeof name === "string" && name.length > 0 ? name : null;
}

/**
 * One item's facts, or `null` when the body does not carry all of them.
 * Whole or nothing. `merged` and `draft` are read only for a pull request, and required there.
 */
function itemFactsOf(body: string, kind: ItemRef["kind"]): ItemFacts | null {
    const record = jsonRecordOf(body);
    if (record === null) return null;
    const state = field(record, "state");
    if (state !== "open" && state !== "closed") return null;
    const locked = field(record, "locked");
    if (typeof locked !== "boolean") return null;
    const entries = field(record, "labels");
    if (!Array.isArray(entries)) return null;
    const labels: string[] = [];
    for (const entry of entries) {
        const name = labelNameOf(entry);
        if (name === null) return null;
        labels.push(name);
    }
    const closed = state === "closed";
    if (kind === "issue") return { labels, closed, merged: false, draft: false, locked };
    const merged = field(record, "merged");
    const draft = field(record, "draft");
    return typeof merged === "boolean" && typeof draft === "boolean"
        ? { labels, closed, merged, draft, locked }
        : null;
}

// ─── The read-back ───────────────────────────────────────────────────

export function createReadBack({
    http,
    repository,
    identity,
    clock,
    sleep,
    allowance,
}: ReadBackOptions): ReadBack {
    /** The shape the sibling readers take: this client, this repository, this lane. */
    const reads = { http, repository, ...(allowance === undefined ? {} : { allowance }) };

    /**
     * Every page of one list, or the reason the list is incomplete.
     * Incomplete is a refusal, never a shorter list.
     */
    const readList = async (base: string): Promise<ReadBackOutcome<readonly unknown[]>> => {
        const entries: unknown[] = [];
        let lastPage = 1;
        for (let page = 1; page <= MAX_READ_BACK_PAGES; page += 1) {
            const outcome = await http.request(
                {
                    url: `${base}?per_page=${String(READ_BACK_PAGE_SIZE)}&page=${String(page)}`,
                    method: "GET",
                },
                allowance,
            );
            if (!outcome.ok) {
                return {
                    ok: false,
                    detail: `GitHub refused the read: ${describeFailure(outcome.failure)}`,
                };
            }
            const parsed = jsonArrayOf(outcome.body);
            if (parsed === null) {
                return { ok: false, detail: "GitHub's list body was not a JSON array" };
            }
            entries.push(...parsed);
            const link = outcome.headers.link;
            if (page === 1) {
                const named = lastPageFromLink(link);
                if (named !== null && named > MAX_READ_BACK_PAGES) {
                    return {
                        ok: false,
                        detail: `the list is longer than ${String(MAX_READ_BACK_PAGES)} pages`,
                    };
                }
                lastPage = named ?? lastPage;
            }
            if (page >= lastPage && !advertisesNextPage(link)) return { ok: true, value: entries };
        }
        return {
            ok: false,
            detail: `the list is longer than ${String(MAX_READ_BACK_PAGES)} pages`,
        };
    };

    /** A list read and mapped, refusing whole rather than dropping an entry. */
    const readMapped = async <T>(
        base: string,
        readOne: (entry: unknown) => T | null,
        what: string,
    ): Promise<ReadBackOutcome<readonly T[]>> => {
        const raw = await readList(base);
        if (!raw.ok) return raw;
        const values: T[] = [];
        for (const entry of raw.value) {
            const value = readOne(entry);
            if (value === null)
                return { ok: false, detail: `GitHub returned an unreadable ${what}` };
            values.push(value);
        }
        return { ok: true, value: values };
    };

    const issuePath = (item: ItemRef): string =>
        `${repoPath(repository)}/issues/${String(item.number)}`;

    const comments = (item: ItemRef): Promise<ReadBackOutcome<readonly CommentFact[]>> =>
        readMapped(
            `${issuePath(item)}/comments`,
            (entry) => commentFactOf(entry, identity),
            "comment",
        );

    const labels = (item: ItemRef): Promise<ReadBackOutcome<readonly string[]>> =>
        readMapped(`${issuePath(item)}/labels`, labelNameOf, "label");

    /**
     * The item, from the endpoint that reports its own kind.
     * `/issues/{n}` answers a pull request without `merged`, which is what this establishes.
     */
    const readItem = async (item: ItemRef): Promise<ReadBackOutcome<ItemFacts>> => {
        const resource = item.kind === "issue" ? "issues" : "pulls";
        const outcome = await http.request(
            {
                url: `${repoPath(repository)}/${resource}/${String(item.number)}`,
                method: "GET",
            },
            allowance,
        );
        if (!outcome.ok) {
            return {
                ok: false,
                detail: `GitHub refused the read: ${describeFailure(outcome.failure)}`,
            };
        }
        const facts = itemFactsOf(outcome.body, item.kind);
        return facts === null
            ? { ok: false, detail: "GitHub returned an unreadable item" }
            : { ok: true, value: facts };
    };

    /** The issue's body from the item read; GitHub holds an empty one as `null` (6.18). */
    const issueBody = async (item: ItemRef): Promise<ReadBackOutcome<string>> => {
        const outcome = await http.request({ url: issuePath(item), method: "GET" }, allowance);
        if (!outcome.ok) {
            return {
                ok: false,
                detail: `GitHub refused the read: ${describeFailure(outcome.failure)}`,
            };
        }
        const record = jsonRecordOf(outcome.body);
        const body = field(record, "body");
        if (record !== null && body === null) return { ok: true, value: "" };
        return typeof body === "string"
            ? { ok: true, value: body }
            : { ok: false, detail: "GitHub returned an unreadable issue body" };
    };

    /**
     * D46 over one predicate: present on first sight, absent only after a full gap.
     * The clock is consulted after the pause as well as before; an unconfirmed gap is `unknown`.
     */
    const presenceOf = async <T>(
        read: () => Promise<ReadBackOutcome<readonly T[]>>,
        matches: (value: T) => boolean,
    ): Promise<Presence> => {
        const first = await read();
        if (!first.ok) return "unknown";
        if (first.value.some(matches)) return "present";

        let firstAt: number;
        try {
            firstAt = clock().getTime();
        } catch {
            return "unknown";
        }
        try {
            await sleep(ABSENCE_CONFIRMATION_GAP_MS);
            // A timer keeps the monotonic clock, so the wall clock can read its second a millisecond short;
            // the top-up is capped so a clock set back cannot stall the sweep.
            const short = firstAt + ABSENCE_CONFIRMATION_GAP_MS - clock().getTime();
            if (short > 0) await sleep(Math.min(short, ABSENCE_CONFIRMATION_GAP_MS));
        } catch {
            return "unknown";
        }
        const second = await read();
        if (!second.ok) return "unknown";
        if (second.value.some(matches)) return "present";
        let secondAt: number;
        try {
            secondAt = clock().getTime();
        } catch {
            return "unknown";
        }
        return secondAt - firstAt >= ABSENCE_CONFIRMATION_GAP_MS ? "absent" : "unknown";
    };

    /**
     * The SWEEP's two readers, judged by core's one rule rather than a second one here.
     * `false` for an issue is the fact, not a guess: it has no review decision to lift.
     */
    const changesRequestedOn = async (item: ItemRef): Promise<ReadBackOutcome<boolean>> => {
        if (item.kind !== "pullRequest") return { ok: true, value: false };
        const requested = await readChangesRequestedAt(reads, item.number);
        if (!requested.ok) return requested;
        const commit = await readLastCommitAt(reads, item.number);
        if (!commit.ok) return commit;
        return {
            ok: true,
            value: changesOutstanding({
                changesRequestedAt: requested.value,
                lastCommitAt: commit.value,
            }),
        };
    };

    /** The repository's own label list is read one name at a time: the answer is the status. */
    const labelDefined = async (label: string): Promise<Presence> => {
        const outcome = await http.request({
            url: `${repoPath(repository)}/labels/${encodeURIComponent(label)}`,
            method: "GET",
        });
        if (outcome.ok) return "present";
        return outcome.failure.kind === "notFoundOrNotInstalled" ? "absent" : "unknown";
    };

    return {
        comments,
        labels,
        item: readItem,
        issueBody,
        changesRequested: changesRequestedOn,
        activity: (item, working, login) =>
            item.kind === "pullRequest"
                ? readPullRequestActivity(reads, item.number, working)
                : readWorkingBy(reads, item.number, working, login),
        // The resolvers' reader, not a second one: assignees arrive whole on the item (6.9).
        assignees: (item) => readAssigneesOf(reads, item.number),
        commentPresence: (item, matches) => presenceOf(() => comments(item), matches),
        // GitHub keeps a label's own spelling when one is added under another case (D55).
        labelPresence: (item, label) =>
            presenceOf(
                () => labels(item),
                (name) => labelKey(name) === labelKey(label),
            ),
        labelDefined,
    };
}
