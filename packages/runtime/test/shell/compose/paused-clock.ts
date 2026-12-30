/**
 * A test clock that a pause moves: `setTimeout` fires at once and adds its delay to the clock, so
 * the comment read-back's one-second wait (D46) costs the test nothing.
 */

import { vi } from "vitest";

/** The clock, reading `at()` plus every pause since `restart`. Undone by `vi.unstubAllGlobals()`. */
export function pausedClock(at: () => Date) {
    let paused = 0;
    const timer = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (run: () => void, milliseconds = 0) => {
        paused += milliseconds;
        return timer(run, 0);
    });
    return {
        clock: (): Date => new Date(at().getTime() + paused),
        restart: (): void => {
            paused = 0;
        },
    };
}
