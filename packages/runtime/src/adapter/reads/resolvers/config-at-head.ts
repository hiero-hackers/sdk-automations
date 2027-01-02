/**
 * The configuration a pull request proposes: what the file would be if the pull request
 * were merged, and the copy it was merged onto. The merge read itself is `test-merge.ts`;
 * the arm a capability asks through is `index.ts`.
 */

import {
    ABSENT_CONFIG_REVISION,
    CONFIG_PATH,
    CONFIG_PATHS,
    LEGACY_CONFIG_PATH,
    parseConfig,
    parseConfigDocument,
    revisionOf,
    type AdmittedCapability,
    type ConfigAtHead,
    type ConfigBefore,
    type ConfigResult,
    type ResolverAnswer,
} from "@hiero-hackers/automation-core";
import { advertisesNextPage, lastPageFromLink, repoPath } from "../../client/contract.ts";
import { wait } from "../../client/http.ts";
import { field, jsonArrayOf } from "../../client/untrusted.ts";
import { decodeContents } from "../config.ts";
import { httpFailure, unavailable, type ResolverFailure } from "../failures.ts";
import { PAGE_SIZE, type RepositoryReads } from "../items.ts";
import { readTestMerge, type FileAt, type TestMerge } from "../test-merge.ts";

/** What this read goes through, the declarations it parses by, and its pause between asks. */
export interface ConfigAtHeadReads extends RepositoryReads {
    readonly knownCapabilities: readonly AdmittedCapability[];
    readonly sleep?: (milliseconds: number) => Promise<void>;
}

/** How many pages one list read may walk before the honest answer is that nobody read it. */
const MAX_LIST_PAGES = 10;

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
    options: ConfigAtHeadReads,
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
export async function readConfigAtHead(
    options: ConfigAtHeadReads,
    number: number,
): Promise<ResolverAnswer<ConfigAtHead>> {
    const { knownCapabilities } = options;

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
