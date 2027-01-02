/**
 * A pull request's test merge and one file on each side of it, in a single GraphQL
 * read (protocol 6.19). The merge's first parent is the base it was made on, so the
 * two copies differ by the pull request alone. The arm that asks is `resolvers/index.ts`.
 */

import type { ResolverAnswer } from "@hiero-hackers/automation-core";
import { GITHUB_GRAPHQL_URL } from "../client/contract.ts";
import { field, jsonRecordOf } from "../client/untrusted.ts";
import { graphqlFailure, httpFailure, unavailable } from "./failures.ts";
import type { RepositoryReads } from "./items.ts";

const BLOB = "object { ... on Blob { oid isTruncated isBinary text } }";

const TEST_MERGE_QUERY = `query TestMerge($owner: String!, $repo: String!, $number: Int!, $path: String!) {
  rateLimit { cost }
  repository(owner: $owner, name: $repo) {
    defaultBranchRef {
      name
      target { ... on Commit { file(path: $path) { object { ... on Blob { oid } } } } }
    }
    pullRequest(number: $number) {
      number
      baseRefName
      headRefOid
      mergeable
      potentialMergeCommit {
        file(path: $path) { ${BLOB} }
        parents(first: 1) { nodes { oid file(path: $path) { ${BLOB} } } }
      }
    }
  }
}`;

/** One side's copy of the file: its text and blob, or absent from that commit. */
export type FileAt =
    | { readonly present: true; readonly blob: string; readonly text: string }
    | { readonly present: false };

/** GitHub's verdict on merging a pull request; `UNKNOWN` for the seconds it takes to reach one. */
const VERDICTS = ["MERGEABLE", "CONFLICTING", "UNKNOWN"] as const;

/** How long GitHub is given to judge a merge it was first asked about; it took four seconds at most. */
export const VERDICT_GAP_MS = 5_000;

/** What GitHub holds for one pull request; `merge` is `null` on a conflict, and until it has judged. */
export interface TestMerge {
    readonly headSha: string;
    readonly verdict: (typeof VERDICTS)[number];
    readonly baseBranch: string;
    readonly defaultBranch: string;
    /** The file's blob at the default branch's tip, or `null` where the tip has none. */
    readonly tipBlob: string | null;
    readonly merge: {
        /** The base commit the merge was made on: its first parent. */
        readonly base: string;
        readonly before: FileAt;
        readonly after: FileAt;
    } | null;
}

const OBJECT_NAME = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const malformed = () => unavailable("GitHub returned a malformed test merge");

const objectName = (value: unknown): string | null =>
    typeof value === "string" && OBJECT_NAME.test(value) ? value : null;

/** GraphQL answers a missing file as `null` beside a `NOT_FOUND` error at that `file`. */
function onlyMissingFiles(errors: readonly unknown[]): boolean {
    return errors.every((error) => {
        const path = field(error, "path");
        return (
            field(error, "type") === "NOT_FOUND" && Array.isArray(path) && path.at(-1) === "file"
        );
    });
}

/** One `file` field: absent, readable text, or `null` for what is not text GitHub sent whole. */
function fileAt(commit: unknown): FileAt | null {
    const file = field(commit, "file");
    if (file === null) return { present: false };
    const blob = field(file, "object");
    const oid = objectName(field(blob, "oid"));
    const text = field(blob, "text");
    if (oid === null || typeof text !== "string") return null;
    if (field(blob, "isTruncated") !== false || field(blob, "isBinary") !== false) return null;
    return { present: true, blob: oid, text };
}

/** The file's blob at the default branch's tip; `undefined` for a shape that is not GitHub's. */
function tipBlobOf(defaultBranch: unknown): string | null | undefined {
    const file = field(field(defaultBranch, "target"), "file");
    if (file === null) return null;
    return objectName(field(field(file, "object"), "oid")) ?? undefined;
}

/** The merge and its two copies; `null` for no merge, `undefined` for a shape that is not GitHub's. */
function mergeOf(pull: unknown): TestMerge["merge"] | "unreadable" | undefined {
    const merge = field(pull, "potentialMergeCommit");
    if (merge === null) return null;
    const parents = field(field(merge, "parents"), "nodes");
    const parent: unknown = Array.isArray(parents) ? parents[0] : undefined;
    const base = objectName(field(parent, "oid"));
    if (base === null) return undefined;
    const before = fileAt(parent);
    const after = fileAt(merge);
    return before === null || after === null ? "unreadable" : { base, before, after };
}

/** One request for a pull request's test merge, read as GitHub answered it this once. */
async function askTestMerge(
    context: RepositoryReads,
    number: number,
    path: string,
): Promise<ResolverAnswer<TestMerge>> {
    const { owner, repo } = context.repository;
    const outcome = await context.http.request(
        {
            url: GITHUB_GRAPHQL_URL,
            method: "POST",
            body: JSON.stringify({
                operationName: "TestMerge",
                query: TEST_MERGE_QUERY,
                variables: { owner, repo, number, path },
            }),
        },
        context.allowance,
    );
    if (!outcome.ok) return httpFailure(outcome, context.allowance);

    const root = jsonRecordOf(outcome.body);
    if (root === null) return malformed();
    const errors = field(root, "errors") ?? [];
    if (!Array.isArray(errors)) return malformed();
    // Any other error leaves a partial answer, and a partial answer is no answer.
    if (!onlyMissingFiles(errors)) return graphqlFailure(outcome, errors);

    const repository = field(field(root, "data"), "repository");
    const pull = field(repository, "pullRequest");
    const defaultBranch = field(repository, "defaultBranchRef");
    if (field(pull, "number") !== number) return malformed();

    const headSha = objectName(field(pull, "headRefOid"));
    const baseBranch = field(pull, "baseRefName");
    const defaultName = field(defaultBranch, "name");
    const tipBlob = tipBlobOf(defaultBranch);
    const merge = mergeOf(pull);
    const verdict = VERDICTS.find((known) => known === field(pull, "mergeable"));
    if (headSha === null || typeof baseBranch !== "string" || typeof defaultName !== "string") {
        return malformed();
    }
    if (tipBlob === undefined || merge === undefined || verdict === undefined) return malformed();
    if (merge === "unreadable") {
        return unavailable(
            "the config file in the test merge is not text GitHub sends whole: too large, binary, or not a file",
        );
    }
    return {
        ok: true,
        value: { headSha, verdict, baseBranch, defaultBranch: defaultName, tipBlob, merge },
    };
}

/**
 * One pull request's test merge, with `path` read at the merge and at the base it was made on.
 * GitHub judges a merge when first asked, so an unknown verdict is asked for once more after
 * `VERDICT_GAP_MS`; the second answer stands whatever it is (D286).
 */
export async function readTestMerge(
    context: RepositoryReads,
    number: number,
    path: string,
    sleep: (milliseconds: number) => Promise<void>,
): Promise<ResolverAnswer<TestMerge>> {
    const first = await askTestMerge(context, number, path);
    if (!first.ok || first.value.merge !== null || first.value.verdict !== "UNKNOWN") return first;
    try {
        await sleep(VERDICT_GAP_MS);
    } catch {
        return first;
    }
    return askTestMerge(context, number, path);
}
