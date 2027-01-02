/**
 * The `contributionCounts` arm against scripted GraphQL answers: the three searches it
 * sends, and every answer it refuses to read as a count.
 */

import type { PermissionGrant } from "@hiero-hackers/automation-core";
import { describe, expect, it } from "vitest";
import { NO_CONFIG } from "@hiero-hackers/automation-core";
import { createResolverSource } from "../../../src/adapter/reads/resolvers/index.ts";
import { failure, httpHarness, installationToken, success, type ResponseStep } from "../harness.ts";

const REPOSITORY = { owner: "Hiero-Hackers", repo: "SDK-Automations" } as const;
const GRANTS = ["issues:read", "pull_requests:read"] as const;

/** One answer, as GitHub shapes it; a case states only what it changes. */
function counts(
    over: Readonly<Record<string, unknown>> = {},
    envelope: Readonly<Record<string, unknown>> = {},
): Response {
    const data = {
        rateLimit: { cost: 1 },
        authored: { issueCount: 14 },
        merged: { issueCount: 12 },
        reviewed: { issueCount: 9 },
        ...over,
    };
    return success(JSON.stringify({ data, ...envelope }));
}

function source(steps: readonly ResponseStep[], grants: readonly PermissionGrant[] = GRANTS) {
    const harness = httpHarness(steps, {
        outcomes: [{ ok: true, token: { ...installationToken("counts-token"), grants } }],
    });
    const resolve = createResolverSource({
        http: harness.client,
        repository: REPOSITORY,
        config: NO_CONFIG,
        knownCapabilities: [],
    });
    return {
        ask: (login: unknown = "ada") => resolve("contributionCounts", { login } as never),
        calls: harness.scripted.calls,
    };
}

const MALFORMED = {
    ok: false,
    reason: "unavailable",
    detail: "GitHub returned malformed contribution counts",
};

describe("contributionCounts", () => {
    it("answers the merged and reviewed counts from one POST of three searches", async () => {
        const { ask, calls } = source([counts()]);

        expect(await ask("Ada-L")).toEqual({ ok: true, value: { merged: 12, reviewed: 9 } });
        expect(calls).toHaveLength(1);
        const body = JSON.parse(String(calls[0]!.init.body)) as {
            operationName: string;
            query: string;
            variables: Record<string, unknown>;
        };
        expect(body.operationName).toBe("ContributionCounts");
        expect(body.query).toContain("rateLimit { cost }");
        expect(body.query).toContain("authored: search(query: $authored, type: ISSUE)");
        expect(body.query).not.toContain("Ada-L");
        expect(body.variables).toEqual({
            authored: "repo:Hiero-Hackers/SDK-Automations is:pr author:Ada-L",
            merged: "repo:Hiero-Hackers/SDK-Automations is:pr is:merged author:Ada-L",
            reviewed: "repo:Hiero-Hackers/SDK-Automations is:pr reviewed-by:Ada-L -author:Ada-L",
        });
    });

    it("answers a zero for a count that is zero while the control is not", async () => {
        const { ask } = source([
            counts({ authored: { issueCount: 1 }, merged: { issueCount: 0 } }),
            counts({ reviewed: { issueCount: 0 } }),
        ]);

        expect(await ask()).toEqual({ ok: true, value: { merged: 0, reviewed: 9 } });
        expect(await ask()).toEqual({ ok: true, value: { merged: 12, reviewed: 0 } });
    });

    it("reads a control of zero as unread, never as two zeros", async () => {
        const { ask } = source([
            counts({
                authored: { issueCount: 0 },
                merged: { issueCount: 0 },
                reviewed: { issueCount: 0 },
            }),
        ]);

        expect(await ask()).toEqual({
            ok: false,
            reason: "unavailable",
            detail: "GitHub search sees no pull request by this login in this repository",
        });
    });

    it.each([
        ["a space", "ada is:open"],
        ["a qualifier", "ada+author:bob"],
        ["a bot's suffix", "dependabot[bot]"],
        ["forty characters", "a".repeat(40)],
        ["nothing", ""],
        ["no string", 7],
    ])("sends nothing for a login that is %s", async (_named, login) => {
        const { ask, calls } = source([counts()]);

        expect(await ask(login)).toEqual({
            ok: false,
            reason: "unavailable",
            detail: "contributionCounts requires a valid login",
        });
        expect(calls).toHaveLength(0);
    });

    it.each([
        ["a missing alias", { reviewed: undefined }],
        ["a null alias", { merged: null }],
        ["a count that is no number", { merged: { issueCount: "12" } }],
        ["a negative count", { reviewed: { issueCount: -1 } }],
        ["a fractional count", { authored: { issueCount: 1.5 } }],
        ["a missing control", { authored: {} }],
    ])("refuses %s rather than counting around it", async (_named, over) => {
        const { ask } = source([counts(over)]);

        expect(await ask()).toEqual(MALFORMED);
    });

    it("refuses a body that is not a record, no data, and errors that are no list", async () => {
        const { ask } = source([
            success("[]"),
            success(JSON.stringify({ data: null })),
            counts({}, { errors: "no" }),
        ]);

        expect(await ask()).toEqual(MALFORMED);
        expect(await ask()).toEqual(MALFORMED);
        expect(await ask()).toEqual(MALFORMED);
    });

    it("discards the counts beside a GraphQL error, and reads an empty error list as none", async () => {
        const { ask } = source([
            counts({}, { errors: [{ type: "FORBIDDEN" }] }),
            counts({}, { errors: [{ type: "RATE_LIMITED" }] }),
            counts({}, { errors: [] }),
        ]);

        expect(await ask()).toEqual({
            ok: false,
            reason: "noPermission",
            detail: "GitHub denied the GraphQL query",
        });
        expect(await ask()).toMatchObject({ ok: false, reason: "rateLimited" });
        expect(await ask()).toEqual({ ok: true, value: { merged: 12, reviewed: 9 } });
    });

    it.each([
        [failure(403, "exhausted", { "x-ratelimit-remaining": "0" }), "rateLimited"],
        [failure(403, "secondary rate limit"), "rateLimited"],
        [failure(500, "weather"), "unavailable"],
    ])("maps a refused POST to %s", async (response, reason) => {
        const { ask } = source([response]);

        expect(await ask()).toMatchObject({ ok: false, reason });
    });

    it("never leaves the process without both read grants", async () => {
        for (const grants of [["issues:read"], ["pull_requests:read"]] as const) {
            const { ask, calls } = source([counts()], grants);

            expect(await ask()).toMatchObject({ ok: false });
            expect(calls).toHaveLength(0);
        }
    });

    it("asks again each time: the source keeps no answer", async () => {
        const { ask, calls } = source([counts(), counts({ merged: { issueCount: 13 } })]);

        expect(await ask()).toMatchObject({ value: { merged: 12 } });
        expect(await ask()).toMatchObject({ value: { merged: 13 } });
        expect(calls).toHaveLength(2);
    });
});
