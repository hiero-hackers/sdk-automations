/**
 * The Action's entry as a function: the runner's environment in, the lines it prints and the exit code out.
 * The cursor and the summary are files their own modules read and write.
 */

import { readFileSync } from "node:fs";
import { annotations, appendSummary, renderSummary, rowLines } from "../../observe/summary.js";
import { keepCursor, readCursor } from "./cursor.js";
import { parseActionEnvironment, type Environment } from "./inputs.js";
import { runAction, runStore, type RunActionOptions } from "./run.js";

/** Where the entry's lines go: the job log, and the stream a refused environment is named on. */
export interface EntryIo {
    readonly out: (line: string) => void;
    readonly err: (line: string) => void;
}

const CONSOLE: EntryIo = {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
};

/** What a test hands the run in place of the process's own clock, log and registry. */
export type RunOverrides = Pick<RunActionOptions, "clock" | "log" | "capabilities">;

/** One run from the runner's environment; the exit code is the run's, or 1 where the cursor could not be kept. */
export async function runEntry(
    env: Environment,
    io: EntryIo = CONSOLE,
    overrides: RunOverrides = {},
): Promise<0 | 1> {
    const parsed = parseActionEnvironment(env);
    if (!parsed.ok) {
        for (const refusal of parsed.errors) io.err(refusal);
        return 1;
    }
    const { run } = parsed;
    const cursor = run.sweepCursor === null ? null : readCursor(run.sweepCursor);
    // Starting over re-reads items a previous run already decided; trusting a bad cursor could skip some.
    if (cursor?.ok === false) io.out(`::warning::${cursor.detail}; the sweep starts over`);
    const store = runStore();
    const outcome = await runAction(run, {
        ...overrides,
        payload: readFileSync(run.eventPath),
        store,
        resumeAfter: cursor?.ok === true ? cursor.resumeAfter : null,
    });
    appendSummary(env["GITHUB_STEP_SUMMARY"], renderSummary(store, run, outcome));
    const lines = [...annotations(outcome), ...rowLines(store, run.repository, outcome)];
    for (const line of lines) io.out(line);
    const unkept = run.sweepCursor === null ? null : keepCursor(run.sweepCursor, outcome.swept);
    if (unkept === null) return outcome.exitCode;
    io.out(`::error::${unkept}`);
    return 1;
}
