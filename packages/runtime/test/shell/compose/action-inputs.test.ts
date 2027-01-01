/**
 * The runner's environment, parsed or refused: the run it names, the API origin, the identity
 * the token writes as, and the item a payload names.
 */

import { describe, expect, it } from "vitest";
import { asDeliveryGuid } from "@hiero-hackers/automation-core";
import {
    ACTION_REFUSAL,
    deliveryIdOf,
    itemNamedBy,
    parseActionEnvironment,
    RUNNER_IDENTITY,
    SWEEP_MINUTES,
} from "../../../src/shell/compose/action/inputs.ts";
import { environmentOf, runFor } from "./runner.ts";

const REPOSITORY = { owner: "scrubbed-1", repo: "scrubbed-2" } as const;
const ENVIRONMENT = environmentOf();

describe("the runner's environment", () => {
    it("refuses an empty one, naming every missing piece", () => {
        const parsed = parseActionEnvironment({});
        const {
            arm: _unasked,
            identity: _defaulted,
            apiUrl: _absent,
            sweepMinutes: _unset,
            ...required
        } = ACTION_REFUSAL;
        expect(parsed).toEqual({ ok: false, errors: Object.values(required) });
    });

    it("refuses an arming input that is neither true nor false", () => {
        const parsed = parseActionEnvironment({ ...ENVIRONMENT, "INPUT_ARM-WRITES": "yes" });
        expect(parsed).toEqual({ ok: false, errors: [ACTION_REFUSAL.arm] });
    });

    it("reads a run, unarmed by default, with a GUID that is the attempt's alone", () => {
        const parsed = parseActionEnvironment({ ...ENVIRONMENT, "INPUT_ARM-WRITES": "true" });
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.run.repository).toEqual(REPOSITORY);
        expect(parsed.run.armWrites).toBe(true);
        expect(parsed.run.runUrl).toBe("https://github.com/scrubbed-1/scrubbed-2/actions/runs/42");
        expect(asDeliveryGuid(parsed.run.deliveryId)).toBe(parsed.run.deliveryId);
        expect(parsed.run.deliveryId).toBe(deliveryIdOf("42", "1"));
        expect(deliveryIdOf("42", "2")).not.toBe(parsed.run.deliveryId);
        expect(runFor().armWrites).toBe(false);
    });
});

describe("the API origin", () => {
    it("is the one GITHUB_API_URL names, and GitHub's own when it is absent", () => {
        expect(runFor().apiOrigin).toBeNull();
        const named = parseActionEnvironment({
            ...ENVIRONMENT,
            GITHUB_API_URL: "http://127.0.0.1:4010",
        });
        expect(named.ok && named.run.apiOrigin).toBe("http://127.0.0.1:4010");
        const github = parseActionEnvironment({
            ...ENVIRONMENT,
            GITHUB_API_URL: "https://api.github.com/",
        });
        expect(github.ok && github.run.apiOrigin).toBe("https://api.github.com");
    });

    it.each([
        "not a url",
        "ftp://api.github.com",
        "http://ghe.example",
        "https://ghe.example/api/v3",
        "https://api.github.com?x=1",
        "https://api.github.com/#x",
        "https://user:pass@api.github.com",
        "",
    ])("refuses %j", (spelled) => {
        expect(parseActionEnvironment({ ...ENVIRONMENT, GITHUB_API_URL: spelled })).toEqual({
            ok: false,
            errors: [ACTION_REFUSAL.apiUrl],
        });
    });
});

describe("the identity the token writes as", () => {
    it("is the runner's unless the workflow names another App's", () => {
        const runner = parseActionEnvironment(ENVIRONMENT);
        expect(runner.ok && runner.run.identity).toEqual(RUNNER_IDENTITY);
        const other = parseActionEnvironment({
            ...ENVIRONMENT,
            "INPUT_BOT-LOGIN": "hiero-automations[bot]",
            "INPUT_APP-ID": "4377258",
        });
        expect(other.ok && other.run.identity).toEqual({
            appId: "4377258",
            botLogin: "hiero-automations[bot]",
        });
    });

    it("refuses a login that is not a bot's, and an app id that is not a number", () => {
        expect(parseActionEnvironment({ ...ENVIRONMENT, "INPUT_BOT-LOGIN": "alice" })).toEqual({
            ok: false,
            errors: [ACTION_REFUSAL.identity],
        });
        expect(parseActionEnvironment({ ...ENVIRONMENT, "INPUT_APP-ID": "fifteen" })).toEqual({
            ok: false,
            errors: [ACTION_REFUSAL.identity],
        });
    });
});

