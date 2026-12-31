import { describe, expect, it } from "vitest";
import { CONFIG_PATH } from "@hiero-hackers/automation-core";
import { shapeOf, type WireRead } from "../src/probes/reads.ts";
import { graphqlBody, urlOf } from "../src/probes/request.ts";

const SANDBOX = { owner: "some one", repo: "sand box" } as const;
const ORIGIN = "https://api.github.test";

function record(name: string): WireRead {
    const held = shapeOf(name);
    if (held === undefined || held.request === null) throw new Error(`${name} sends no request`);
    return held;
}

const bodyOf = (name: string, held: Parameters<typeof graphqlBody>[2]) => {
    const body = graphqlBody(record(name), SANDBOX, held);
    return body === null
        ? null
        : (JSON.parse(body) as { operationName: string; variables: Record<string, unknown> });
};

describe("the request a shape record sends", () => {
    it("fills a path from the sandbox and the fixture, each value encoded", () => {
        expect(urlOf(record("completedAssignments"), ORIGIN, SANDBOX, { login: "a/b" })).toBe(
            `${ORIGIN}/repos/some%20one/sand%20box/issues?per_page=100&page=1&state=closed&assignee=a%2Fb`,
        );
        expect(urlOf(record("mergeability"), ORIGIN, SANDBOX, { number: 180 })).toBe(
            `${ORIGIN}/repos/some%20one/sand%20box/pulls/180`,
        );
    });

    it("sends nothing for a path whose fixture holds no value", () => {
        expect(urlOf(record("completedAssignments"), ORIGIN, SANDBOX, {})).toBeNull();
        expect(urlOf(record("mergeability"), ORIGIN, SANDBOX, { login: "ada" })).toBeNull();
    });

    it("names a query's operation and fills its variables off the query", () => {
        expect(bodyOf("linkedIssues", { number: 180 })).toMatchObject({
            operationName: "LinkedIssues",
            variables: { owner: "some one", repo: "sand box", number: 180, after: null },
        });
        expect(bodyOf("linkedIssuesBatch", { number: 180 })).toMatchObject({
            operationName: "LinkedIssuesBatch",
            variables: { owner: "some one", repo: "sand box", n0: 180 },
        });
    });

    it("fills a templated variable as written, every place it names a value", () => {
        expect(bodyOf("contributionCounts", { login: "ada" })).toMatchObject({
            operationName: "ContributionCounts",
            variables: {
                authored: "repo:some one/sand box is:pr author:ada",
                merged: "repo:some one/sand box is:pr is:merged author:ada",
                reviewed: "repo:some one/sand box is:pr reviewed-by:ada -author:ada",
            },
        });
    });

    it("sends a variable written with no placeholder as it stands", () => {
        expect(bodyOf("configTestMerge", { number: 180 })).toMatchObject({
            operationName: "TestMerge",
            variables: { owner: "some one", repo: "sand box", number: 180, path: CONFIG_PATH },
        });
    });

    it("sends nothing for a templated variable whose fixture holds no value", () => {
        expect(bodyOf("contributionCounts", { number: 180 })).toBeNull();
    });
});
