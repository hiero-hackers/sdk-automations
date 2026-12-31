/**
 * One run decides one capture or one sweep over the live adapter with GitHub scripted behind
 * `fetch`: the runner's environment in, decision rows in the in-memory store, an exit code out.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { asDeliveryGuid, deriveManagedMarker } from "@hiero-hackers/automation-core";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import { CONFIGS, capture } from "@hiero-hackers/automation-testkit";
import {
    ACTION_REFUSAL,
    deliveryIdOf,
    itemNamedBy,
    parseActionEnvironment,
    RUNNER_IDENTITY,
    type ActionRun,
} from "../../../src/shell/compose/action/inputs.ts";
import { runAction, runStore } from "../../../src/shell/compose/action/run.ts";
import { scriptedGitHub } from "./scripted-github.ts";

const START = new Date("2026-09-15T10:00:00.000Z");
const REPOSITORY = { owner: "scrubbed-1", repo: "scrubbed-2" } as const;

const ENVIRONMENT = {
    GITHUB_REPOSITORY: "scrubbed-1/scrubbed-2",
    GITHUB_EVENT_NAME: "issues",
    GITHUB_EVENT_PATH: "/tmp/event.json",
    INPUT_TOKEN: "runner-token",
    GITHUB_RUN_ID: "42",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_SERVER_URL: "https://github.com",
};

const configFor = (capability: string, mode = "dry-run"): string => `schemaVersion: 2
mode: ${mode}
capabilities:
${CONFIGS[capability] ?? ""}mappings:
  labels:
    awaitingTriage: "status: triage"
  commands:
    assign: /assign
    unassign: /unassign
    working: /working
`;

/** Two capabilities in one file, each block stating the mode given, or inheriting when absent. */
const configOf = (
    mode: string,
    blocks: Readonly<Record<string, string | null>>,
): string => `schemaVersion: 2
mode: ${mode}
capabilities:
${Object.entries(blocks)
    .map(([name, stated]) =>
        (CONFIGS[name] ?? "").replace(
            /^( {2}\w+:\n)/,
            stated === null ? "$1" : `$1    mode: ${stated}\n`,
        ),
    )
    .join("")}mappings:
  labels:
    awaitingTriage: "status: triage"
`;

afterEach(() => {
    vi.unstubAllGlobals();
});

function runOf(overrides: Partial<ActionRun> = {}): ActionRun {
    const parsed = parseActionEnvironment(ENVIRONMENT);
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    return { ...parsed.run, ...overrides };
}

