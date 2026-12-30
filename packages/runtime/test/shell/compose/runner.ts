/** The run a composition test hands `runAction`: the runner's environment, parsed as the entry point parses it. */

import {
    parseActionEnvironment,
    type ActionRun,
} from "../../../src/shell/compose/action/inputs.ts";

export const REPOSITORY = "scrubbed-1/scrubbed-2";

/** What the runner sets for one event. */
export interface Runner {
    readonly event?: string;
    readonly repository?: string;
    /** The arm-writes input; unset where absent, which the Action reads as unarmed. */
    readonly armed?: boolean;
    readonly apiUrl?: string;
}

export function environmentOf(runner: Runner = {}): Record<string, string> {
    const { event = "issues", repository = REPOSITORY, armed, apiUrl } = runner;
    return {
        GITHUB_REPOSITORY: repository,
        GITHUB_EVENT_NAME: event,
        GITHUB_EVENT_PATH: "/tmp/event.json",
        INPUT_TOKEN: "runner-token",
        GITHUB_RUN_ID: "42",
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_SERVER_URL: "https://github.com",
        ...(armed === undefined ? {} : { "INPUT_ARM-WRITES": String(armed) }),
        ...(apiUrl === undefined ? {} : { GITHUB_API_URL: apiUrl }),
    };
}

/** The parsed run; a refused environment throws. */
export function runFor(runner: Runner = {}): ActionRun {
    const parsed = parseActionEnvironment(environmentOf(runner));
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));
    return parsed.run;
}
