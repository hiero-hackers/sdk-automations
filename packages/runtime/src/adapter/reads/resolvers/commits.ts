/**
 * Every commit of a pull request and what each attests: its sign-off, GitHub's
 * verification and its date. The arm a capability asks through is `index.ts`.
 */

import type { CommitAttestation, ResolverAnswer } from "@hiero-hackers/automation-core";
import { repoPath } from "../../client/contract.ts";
import { field, jsonArrayOf } from "../../client/untrusted.ts";
import { httpFailure, unavailable } from "../failures.ts";
import { instant, MAX_COMMITS, PAGE_SIZE, type RepositoryReads } from "../items.ts";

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
    { http, repository, allowance }: RepositoryReads,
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
