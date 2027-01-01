/**
 * One run decides one capture or one sweep over the live adapter with GitHub scripted behind
 * `fetch`: a parsed run in, decision rows in the in-memory store, an exit code out.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import { capture, configFor } from "@hiero-hackers/automation-testkit";
import type { ActionRun } from "../../../src/shell/compose/action/inputs.ts";
import { runAction, runStore } from "../../../src/shell/compose/action/run.ts";
import { configOf } from "./block-modes.ts";
import { runFor } from "./runner.ts";
import { scriptedGitHub } from "./scripted-github.ts";

const START = new Date("2026-09-15T10:00:00.000Z");
const REPOSITORY = { owner: "scrubbed-1", repo: "scrubbed-2" } as const;

/** The default run with fields a test overrides after parsing. */
const runOf = (overrides: Partial<ActionRun> = {}): ActionRun => ({ ...runFor(), ...overrides });

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("one run", () => {
    it("sends every call to the API origin the run names", async () => {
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
        expect(outcome).toMatchObject({ undecided: null, failure: null, configLegacyPath: false });
        expect(store.ledger.decisionsOn(REPOSITORY, { kind: "issue", number: 37 })).toEqual([]);
    });

    it("decides from a file still under its earlier name, and says so", async () => {
        const { calls } = scriptedGitHub({
            now: () => START,
            config: () => configFor("triageQueue"),
            legacyConfig: () => true,
        });
        const store = runStore();
        const outcome = await runAction(runOf(), {
            payload: capture("issues.opened.json").bytes(),
            store,
            clock: () => START,
            log: () => undefined,
            capabilities: CAPABILITIES,
        });
        expect(outcome).toMatchObject({ exitCode: 0, configAbsent: false, configLegacyPath: true });
        expect(store.ledger.decisionsOn(REPOSITORY, { kind: "issue", number: 37 })).not.toEqual([]);
        expect(
            calls.slice(0, 2).map(({ path, status }) => [path.split("/contents/")[1], status]),
        ).toEqual([
            ["hammock.yml", 404],
            ["sdk-automations.yml", 200],
        ]);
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
            secondaryLimited: (route) => route === "/contents/hammock.yml" && ++reads > 1,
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
                .filter(({ path }) => path.includes("/pulls/34") || path === "/graphql")
                .map(
                    ({ path, status }) => `${path.replace(/^.*\/pulls\/34/, "")} ${String(status)}`,
                ),
        ).toEqual([" 200", "/files 200", "/graphql 200", "/commits 200"]);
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

    it("sweeps on the schedule, asking nothing about pull-request runs no enabled capability hears", async () => {
        const github = scriptedGitHub({ now: () => START, config: () => configFor("inactivity") });
        const store = runStore();
        const outcome = await runAction(runOf({ eventName: "schedule", workflow: "refused.yml" }), {
            payload: Buffer.from("{}"),
            store,
            clock: () => START,
            log: () => undefined,
        });
        expect(outcome).toMatchObject({ kind: "sweep", exitCode: 0 });
        expect(outcome.swept).toMatchObject({ items: 2, decided: 2, resumeAfter: null });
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
