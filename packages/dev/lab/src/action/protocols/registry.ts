/**
 * The protocols the runner can drive, in the order it runs them, and the batch that runs
 * before a tag when none is named.
 */

import { budget } from "./budget.ts";
import { capabilityMode } from "./capability-mode.ts";
import { conformance } from "./conformance.ts";
import { firstEffects } from "./first-effects.ts";
import { grace } from "./grace.ts";
import type { Protocol } from "./kit.ts";
import { pilotShape } from "./pilot-shape.ts";
import { reRun } from "./re-run.ts";
import { sameSecond } from "./same-second.ts";

export const PROTOCOLS: readonly Protocol[] = [
    conformance,
    firstEffects,
    grace,
    sameSecond,
    reRun,
    budget,
    pilotShape,
    capabilityMode,
];

export const PRE_TAG: readonly string[] = ["9.1", "9.2", "9.4", "9.6"];