describe("the event a run is told", () => {
    it("reads a pull_request_target run as the pull_request webhook it carries", () => {
        const parsed = parseActionEnvironment({
            ...ENVIRONMENT,
            GITHUB_EVENT_NAME: "pull_request_target",
        });
        expect(parsed.ok && parsed.run.eventName).toBe("pull_request");
        const review = parseActionEnvironment({
            ...ENVIRONMENT,
            GITHUB_EVENT_NAME: "pull_request_review",
        });
        expect(review.ok && review.run.eventName).toBe("pull_request_review");
    });
});

describe("the runner's environment, at its edges", () => {
    it("takes the token from GITHUB_TOKEN when no input names one, and no run link without a server", () => {
        const {
            INPUT_TOKEN: _input,
            GITHUB_SERVER_URL: _server,
            GITHUB_RUN_ATTEMPT: _attempt,
            ...rest
        } = ENVIRONMENT;
        const parsed = parseActionEnvironment({ ...rest, GITHUB_TOKEN: "fallback" });
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.run.token).toBe("fallback");
        expect(parsed.run.runUrl).toBeNull();
        expect(parsed.run.deliveryId).toBe(deliveryIdOf("42", "1"));
    });

    it("reads the workflow's file name off the ref the runner gives, and none where it gives none", () => {
        const workflowOf = (ref: string | undefined) => {
            const parsed = parseActionEnvironment({ ...ENVIRONMENT, GITHUB_WORKFLOW_REF: ref });
            return parsed.ok ? parsed.run.workflow : undefined;
        };
        expect(workflowOf("octo/repo/.github/workflows/automation.yml@refs/heads/main")).toBe(
            "automation.yml",
        );
        expect(workflowOf(undefined)).toBeNull();
        expect(workflowOf("octo/repo/automation.yml@refs/heads/main")).toBeNull();
        expect(workflowOf("octo/repo/.github/workflows/nested/a.yml@refs/heads/main")).toBeNull();
    });

    it("keeps no sweep cursor unless the workflow names a file for it", () => {
        const cursorOf = (spelled: string | undefined) => {
            const parsed = parseActionEnvironment({
                ...ENVIRONMENT,
                "INPUT_SWEEP-CURSOR": spelled,
            });
            return parsed.ok ? parsed.run.sweepCursor : undefined;
        };
        expect(cursorOf(undefined)).toBeNull();
        expect(cursorOf("")).toBeNull();
        expect(cursorOf("sweep-cursor.json")).toBe("sweep-cursor.json");
    });

    it("gives a sweep fifteen minutes unless the workflow names another whole number of them", () => {
        const minutesOf = (spelled: string | undefined) => {
            const parsed = parseActionEnvironment({
                ...ENVIRONMENT,
                "INPUT_SWEEP-MINUTES": spelled,
            });
            return parsed.ok ? parsed.run.sweepMinutes : parsed.errors;
        };
        expect(SWEEP_MINUTES).toBe(15);
        expect(minutesOf(undefined)).toBe(SWEEP_MINUTES);
        expect(minutesOf("")).toBe(SWEEP_MINUTES);
        expect(minutesOf("1")).toBe(1);
        expect(minutesOf("45")).toBe(45);
        expect(minutesOf("350")).toBe(350);
    });

    it.each(["0", "351", "-5", "7.5", "15m", " 15", "1e2", "fifteen"])(
        "refuses sweep-minutes spelled %j",
        (spelled) => {
            const parsed = parseActionEnvironment({
                ...ENVIRONMENT,
                "INPUT_SWEEP-MINUTES": spelled,
            });
            expect(parsed).toEqual({ ok: false, errors: [ACTION_REFUSAL.sweepMinutes] });
        },
    );
});

describe("the item a payload names", () => {
    const bytes = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value));

    it("reads a pull request, an issue, a comment on a pull request, and nothing else", () => {
        expect(itemNamedBy(bytes({ pull_request: { number: 5 } }))).toEqual({
            kind: "pullRequest",
            number: 5,
        });
        expect(itemNamedBy(bytes({ issue: { number: 6 } }))).toEqual({ kind: "issue", number: 6 });
        expect(itemNamedBy(bytes({ issue: { number: 7, pull_request: {} } }))).toEqual({
            kind: "pullRequest",
            number: 7,
        });
        expect(itemNamedBy(bytes({ issue: { title: "no number" } }))).toBeNull();
        expect(itemNamedBy(bytes(42))).toBeNull();
        expect(itemNamedBy(bytes(null))).toBeNull();
        expect(itemNamedBy(Buffer.from("not json"))).toBeNull();
    });
});
