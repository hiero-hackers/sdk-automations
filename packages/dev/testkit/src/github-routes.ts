/**
 * GitHub as a script: the open items, their timelines and reviews, the dashboard's pull request
 * 38 linked to issue 37, one person's search counts, the configuration file and a pull request's
 * test merge of it, each answered with rate-limit headers and an ETag. One table behind both the in-process `fetch` script and the fake served over HTTP.
 * `calls` is what was charged.
 */

import { createHash } from "node:crypto";
import type { World } from "./world.ts";

export const HOUR = 3_600_000;
export const POOL_LIMIT = 5_000;
export const UPDATED = "2026-09-14T10:00:00.000Z";

export interface GitHubCall {
    method: string;
    path: string;
    status: number;
    pool: "core" | "graphql";
    window: number;
}

export interface GitHubScript {
    readonly now: () => Date;
    readonly config: () => string;
    /** GitHub's limit for each pool; absent is `POOL_LIMIT`. */
    readonly poolLimit?: number;
    /** While true, every request is refused as GitHub refuses one past a secondary limit. */
    readonly secondaryLimited?: (route: string) => boolean;
    /** The seconds that refusal asks the caller to wait; GitHub's is a minute. */
    readonly retryAfterSeconds?: () => number;
    /** While true, every write is refused as GitHub refuses an App without the grant. */
    readonly refusesWrites?: () => boolean;
    /** While true, the configuration file is absent. */
    readonly noConfig?: () => boolean;
    /** While true, the file is at its earlier name and `hammock.yml` is not there. */
    readonly legacyConfig?: () => boolean;
    /** The file a pull request's test merge was made on; absent is `config`, so nothing differs. */
    readonly configBefore?: () => string;
    /** The items whose writes land and read back; the route table answers everything else. */
    readonly world?: World;
    /** While true for a write, the world applies it and the gateway answers 502 instead. */
    readonly losesWriteReply?: (method: string, route: string) => boolean;
}

export interface GitHubRequest {
    readonly method: string;
    readonly path: string;
    readonly ifNoneMatch: string | null;
    readonly body: string;
    /** The query string, `?` included; the world pages a list by it. */
    readonly query?: string;
}

export interface GitHubReply {
    readonly status: number;
    readonly headers: Record<string, string>;
    readonly body: string | null;
}

const WRITE_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const CONFIG_FILE = "hammock.yml";
const LEGACY_CONFIG_FILE = "sdk-automations.yml";
const configFileOf = (script: GitHubScript): string =>
    script.legacyConfig?.() === true ? LEGACY_CONFIG_FILE : CONFIG_FILE;
const BLOB = (text: string): string => createHash("sha1").update(text).digest("hex");

/** One `file` field of a commit, as GraphQL answers a text file or a path that is not there. */
const fileOf = (text: string | null) =>
    text === null
        ? null
        : { object: { oid: BLOB(text), isTruncated: false, isBinary: false, text } };

/**
 * The answer to `TestMerge` for the pull request asked about: a clean merge onto `main`, holding
 * `config` over `configBefore` at the file's one path. A missing file is `null` beside its
 * `NOT_FOUND` error, as GitHub's.
 */
function testMerge(script: GitHubScript, requestBody: string): unknown {
    const asked = (JSON.parse(requestBody) as { variables?: { number?: unknown; path?: unknown } })
        .variables;
    const absent = script.noConfig?.() === true || asked?.path !== configFileOf(script);
    const after = absent ? null : script.config();
    const before = absent ? null : (script.configBefore?.() ?? script.config());
    const pull = ["repository", "pullRequest", "potentialMergeCommit"];
    const missing = [
        ["repository", "defaultBranchRef", "target", "file"],
        [...pull, "file"],
        [...pull, "parents", "nodes", 0, "file"],
    ].map((path) => ({ type: "NOT_FOUND", path, message: "Could not resolve file for path" }));
    return {
        data: {
            rateLimit: { cost: 1 },
            repository: {
                defaultBranchRef: { name: "main", target: { file: fileOf(before) } },
                pullRequest: {
                    number: asked?.number,
                    baseRefName: "main",
                    headRefOid: "a".repeat(40),
                    mergeable: "MERGEABLE",
                    potentialMergeCommit: {
                        file: fileOf(after),
                        parents: { nodes: [{ oid: "b".repeat(40), file: fileOf(before) }] },
                    },
                },
            },
        },
        ...(absent ? { errors: missing } : {}),
    };
}
const BOT = { login: "github-actions[bot]", type: "Bot" } as const;

