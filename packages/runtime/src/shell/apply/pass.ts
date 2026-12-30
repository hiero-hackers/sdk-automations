/** What one pass over one effect carries, and what it concluded. */

import type {
    Allowance,
    ItemRef,
    Lane,
    RepositoryConfig,
    RepositoryRef,
    WarningToRecord,
} from "@hiero-hackers/automation-core";
import type { EffectOutcomeCode, EffectOutcomeName } from "../effects.ts";

/** Everything one pass over one effect shares. */
export interface Pass {
    readonly effectId: string;
    readonly capability: string;
    readonly repository: RepositoryRef;
    readonly item: ItemRef;
    readonly config: RepositoryConfig;
    /** The warning this comment records when it lands. */
    readonly records: WarningToRecord | null;
    /** What this pass's calls are charged to (D192). */
    readonly allowance: Allowance | undefined;
    /** The delivery that caused this effect; the sweep's pass carries none. */
    readonly payload: unknown;
}

/** What a pass concluded, before it is dressed as an `EffectOutcome`. */
export interface PassResult {
    readonly outcome: EffectOutcomeName;
    readonly code: EffectOutcomeCode | null;
    readonly detail: string | null;
}

/** A pass that ended short of its plan: every such ending names its code and says why. */
export interface Stopped extends PassResult {
    readonly code: EffectOutcomeCode;
    readonly detail: string;
}

/** A lane with nothing left, and what that held back: an effect, or one call of it. */
export const laneSpent = (lane: Lane, heldBack: string): Stopped => ({
    outcome: "refused",
    code: lane === "mutations" ? "sweepWriteCap" : "sweepRequestCap",
    detail: `${lane === "mutations" ? "this firing's write cap" : `this window's ${lane} allowance`} is spent; ${heldBack}`,
});