describe("the runner's environment", () => {
    it("refuses an empty one, naming every missing piece", () => {
        const parsed = parseActionEnvironment({});
        const {
            arm: _unasked,
            identity: _defaulted,
            apiUrl: _absent,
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
        expect(runOf().armWrites).toBe(false);
    });
});

describe("the API origin", () => {
    it("is the one GITHUB_API_URL names, and GitHub's own when it is absent", () => {
        expect(runOf().apiOrigin).toBeNull();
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

    it("is handed to the live seams: every call goes to it", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("triageQueue") });
        const scripted = globalThis.fetch;
        const origins = new Set<string>();
        vi.stubGlobal("fetch", (input: string | URL, init: RequestInit) => {
            origins.add(new URL(String(input)).origin);
            return scripted(input, init);
        });
        const store = runStore();
        const outcome = await runAction(runOf({ apiOrigin: "http://127.0.0.1:4010" }), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
            capabilities: CAPABILITIES,
        });
        expect(outcome.exitCode).toBe(0);
        expect([...origins]).toEqual(["http://127.0.0.1:4010"]);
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

describe("one run", () => {
    it("decides a captured issue through the live seams and explains it from the store", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("triageQueue") });
        const store = runStore();
        const outcome = await runAction(runOf(), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
            capabilities: CAPABILITIES,
        });
        expect(outcome.kind).toBe("delivery");
        expect(outcome.exitCode).toBe(0);
        expect(outcome.modeLowered).toBe(false);
        expect(outcome.items).toEqual([{ kind: "issue", number: 37 }]);
        expect(outcome).toMatchObject({ undecided: null, failure: null, swept: null });
        const rows = store.ledger.decisionsOn(REPOSITORY, { kind: "issue", number: 37 });
        // Two dry-run effects, each explained, would apply, and recorded only.
        expect(rows.filter((row) => row.code === "modeRecordsOnly")).toHaveLength(2);
    });

    it("decides with nothing enabled when the repository has no configuration file, and says so", async () => {
        scriptedGitHub({ now: () => START, config: () => "", noConfig: () => true });
        const store = runStore();
        const outcome = await runAction(runOf(), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "delivery", exitCode: 0, configAbsent: true });
        expect(outcome).toMatchObject({ undecided: null, failure: null });
        expect(store.ledger.decisionsOn(REPOSITORY, { kind: "issue", number: 37 })).toEqual([]);
    });

    it("decides an active repository as dry-run while writes are not armed", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("triageQueue", "active") });
        const store = runStore();
        const outcome = await runAction(runOf({ armWrites: false }), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.exitCode).toBe(0);
        expect(outcome.modeLowered).toBe(true);
        expect(outcome.effects).toEqual([]);
        expect(store.ledger.decisionsOn(REPOSITORY, { kind: "issue", number: 37 })).not.toEqual([]);
    });

    it("lowers a block's stated active with the file while writes are not armed", async () => {
        scriptedGitHub({
            now: () => START,
            config: () => configOf("active", { triageQueue: "active" }),
        });
        const store = runStore();
        const outcome = await runAction(runOf({ armWrites: false }), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.modeLowered).toBe(true);
        expect(outcome.effects).toEqual([]);
        const codes = store.ledger
            .decisionsOn(REPOSITORY, { kind: "issue", number: 37 })
            .map((row) => row.code);
        expect(codes.filter((code) => code === "wouldApply")).toHaveLength(2);
    });

    it("lowers nothing while writes are not armed, when every block is held back already", async () => {
        scriptedGitHub({
            now: () => START,
            config: () => configOf("active", { triageQueue: "dry-run" }),
        });
        const store = runStore();
        const outcome = await runAction(runOf({ armWrites: false }), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.modeLowered).toBe(false);
        expect(outcome.effects).toEqual([]);
    });

    it("hands the applier the capability that inherits active, and rehearses the one its block holds back", async () => {
        scriptedGitHub({
            now: () => START,
            config: () => configOf("active", { prDashboard: null, configReport: "dry-run" }),
        });
        const store = runStore();
        const outcome = await runAction(runOf({ armWrites: true, eventName: "pull_request" }), {
            payload: capture("pull_request.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.modeLowered).toBe(false);
        // The script serves no pull request to the apply-time read, so what the write came to is not asked here.
        expect(outcome.effects.map((effect) => effect.capability)).toEqual(["prDashboard"]);
        const [item] = outcome.items;
        const rows = store.ledger.decisionsOn(REPOSITORY, item!);
        expect(
            rows.filter((row) => row.code === "wouldApply").map((row) => row.capability),
        ).toEqual(["configReport"]);
    });

    it("exits non-zero when the payload names a repository this workflow does not run in", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("triageQueue") });
        const store = runStore();
        const outcome = await runAction(runOf({ repository: { owner: "other", repo: "place" } }), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.exitCode).toBe(1);
        expect(outcome.undecided).toBeNull();
        expect(outcome.failure).toEqual({
            kind: "repositoryMismatch",
            detail: "expected other/place, observed scrubbed-1/scrubbed-2",
        });
    });

    it("exits non-zero on a payload that is not JSON, and names no item", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("triageQueue") });
        const store = runStore();
        const outcome = await runAction(runOf(), {
            payload: Buffer.from("not json"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.exitCode).toBe(1);
        expect(outcome.items).toEqual([]);
    });

    /** The one place the hosted store was load-bearing across runs (D226). */
    it("reads a warning back from the item's comments before judging a destructive act", async () => {
        const reaping = `schemaVersion: 2
mode: dry-run
capabilities:
  inactivity:
    enabled: true
    issues:
      enabled: true
      remindAfter: 2h
      reap:
        enabled: true
        after: 4h
mappings:
  commands:
    working: /working
`;
        scriptedGitHub({ now: () => START, config: () => reaping });
        const planted = deriveManagedMarker(
            {
                capability: "inactivity",
                item: { kind: "issue", number: 12 },
                kind: "warning",
                topic: "ada",
            },
            {
                effectId: "planted",
                actionClass: "clockTriggeredDestructive",
                capability: "inactivity",
                causeObservedAt: "2026-09-14T10:00:00.000Z",
                cause: "assignmentWentStale",
                item: "scrubbed-1/scrubbed-2#12",
                change: "release ada",
                gracePeriodHours: 168,
                cancelledBy: "a /working comment",
                reversesWith: "re-assign",
            },
        );
        const scripted = globalThis.fetch;
        vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) =>
            new URL(String(input)).pathname.endsWith("/issues/12/comments")
                ? Promise.resolve(
                      new Response(
                          JSON.stringify([
                              {
                                  id: 1,
                                  body: `${planted}\n\nada, this issue has been idle.`,
                                  created_at: "2026-09-14T12:00:00Z",
                                  user: { login: "github-actions[bot]", type: "Bot" },
                              },
                          ]),
                          {
                              status: 200,
                              headers: {
                                  "x-ratelimit-limit": "5000",
                                  "x-ratelimit-remaining": "4999",
                                  "x-ratelimit-reset": String(
                                      Math.floor((START.getTime() + 3_600_000) / 1_000),
                                  ),
                                  "x-ratelimit-resource": "core",
                              },
                          },
                      ),
                  )
                : scripted(input, init),
        );
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.kind).toBe("sweep");
        expect(outcome.exitCode).toBe(0);
        expect(store.ledger.warningFor("planted")?.warnedAt).toBe("2026-09-14T12:00:00.000Z");
    });

    it("is idle on the schedule when the configuration cannot be read as one", async () => {
        scriptedGitHub({ now: () => START, config: () => "mode: [not, a, mode]\n" });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "idle", exitCode: 0, items: [], swept: null });
        expect(outcome.failure).toBeNull();
        expect(outcome.undecided).toMatchObject({
            kind: "configurationUnavailable",
            reason: "rejected",
        });
    });

    it("exits non-zero on the schedule when the configuration could not be read at all", async () => {
        scriptedGitHub({ now: () => START, config: () => "", secondaryLimited: () => true });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "idle", exitCode: 1, items: [], swept: null });
        expect(outcome.undecided).toBeNull();
        expect(outcome.failure).toMatchObject({
            kind: "configurationUnavailable",
            reason: "unreadable",
        });
    });

    it("completes a delivery whose file was rejected, saying why nothing was decided", async () => {
        scriptedGitHub({ now: () => START, config: () => "mode: [not, a, mode]\n" });
        const outcome = await runAction(runOf(), {
            payload: capture("issues.opened.json").bytes(),
            store: runStore(),
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "delivery", exitCode: 0, failure: null, items: [] });
        expect(outcome.undecided).toEqual({
            kind: "configRejected",
            detail: expect.stringMatching(/^[A-Za-z]+ at mode: /),
        });
    });

    it("fails a delivery that ended as no record, naming the attempt", async () => {
        scriptedGitHub({ now: () => START, config: () => "", secondaryLimited: () => true });
        const outcome = await runAction(runOf(), {
            payload: capture("issues.opened.json").bytes(),
            store: runStore(),
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "delivery", exitCode: 1, undecided: null });
        expect(outcome.failure).toEqual({
            kind: "deliveryAttemptFailed",
            detail: expect.stringMatching(/^Error: configuration unavailable: .*secondaryLimit/),
        });
    });

    it("says a firing could not read the open items, and still completes", async () => {
        scriptedGitHub({
            now: () => START,
            config: () => configFor("inactivity"),
            secondaryLimited: (route) => route === "/issues",
        });
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store: runStore(),
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "sweep", exitCode: 0, failure: null, items: [] });
        expect(outcome.undecided).toEqual({
            kind: "sweepUnreadable",
            detail: expect.stringContaining("secondaryLimit"),
        });
        expect(outcome.swept).toMatchObject({ items: 0, decided: 0, resumeAfter: null });
    });

    it("says a firing found the file unreadable after the run had read it, and still completes", async () => {
        let reads = 0;
        scriptedGitHub({
            now: () => START,
            config: () => configFor("inactivity"),
            secondaryLimited: (route) => route === "/contents/sdk-automations.yml" && ++reads > 1,
        });
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store: runStore(),
            clock: () => START,
            log: () => undefined,
            resumeAfter: 12,
        });
        expect(outcome).toMatchObject({ kind: "sweep", exitCode: 0, failure: null, items: [] });
        expect(outcome.undecided).toEqual({
            kind: "configurationUnavailable",
            reason: "unreadable",
            detail: expect.stringContaining("secondaryLimit"),
        });
        // Nothing was read, so the cursor is handed back where it stood.
        expect(outcome.swept).toMatchObject({ items: 0, resumeAfter: 12 });
    });

    it("exits non-zero when a firing threw, with what it threw", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("prDashboard") });
        const store = runStore();
        vi.spyOn(store.ledger, "decide").mockImplementation(() => {
            throw new Error("the ledger is closed");
        });
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "sweep", exitCode: 1, undecided: null });
        expect(outcome.failure).toEqual({
            kind: "sweepFailed",
            detail: expect.stringMatching(/^Error: the ledger is closed\n/),
        });
        expect(outcome.swept).toMatchObject({ decided: 0 });
    });

    it("runs on its own clock and logger when the entry point passes none", async () => {
        scriptedGitHub({ now: () => new Date(), config: () => configFor("triageQueue") });
        const store = runStore();
        const written: string[] = [];
        const stdout = vi.spyOn(process.stdout, "write").mockImplementation((line) => {
            written.push(String(line));
            return true;
        });
        const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
        try {
            const outcome = await runAction(runOf(), {
                payload: capture("issues.opened.json").bytes(),
                store,
            });
            expect(outcome.exitCode).toBe(0);
            expect(written.some((line) => line.includes('"event":"deliveryCompleted"'))).toBe(true);
        } finally {
            stdout.mockRestore();
            stderr.mockRestore();
        }
    });

    it("wires the write path when writes are armed and the repository is active", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("configReport", "active") });
        const store = runStore();
        const outcome = await runAction(runOf({ armWrites: true }), {
            payload: capture("issues.closed.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
        });
        // configReport hears pull requests alone, so an armed, active run decides this issue and writes nothing.
        expect(outcome.modeLowered).toBe(false);
        expect(outcome.exitCode).toBe(0);
        expect(outcome).toMatchObject({ undecided: null, failure: null });
        expect(outcome.effects).toEqual([]);
    });

    it("fires the sweep on the schedule when a scheduled capability is enabled", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("inactivity") });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.kind).toBe("sweep");
        expect(outcome.exitCode).toBe(0);
        expect(outcome.swept).toMatchObject({ items: 2, decided: 2, resumeAfter: null });
    });

    /** The sweep is what reaches a pull request whose events GitHub never starts a run for (D256). */
    it("reports on a swept pull request that changes the configuration", async () => {
        const github = scriptedGitHub({
            now: () => START,
            config: () => configFor("configReport"),
        });
        const store = runStore();
        await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(
            github.calls
                .filter(({ path }) => path.includes("/pulls/34"))
                .map(
                    ({ path, status }) => `${path.replace(/^.*\/pulls\/34/, "")} ${String(status)}`,
                ),
        ).toEqual([" 200", "/files 200", " 304", "/commits 200"]);
        expect(
            store.ledger
                .decisionsOn(REPOSITORY, { kind: "pullRequest", number: 34 })
                .filter(({ code }) => code === "wouldApply")
                .map(({ capability }) => capability),
        ).toEqual(["configReport"]);
    });

    /** The sweep is read first; the two reads about the runs come last, from the same allowance. */
    it("says after the sweep that a public repository's pull-request runs are refused", async () => {
        const github = scriptedGitHub({
            now: () => START,
            config: () => configFor("configReport"),
        });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule", workflow: "refused.yml" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.kind).toBe("sweep");
        expect(outcome.pullRequestEvents).toBe("refused");
        expect(
            github.calls.slice(-2).map(({ path }) => path.replace(/^\/repos\/[^/]+\/[^/]+/, "")),
        ).toEqual(["", "/actions/workflows/refused.yml/runs"]);
    });

    it("leaves a public repository's pull-request runs unconfirmed where it may not read them", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("prDashboard") });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule", workflow: "unread.yml" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.pullRequestEvents).toBe("unconfirmed");
    });

    it("asks nothing about pull-request runs when no enabled capability hears a pull request", async () => {
        const github = scriptedGitHub({ now: () => START, config: () => configFor("inactivity") });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule", workflow: "refused.yml" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.kind).toBe("sweep");
        expect(outcome.pullRequestEvents).toBeNull();
        expect(github.calls.map(({ path }) => path)).not.toContain("/repos/scrubbed-1/scrubbed-2");
    });

    it("is idle on the schedule when nothing asks to be swept", async () => {
        scriptedGitHub({ now: () => START, config: () => configFor("triageQueue") });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome.kind).toBe("idle");
        expect(outcome.exitCode).toBe(0);
        expect(outcome.swept).toBeNull();
    });
});