const items = [12, 34].map((number) => ({
    number,
    state: "open",
    locked: false,
    updated_at: UPDATED,
    labels: [],
    user: { login: "ada" },
    assignees: [{ login: "ada" }],
    ...(number === 34 ? { pull_request: { url: "https://api.github.com/pulls/34" } } : {}),
}));

/** What `/issues?state=closed` answers: the one issue ada completed. */
const CLOSED = [
    {
        number: 9,
        state: "closed",
        state_reason: "completed",
        updated_at: UPDATED,
        labels: [],
        user: { login: "ada" },
        assignees: [{ login: "ada" }],
    },
];

const ROUTES: Record<string, unknown> = {
    "": { full_name: "scrubbed-1/scrubbed-2", default_branch: "main", private: false },
    "/issues": items,
    "/issues/12/timeline": [{ event: "assigned", assignee: { login: "ada" }, created_at: UPDATED }],
    "/issues/34/timeline": [
        {
            event: "assigned",
            actor: { login: "ada", type: "User" },
            assignee: { login: "ada" },
            created_at: UPDATED,
        },
    ],
    "/issues/12/comments": [],
    "/issues/34/comments": [],
    "/pulls/34": { number: 34, draft: false, created_at: UPDATED, head: { sha: "b".repeat(40) } },
    "/pulls/34/reviews": [],
    "/pulls/34/commits": [
        {
            sha: "b".repeat(40),
            parents: [],
            commit: {
                message: "Change the configuration",
                committer: { date: UPDATED },
                verification: { verified: false },
            },
        },
    ],
    "/issues/37": {
        number: 37,
        state: "open",
        locked: false,
        updated_at: UPDATED,
        labels: [],
        user: { login: "ada" },
        assignees: [{ login: "scrubbed-1" }],
    },
    "/issues/197": { number: 197, assignees: [] },
    "/issues/37/timeline": [],
    "/issues/38/timeline": [],
    "/pulls/38": { number: 38, mergeable: true, head: { sha: "a".repeat(40) } },
    "/pulls/38/reviews": [],
    "/pulls/38/files": [{ filename: "hammock.yml", status: "modified" }],
    "/pulls/34/files": [{ filename: "hammock.yml", status: "modified" }],
    "/actions/workflows/refused.yml/runs": { workflow_runs: [{ conclusion: "startup_failure" }] },
    "/pulls/38/commits": [
        {
            sha: "a".repeat(40),
            parents: [],
            commit: {
                message: "Change\n\nSigned-off-by: ada",
                committer: { date: UPDATED },
                verification: { verified: true },
            },
        },
    ],
    "/graphql": {
        data: {
            rateLimit: { cost: 1 },
            authored: { issueCount: 3 },
            merged: { issueCount: 2 },
            reviewed: { issueCount: 1 },
            repository: {
                nameWithOwner: "scrubbed-1/scrubbed-2",
                pullRequest: {
                    number: 38,
                    closingIssuesReferences: {
                        nodes: [
                            {
                                number: 37,
                                repository: { nameWithOwner: "scrubbed-1/scrubbed-2" },
                            },
                        ],
                        pageInfo: { hasNextPage: false, endCursor: null },
                    },
                },
                p0: {
                    number: 34,
                    closingIssuesReferences: {
                        nodes: [],
                        pageInfo: { hasNextPage: false, endCursor: null },
                    },
                },
            },
        },
    },
};

