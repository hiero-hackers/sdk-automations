/**
 * The Action's entry as the runner calls it: an environment in, the printed lines, the summary
 * file, the cursor file and an exit code out, with GitHub scripted behind `fetch`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { capture, configFor, useTempDir } from "@hiero-hackers/automation-testkit";
import { runEntry, type EntryIo } from "../../../src/shell/compose/action/entry.js";
import { ACTION_REFUSAL } from "../../../src/shell/compose/action/inputs.js";
import { ROW_MARKER } from "../../../src/shell/observe/summary.js";
import { scriptedGitHub } from "./scripted-github.js";

const START = new Date("2026-09-15T10:00:00.000Z");
const QUIET = { clock: () => START, log: () => undefined };
const temp = useTempDir("action-entry-");

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** The lines an entry printed, by stream. */
function printed(): EntryIo & { readonly outLines: string[]; readonly errLines: string[] } {
    const outLines: string[] = [];
    const errLines: string[] = [];
    return {
        outLines,
        errLines,
        out: (line) => outLines.push(line),
        err: (line) => errLines.push(line),
    };
}

/** The runner's environment for one event, its payload written where the environment says. */
function environment(
    event: string,
    payload: Uint8Array | string,
    more: Readonly<Record<string, string>> = {},
): Record<string, string> {
    const eventPath = temp.file("event.json");
    writeFileSync(eventPath, payload);
    return {
        GITHUB_REPOSITORY: "scrubbed-1/scrubbed-2",
        GITHUB_EVENT_NAME: event,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_RUN_ID: "42",
        INPUT_TOKEN: "runner-token",
        ...more,
    };
}

/** The item numbers the printed decision rows are about, each once, in order. */
function rowed(lines: readonly string[]): number[] {
    const numbers = lines
        .filter((line) => line.startsWith(`${ROW_MARKER} `))
        .map((line) => {
            const row = JSON.parse(line.slice(ROW_MARKER.length)) as { item: { number: number } };
            return row.item.number;
        });
    return [...new Set(numbers)];
}

const active = (): string => configFor("triageQueue").replace("mode: dry-run", "mode: active");

describe("a refused environment", () => {
    it("names every refusal on the error stream, exits 1 and asks GitHub nothing", async () => {
        const { calls } = scriptedGitHub({ now: () => START, config: active });
        const io = printed();
        expect(await runEntry({ GITHUB_REPOSITORY: "no-slash" }, io, QUIET)).toBe(1);
        expect(io.errLines).toEqual([
            ACTION_REFUSAL.repository,
            ACTION_REFUSAL.event,
            ACTION_REFUSAL.token,
            ACTION_REFUSAL.run,
        ]);
        expect(io.outLines).toEqual([]);
        expect(calls).toEqual([]);
    });

    it("goes to the console when the caller names no streams", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        expect(await runEntry({ ...environment("issues", "{}"), INPUT_TOKEN: "" })).toBe(1);
        expect(error.mock.calls).toEqual([[ACTION_REFUSAL.token]]);
        expect(log).not.toHaveBeenCalled();
    });
});

describe("one event's run", () => {
    it("appends the summary, then prints the annotations before the decision rows", async () => {
        scriptedGitHub({ now: () => START, config: active });
        const summaryPath = temp.file("summary.md");
        writeFileSync(summaryPath, "an earlier step\n");
        const io = printed();
        const env = environment("issues", capture("issues.opened.json").bytes(), {
            GITHUB_STEP_SUMMARY: summaryPath,
        });
        expect(await runEntry(env, io, QUIET)).toBe(0);
        const summary = readFileSync(summaryPath, "utf8");
        expect(summary).toMatch(
            /^an earlier step\n## scrubbed-1\/scrubbed-2: issues \(delivery\) \(\[run\]\(https:\/\/github\.com\/scrubbed-1\/scrubbed-2\/actions\/runs\/42\)\)\n/,
        );
        expect(io.errLines).toEqual([]);
        const [first, ...rest] = io.outLines;
        expect(first).toMatch(/^::notice::The configuration asked for `active`/);
        expect(rest.length).toBeGreaterThan(0);
        expect(rest.every((line) => line.startsWith(`${ROW_MARKER} `))).toBe(true);
    });

    it("prints to the console when the caller names no streams", async () => {
        scriptedGitHub({ now: () => START, config: active });
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        const env = environment("issues", capture("issues.opened.json").bytes());
        expect(await runEntry(env, undefined, QUIET)).toBe(0);
        const lines = log.mock.calls.map(([line]) => String(line));
        expect(lines[0]).toMatch(/^::notice::The configuration asked for `active`/);
        expect(rowed(lines).length).toBe(1);
    });

    it("exits as the run did, and names no cursor it was not given", async () => {
        scriptedGitHub({ now: () => START, config: active });
        const io = printed();
        expect(await runEntry(environment("issues", "not json"), io, QUIET)).toBe(1);
        expect(io.outLines.filter((line) => line.includes("cursor"))).toEqual([]);
        expect(io.outLines.some((line) => line.startsWith("::warning::"))).toBe(true);
    });
});

describe("the sweep's cursor file", () => {
    /** One scheduled entry over the script's items 12 and 34; `swept` is whose timelines it read. */
    const sweepOver = async (cursorPath: string | null) => {
        const { calls } = scriptedGitHub({
            now: () => START,
            config: () => configFor("inactivity"),
        });
        const io = printed();
        const env = environment(
            "schedule",
            "{}",
            cursorPath === null ? {} : { "INPUT_SWEEP-CURSOR": cursorPath },
        );
        const exit = await runEntry(env, io, QUIET);
        const swept = calls.flatMap(({ path }) => {
            const number = /\/issues\/(\d+)\/timeline$/.exec(path)?.[1];
            return number === undefined ? [] : [Number(number)];
        });
        return { exit, lines: io.outLines, swept };
    };

    it("is neither read nor written when the workflow names none", async () => {
        const { exit, lines, swept } = await sweepOver(null);
        expect(exit).toBe(0);
        expect(swept).toEqual([12, 34]);
        expect(lines).toEqual([]);
    });

    it("resumes after the item it names, and is rewritten where the firing stopped", async () => {
        const path = temp.file("cursor.json");
        writeFileSync(path, '{"resumeAfter":12}');
        const { exit, lines, swept } = await sweepOver(path);
        expect(exit).toBe(0);
        expect(swept).toEqual([34]);
        expect(lines).toEqual([]);
        expect(readFileSync(path, "utf8")).toBe('{"resumeAfter":null}\n');
    });

    it("starts over with a warning when the file holds no cursor", async () => {
        const path = temp.file("cursor.json");
        writeFileSync(path, "not json");
        const { exit, lines, swept } = await sweepOver(path);
        expect(exit).toBe(0);
        expect(lines).toEqual([
            `::warning::the sweep cursor ${path} holds no cursor; the sweep starts over`,
        ]);
        expect(swept).toEqual([12, 34]);
        expect(readFileSync(path, "utf8")).toBe('{"resumeAfter":null}\n');
    });

    it("exits 1 with an error line when the cursor cannot be written", async () => {
        const path = temp.file("missing/cursor.json");
        const { exit, lines, swept } = await sweepOver(path);
        expect(exit).toBe(1);
        expect(swept).toEqual([12, 34]);
        expect(lines).toHaveLength(1);
        expect(
            lines[0]?.startsWith(`::error::the sweep cursor ${path} could not be written: `),
        ).toBe(true);
        expect(existsSync(path)).toBe(false);
    });
});
