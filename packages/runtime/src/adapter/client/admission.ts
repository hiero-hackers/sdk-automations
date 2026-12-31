/**
 * The endpoint-permission matrix as code: may this request be sent, and with which grants?
 * Nothing here sends anything, waits, or reads a response; that is `http.ts`.
 */

import type { PermissionGrant } from "@hiero-hackers/automation-core";
import {
    bodyOf,
    GITHUB_API_ORIGIN,
    isWrite,
    notSentFailure,
    type GitHubFailure,
    type GitHubGraphqlRequest,
    type GitHubRequest,
    type GitHubWriteRequest,
    type NotSentReason,
} from "./contract.ts";
import { writeEndpointOf, type WriteEndpoint } from "./endpoints.ts";
import type { InstallationToken } from "./token.ts";
import { jsonRecordOf } from "./untrusted.ts";

type GitHubApiUrl =
    | { readonly ok: true; readonly url: URL }
    | { readonly ok: false; readonly refused: "malformedUrl" | "disallowedOrigin" };

function githubApiUrl(rawUrl: string, origin: string): GitHubApiUrl {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return { ok: false, refused: "malformedUrl" };
    }
    return url.origin === origin ? { ok: true, url } : { ok: false, refused: "disallowedOrigin" };
}

/** What admitting a write learned, for the client's retry policy, its grants and its cache. */
export interface AdmittedWrite {
    readonly endpoint: WriteEndpoint;
    /** The grant this endpoint needs — the pull surface's is not the issue surface's. */
    readonly grant: PermissionGrant;
    /** The lane the send takes, the shape's to say. */
    readonly lane: "default" | "contentCreation";
    readonly invalidates: readonly string[];
}

/** A request as it may be sent, or the refusal that stops it here. */
export type AdmittedRequest =
    | {
          readonly ok: true;
          readonly request: GitHubRequest;
          readonly write: AdmittedWrite | null;
          /** The read grants this request needs — per GraphQL operation, empty for a GET. */
          readonly reads: readonly PermissionGrant[];
      }
    | { readonly ok: false; readonly refusal: GitHubFailure };

const refused = (
    reason: Exclude<NotSentReason, "brokenSeam" | "allowanceExhausted">,
): AdmittedRequest => ({
    ok: false,
    refusal: notSentFailure(reason),
});

/**
 * The GraphQL operations this package may POST, and the grants each needs.
 * An operation absent from here reaches `/graphql` never, and these reach nothing else.
 */
const GRAPHQL_OPERATIONS: Readonly<Record<string, readonly PermissionGrant[]>> = {
    LinkedIssues: ["issues:read", "pull_requests:read"],
    LinkedIssuesBatch: ["issues:read", "pull_requests:read"],
    ContributionCounts: ["issues:read", "pull_requests:read"],
    TestMerge: ["contents:read", "pull_requests:read"],
};

/** The declared operation of a POST body, or `null` when the body does not name one. */
function operationOf(body: string): string | null {
    const named = jsonRecordOf(body);
    if (named === null) return null;
    const operationName = named["operationName"];
    const query = named["query"];
    if (typeof operationName !== "string" || typeof query !== "string") return null;
    if (!Object.hasOwn(GRAPHQL_OPERATIONS, operationName)) return null;
    // Each operation names its own query, so neither may answer for the other.

    return new RegExp(`^\\s*query\\s+${operationName}(?:\\s|\\()`).test(query)
        ? operationName
        : null;
}

function admitGraphql(request: GitHubGraphqlRequest, url: URL, origin: string): AdmittedRequest {
    if (url.href !== `${origin}/graphql`) return refused("disallowedMethod");
    if (typeof request.body !== "string") return refused("invalidBody");
    const operation = operationOf(request.body);
    if (operation === null) return refused("invalidBody");
    return {
        ok: true,
        request: { ...request, url: url.href },
        write: null,
        reads: GRAPHQL_OPERATIONS[operation]!,
    };
}

/** Whether a body names exactly the keys its endpoint allows, each as text. */
const holdsOnly = (record: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean =>
    Object.keys(record).length === keys.length &&
    keys.every((key) => typeof record[key] === "string");

/**
 * A write against the per-endpoint allowlist.
 * The body rule is the shape's, not the method's: label removal and lock changes carry none, while assignment release is a DELETE that must.
 */
function admitWrite(request: GitHubWriteRequest, url: URL, origin: string): AdmittedRequest {
    const write = writeEndpointOf(request.method, url, origin);
    if (write === null) return refused("disallowedMethod");
    // Unreachable through the type, and the retry policy reads this field.

    if (request.idempotency !== "idempotent" && request.idempotency !== "nonIdempotent") {
        return refused("invalidBody");
    }
    const body = bodyOf(request);
    if (write.body === "none") {
        if (body !== undefined) return refused("invalidBody");
    } else {
        const record = body === undefined ? null : jsonRecordOf(body);
        if (record === null) return refused("invalidBody");
        if (write.only !== null && !holdsOnly(record, write.only)) return refused("invalidBody");
    }
    return { ok: true, request: { ...request, url: url.href }, write, reads: [] };
}

/**
 * The admitted methods, the pinned origin (GitHub's unless the client names another), the named
 * GraphQL operations, the confirmed write endpoints. It runs before a token is acquired.
 */
export function admit(request: GitHubRequest, origin: string = GITHUB_API_ORIGIN): AdmittedRequest {
    const write = isWrite(request);
    if (!write && request.method !== "GET" && request.method !== "POST") {
        return refused("disallowedMethod");
    }
    const parsed = githubApiUrl(request.url, origin);
    if (!parsed.ok) return refused(parsed.refused);
    if (write) return admitWrite(request, parsed.url, origin);
    if (request.method === "POST") return admitGraphql(request, parsed.url, origin);
    return { ok: true, request: { ...request, url: parsed.url.href }, write: null, reads: [] };
}

function hasReadGrant(token: InstallationToken, required: PermissionGrant): boolean {
    const write = `${required.slice(0, -4)}write`;
    return token.grants.some((grant) => grant === required || grant === write);
}

/**
 * Grants the admission gate named and the token does not carry.
 * A read is satisfied by the matching write grant; a write by the one its own endpoint names, and nothing weaker (D123).
 */
export function missingGrants(
    reads: readonly PermissionGrant[],
    write: AdmittedWrite | null,
    token: InstallationToken,
): readonly PermissionGrant[] {
    if (write !== null) {
        return token.grants.some((grant) => grant === write.grant) ? [] : [write.grant];
    }
    return reads.filter((grant) => !hasReadGrant(token, grant));
}