function jsonRecord(text: string): Record<string, unknown> {
    try {
        const parsed: unknown = JSON.parse(text);
        return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

/**
 * What a write answers: the body GitHub would, with ids, and no state kept. Stubbed: a comment's
 * id counts up from 1, a label list answers the names sent, an assignment answers the logins
 * sent; nothing written shows in a later read.
 */
function writeReply(
    method: string,
    route: string,
    text: string,
    id: () => number,
): { status: number; body: unknown } | undefined {
    const sent = jsonRecord(text);
    const now = UPDATED;
    if (method === "POST" && /^\/issues\/\d+\/comments$/.test(route)) {
        const comment = {
            id: id(),
            body: sent["body"],
            user: BOT,
            created_at: now,
            updated_at: now,
        };
        return { status: 201, body: comment };
    }
    if (method === "PATCH" && /^\/issues\/comments\/\d+$/.test(route)) {
        const found = /\d+$/.exec(route)?.[0] ?? "0";
        return {
            status: 200,
            body: { id: Number(found), body: sent["body"], user: BOT, updated_at: now },
        };
    }
    if (method === "POST" && /^\/issues\/\d+\/labels$/.test(route)) {
        const labels = Array.isArray(sent["labels"]) ? (sent["labels"] as unknown[]) : [];
        return { status: 200, body: labels.map((name) => ({ name })) };
    }
    if (method === "POST" && route === "/labels") {
        return { status: 201, body: { id: id(), name: sent["name"] } };
    }
    if (method === "DELETE" && /^\/issues\/\d+\/labels\/[^/]+$/.test(route)) {
        return { status: 200, body: [] };
    }
    if (method === "POST" && /^\/issues\/\d+\/assignees$/.test(route)) {
        const logins = Array.isArray(sent["assignees"]) ? (sent["assignees"] as unknown[]) : [];
        return { status: 201, body: { assignees: logins.map((login) => ({ login })) } };
    }
    if (method === "DELETE" && /^\/issues\/\d+\/assignees$/.test(route)) {
        return { status: 200, body: { assignees: [] } };
    }
    if (method === "PATCH" && /^\/pulls\/\d+$/.test(route)) {
        return { status: 200, body: { state: sent["state"] ?? "closed" } };
    }
    if (method === "PATCH" && /^\/issues\/\d+$/.test(route)) {
        return { status: 200, body: { body: sent["body"] } };
    }
    if ((method === "PUT" || method === "DELETE") && /^\/issues\/\d+\/lock$/.test(route)) {
        return { status: 204, body: null };
    }
    return undefined;
}

/** One page of a world's list as GitHub pages it: `per_page` entries and a Link to the last. */
function pageOf(
    body: unknown,
    path: string,
    query: string | undefined,
): { body: unknown; link?: string } {
    const asked = new URLSearchParams(query);
    if (!Array.isArray(body)) return { body };
    const size = Number(asked.get("per_page") ?? 30);
    const page = Number(asked.get("page") ?? 1);
    if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(page) || page < 1) {
        throw new Error("Expected a positive integer for page and per_page");
    }
    const last = Math.max(1, Math.ceil(body.length / size));
    const at = (n: number): string => {
        asked.set("page", String(n));
        return `<https://api.github.com${path}?${asked.toString()}>`;
    };
    const links = page < last ? [`${at(page + 1)}; rel="next"`, `${at(last)}; rel="last"`] : [];
    return {
        body: body.slice((page - 1) * size, page * size),
        ...(links.length === 0 ? {} : { link: links.join(", ") }),
    };
}

export function githubScript(script: GitHubScript) {
    const calls: GitHubCall[] = [];
    const poolLimit = script.poolLimit ?? POOL_LIMIT;
    let ids = 0;
    const charged = new Map<string, number>();
    let tallied = 0;
    /** The calls one pool was charged for in one window, tallied as `calls` grows. */
    const chargedIn = (pool: string, window: number): number => {
        for (; tallied < calls.length; tallied += 1) {
            const call = calls[tallied];
            if (call?.status !== 200) continue;
            const key = `${call.pool}:${String(call.window)}`;
            charged.set(key, (charged.get(key) ?? 0) + 1);
        }
        return charged.get(`${pool}:${String(window)}`) ?? 0;
    };
    const answer = (request: GitHubRequest): GitHubReply => {
        const { path } = request;
        const route = path.replace(/^\/repos\/[^/]+\/[^/]+/, "");
        const window = script.now().getTime();
        if (script.secondaryLimited?.(route) === true) {
            calls.push({ method: request.method, path, status: 403, pool: "core", window });
            return {
                status: 403,
                headers: { "retry-after": String(script.retryAfterSeconds?.() ?? 60) },
                body: JSON.stringify({ message: "You have exceeded a secondary rate limit." }),
            };
        }
        const pool = route === "/graphql" ? "graphql" : "core";
        const limits = (etag?: string): Record<string, string> => ({
            "x-ratelimit-limit": String(poolLimit),
            "x-ratelimit-remaining": String(poolLimit - chargedIn(pool, window)),
            "x-ratelimit-reset": String(Math.floor((window + HOUR) / 1_000)),
            "x-ratelimit-resource": pool,
            ...(etag === undefined ? {} : { etag }),
        });
        const writing = WRITE_METHODS.has(request.method) && route !== "/graphql";
        if (writing && script.refusesWrites?.() === true) {
            calls.push({ method: request.method, path, status: 403, pool, window });
            return {
                status: 403,
                headers: limits(),
                body: JSON.stringify({
                    message: "Resource not accessible by integration",
                    documentation_url: "https://docs.github.com/rest",
                }),
            };
        }
        // A world read is tagged by its content, so a state that moves never reads as a 304.
        const held = script.world?.answer(request.method, route, request.body);
        if (held !== undefined) {
            if (writing && script.losesWriteReply?.(request.method, route) === true) {
                calls.push({ method: request.method, path, status: 502, pool, window });
                return {
                    status: 502,
                    headers: {},
                    body: JSON.stringify({ message: "Server Error" }),
                };
            }
            const page =
                request.method === "GET"
                    ? pageOf(held.body, path, request.query)
                    : { body: held.body };
            const link = page.link === undefined ? {} : { link: page.link };
            const text = JSON.stringify(page.body);
            const etag =
                request.method === "GET" && held.status === 200 ? `"${BLOB(text)}"` : undefined;
            const status = etag !== undefined && request.ifNoneMatch === etag ? 304 : held.status;
            calls.push({ method: request.method, path, status, pool, window });
            return {
                status,
                headers: { ...limits(etag), ...link },
                body: status === 304 ? null : text,
            };
        }
        const notFound = (message: string): GitHubReply => {
            calls.push({ method: request.method, path, status: 404, pool, window });
            return { status: 404, headers: limits(), body: JSON.stringify({ message }) };
        };
        if (writing) {
            const written = writeReply(request.method, route, request.body, () => (ids += 1));
            if (written === undefined) return notFound("no route");
            calls.push({ method: request.method, path, status: written.status, pool, window });
            return {
                status: written.status,
                headers: limits(),
                body: written.body === null ? null : JSON.stringify(written.body),
            };
        }
        const text = script.config();
        const named = [CONFIG_FILE, LEGACY_CONFIG_FILE].some(
            (file) => route === `/contents/${file}`,
        );
        const config =
            route === `/contents/${configFileOf(script)}` && script.noConfig?.() !== true;
        const closedList =
            route === "/issues" && new URLSearchParams(request.query).get("state") === "closed";
        if (named && !config) return notFound("Not Found");
        const merging =
            route === "/graphql" && request.body.includes('"operationName":"TestMerge"');
        const body = merging
            ? testMerge(script, request.body)
            : config
              ? {
                    type: "file",
                    encoding: "base64",
                    sha: "a".repeat(40),
                    content: Buffer.from(text).toString("base64"),
                }
              : closedList
                ? CLOSED
                : (ROUTES[route] ?? (/^\/issues\/\d+\/timeline$/.test(route) ? [] : undefined));
        if (body === undefined) return notFound("no route");
        const etag = `"${config ? createHash("sha1").update(text).digest("hex") : "unchanged"}"`;
        const status = request.ifNoneMatch === etag ? 304 : 200;
        calls.push({ method: request.method, path, status, pool, window });
        return {
            status,
            headers: limits(pool === "core" ? etag : undefined),
            body: status === 304 ? null : JSON.stringify(body),
        };
    };
    return { calls, answer };
}
