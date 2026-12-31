/** An applier that sends nothing: it records what it was handed and reports every effect applied. */

import type { Allowance, Effect } from "@hiero-hackers/automation-core";
import type { Applier } from "../../src/shell/apply/apply.ts";

/** One call of `applyAll`, as the box made it. */
export interface Pass {
    readonly effects: readonly Effect[];
    readonly revision: string;
    readonly allowance: Allowance | undefined;
    readonly payload: unknown;
}

export function recordingApplier(): { readonly applier: Applier; readonly passes: Pass[] } {
    const passes: Pass[] = [];
    const applier: Applier = {
        applyAll: (effects, config, allowance, payload) => {
            passes.push({ effects, revision: config.revision, allowance, payload });
            return Promise.resolve(
                effects.map((effect) => ({
                    effectId: effect.intent.idempotencyKey,
                    capability: effect.intent.capability,
                    operation: effect.intent.operation,
                    item: effect.intent.item,
                    outcome: "applied" as const,
                    code: null,
                    detail: null,
                })),
            );
        },
    };
    return { applier, passes };
}
