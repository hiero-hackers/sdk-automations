/**
 * Whether a workflow's `pull_request_target` runs start, through the REAL client via the shared
 * harness. Bodies are SYNTHETIC, shaped from GitHub's repository and workflow-run lists.
 */

import { describe, expect, it } from "vitest";
import { pullRequestRunsOf } from "../../../src/adapter/reads/pull-request-runs.js";
import { failure, httpHarness as harness, routed, success, TEST_NOW } from "../harness.js";

const REPOSITORY = { owner: "hiero-hackers", repo: "sdk-automations" };
const REPO_URL = "https://api.github.com/repos/hiero-hackers/sdk-automations";
const RUNS = "/actions/workflows/";

const repo = (hidden: unknown) => success(JSON.stringify({ private: hidden }));
const runs = (...conclusions: string[]) =>
    success(JSON.stringify({ workflow_runs: conclusions.map((conclusion) => ({ conclusion })) }));

function asked(steps: Parameters<typeof harness>[0], workflow: string | null = "automation.yml") {
    const built = harness(steps);
    const answer = pullRequestRunsOf({
        client: built.client,
        repository: REPOSITORY,
        workflow,
        now: TEST_NOW,
    });
    return { answer, calls: built.scripted.calls };
}

describe("whether a workflow's pull-request runs start", () => {
    it("says a public repository's are refused when the newest run never started", async () => {
        const { answer, calls } = asked([
            routed({ [RUNS]: runs("startup_failure", "success"), "": repo(false) }),
        ]);

        await expect(answer).resolves.toBe("refused");
        expect(calls.map(({ url }) => url)).toEqual([
            REPO_URL,
            `${REPO_URL}/actions/workflows/automation.yml/runs` +
                "?event=pull_request_target&created=%3E2026-08-14T10%3A00%3A00.000Z&per_page=1",
        ]);
    });

    it("says they start when the newest run did, or when the week holds none", async () => {
        const started = asked([routed({ [RUNS]: runs("success"), "": repo(false) })]);
        const none = asked([routed({ [RUNS]: runs(), "": repo(false) })]);

        await expect(started.answer).resolves.toBe("starting");
        await expect(none.answer).resolves.toBe("starting");
    });

    it("never asks about a private repository's runs", async () => {
        const { answer, calls } = asked([repo(true)]);

        await expect(answer).resolves.toBe("starting");
        expect(calls).toHaveLength(1);
    });

    it.each([
        ["a token without the grant", failure(403, '{"message":"Resource not accessible"}')],
        ["a hidden list", failure(404, '{"message":"Not Found"}')],
    ])("leaves a public repository unconfirmed on %s", async (_, refusal) => {
        const { answer } = asked([routed({ [RUNS]: refusal, "": repo(false) })]);

        await expect(answer).resolves.toBe("unconfirmed");
    });

    it("leaves a public repository unconfirmed when the runner named no workflow", async () => {
        const { answer, calls } = asked([repo(false)], null);

        await expect(answer).resolves.toBe("unconfirmed");
        expect(calls).toHaveLength(1);
    });

    it("escapes the workflow's name into one path segment", async () => {
        const { answer, calls } = asked(
            [routed({ [RUNS]: runs(), "": repo(false) })],
            "a b/../c.yml",
        );

        await answer;
        expect(calls[1]?.url).toContain("/actions/workflows/a%20b%2F..%2Fc.yml/runs?");
    });

    it.each([
        ["the repository cannot be read", [failure(404, '{"message":"Not Found"}')]],
        ["the repository does not say whether it is private", [success("{}")]],
        ["the repository's body is not JSON", [success("not json")]],
        [
            "the list is not a list",
            [routed({ [RUNS]: success('{"workflow_runs":{}}'), "": repo(false) })],
        ],
        [
            "the runs read fails for a reason of its own",
            [routed({ [RUNS]: failure(422, '{"message":"Unprocessable"}'), "": repo(false) })],
        ],
    ])("says nothing when %s", async (_, steps) => {
        await expect(asked(steps).answer).resolves.toBe("unknown");
    });
});
