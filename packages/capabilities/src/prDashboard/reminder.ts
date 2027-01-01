/** When the reviewers' reminder is due (`design.md`): the window a quiet clock has reached. Pure. */

import { HOUR_MS, type Clock } from "@hiero-hackers/automation-core/author";

/** One reminder window: when it opened, and the wait its reminder names. */
export interface Window {
    readonly opensAt: Date;
    readonly waitedHours: number;
}

/** The newest window the clock has reached, or `null` before the first: one opens every `every` hours. */
export function windowAt(clock: Clock, every: number): Window | null {
    if (clock.idleHours < every) return null;
    const waitedHours = Math.floor(clock.idleHours / every) * every;
    return {
        opensAt: new Date(clock.idleSince.getTime() + waitedHours * HOUR_MS),
        waitedHours,
    };
}
