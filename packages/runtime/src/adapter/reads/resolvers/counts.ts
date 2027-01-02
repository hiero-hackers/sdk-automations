/**
 * One person's pull requests in one repository, counted by GitHub's issue search in a
 * single POST (protocol 6.17). Search answers 0 for what it cannot see, so every answer
 * carries a control count that cannot be 0. The arm a capability asks through is `index.ts`.
 */

import {
    LOGIN_PATTERN,
    type ContributionCounts,
    type ResolverAnswer,
} from "@hiero-hackers/automation-core";
import { GITHUB_GRAPHQL_URL } from "../../client/contract.ts";
import { field, jsonRecordOf } from "../../client/untrusted.ts";
import { graphqlFailure, httpFailure, unavailable } from "../failures.ts";
import type { RepositoryReads } from "../items.ts";

const CONTRIBUTION_COUNTS_QUERY = `query ContributionCounts(
  $authored: String!
  $merged: String!
  $reviewed: String!
) {
  rateLimit { cost }
  authored: search(query: $authored, type: ISSUE) { issueCount }
  merged: search(query: $merged, type: ISSUE) { issueCount }
  reviewed: search(query: $reviewed, type: ISSUE) { issueCount }
}`;

/** The three searches for one login; `authored` is the control, the login's every pull request. */
function searchesFor({ repository }: RepositoryReads, login: string) {
    const pulls = `repo:${repository.owner}/${repository.repo} is:pr`;
    return {
        authored: `${pulls} author:${login}`,
        merged: `${pulls} is:merged author:${login}`,
        reviewed: `${pulls} reviewed-by:${login} -author:${login}`,
    };
}

const malformed = () => unavailable("GitHub returned malformed contribution counts");

/** One aliased search's count, or `null` when the shape is not GitHub's. */
function countOf(data: unknown, alias: string): number | null {
    const count = field(field(data, alias), "issueCount");
    return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null;
}

/**
 * How many pull requests `login` has had merged here, and how many of other people's carry
 * a review of theirs. A control of 0 is unread, never a zero (D51, D280).
 */
export async function readContributionCounts(
    context: RepositoryReads,
    login: string,
): Promise<ResolverAnswer<ContributionCounts>> {
    // The login enters a search string, where a space would start a qualifier of its own.
    if (!LOGIN_PATTERN.test(login)) return unavailable("contributionCounts requires a valid login");

    const outcome = await context.http.request(
        {
            url: GITHUB_GRAPHQL_URL,
            method: "POST",
            body: JSON.stringify({
                operationName: "ContributionCounts",
                query: CONTRIBUTION_COUNTS_QUERY,
                variables: searchesFor(context, login),
            }),
        },
        context.allowance,
    );
    if (!outcome.ok) return httpFailure(outcome, context.allowance);

    const root = jsonRecordOf(outcome.body);
    if (root === null) return malformed();
    const errors = field(root, "errors");
    if (errors !== undefined && !Array.isArray(errors)) return malformed();
    // A partial answer is no answer: GraphQL sends data beside its errors.
    if (errors !== undefined && errors.length > 0) return graphqlFailure(outcome, errors);

    const data = field(root, "data");
    const authored = countOf(data, "authored");
    const merged = countOf(data, "merged");
    const reviewed = countOf(data, "reviewed");
    if (authored === null || merged === null || reviewed === null) return malformed();
    if (authored === 0) {
        return unavailable("GitHub search sees no pull request by this login in this repository");
    }
    return { ok: true, value: { merged, reviewed } };
}
