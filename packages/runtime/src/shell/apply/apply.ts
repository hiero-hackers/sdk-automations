/**
 * How one approved effect becomes a landed GitHub change — stage C.
 * One gate, then the plan's calls in order, inside the run that decided it (D265).
 * `gates.ts` says whether the effect still may, and `call.ts` sends and proves one call.
 */

import type {
    Allowance,
    Effect,
    ReadBack,
    RepositoryConfig,
    WriteVerbs,
} from "@hiero-hackers/automation-core";
import type { Ledger } from "../../store/index.ts";
import type { Call, EffectOutcome } from "../effects.ts";
import { createSender } from "./call.ts";
import { createGate, type EffectExternalsSource } from "./gates.ts";
import { planFor } from "./operations/index.ts";
import { laneSpent, type Pass, type PassResult, type Stopped } from "./pass.ts";

export { recordedWarningsIn, type EffectExternalsSource } from "./gates.ts";

// ─── The seams ───────────────────────────────────────────────────────

export interface ApplierOptions {
    /** The whole store the applier touches (D164). */
    readonly ledger: Ledger;
    readonly writer: WriteVerbs;
    readonly reader: ReadBack;
    readonly externals: EffectExternalsSource;
    readonly clock: () => Date;
}

/** The write path, as the one box both lanes call uses it. */
export interface Applier {
    /**
     * Every approved effect of one decision, in order.
     * Every call that reaches GitHub is charged to `allowance`, retries included; a local refusal is charged nothing (D192).
     */
    applyAll(
        effects: readonly Effect[],
        config: RepositoryConfig,
        allowance?: Allowance,
        payload?: unknown,
    ): Promise<readonly EffectOutcome[]>;
}

// ─── What a pass can come to without a call ──────────────────────────

const APPLIED: PassResult = { outcome: "applied", code: null, detail: null };

const ALREADY_HELD: PassResult = {
    outcome: "already",
    code: null,
    detail: "every call in this plan already held",
};

const ALREADY_SENT: PassResult = {
    outcome: "already",
    code: null,
    detail: "this run already sent this effect; nothing more is sent",
};

/** An effect the cap cannot carry to its last call: held back whole, so nothing is left half done (D265). */
const tooLong = (calls: number, left: number): Stopped => ({
    outcome: "refused",
    code: "sweepWriteCap",
    detail: `this firing's write cap leaves ${String(left)} of the ${String(calls)} writes this act takes; decided again next sweep`,
});

const verbsOf = (calls: readonly Call[]): string => calls.map(({ verb }) => verb).join(", ");

/** A plan that stopped after it changed GitHub: which calls landed, which did not, and why (D265). */
const cut = (plan: readonly Call[], landed: number, stopped: Stopped): Stopped => ({
    outcome: stopped.outcome,
    code: "partlyApplied",
    detail: `${verbsOf(plan.slice(0, landed))} landed; ${verbsOf(plan.slice(landed))} did not (${stopped.code}: ${stopped.detail})`,
});

export function createApplier(options: ApplierOptions): Applier {
    const { ledger, writer, reader, externals, clock } = options;

    const mayApply = createGate({ ledger, reader, externals, clock });
    const send = createSender({ ledger, writer, reader, clock });

    /** Has this run already sent a call under this effect's id? */
    const sentThisRun = (effectId: string): boolean =>
        ledger.factsOf(effectId).some(({ seq }) => seq > 0);

    /** One approved effect: its plan, the cap, the gate, then every call in order. */
    const apply = async (
        effect: Effect,
        config: RepositoryConfig,
        allowance: Allowance | undefined,
        payload: unknown,
    ): Promise<PassResult> => {
        const { intent } = effect;
        const plan = planFor(effect, config);
        if (!plan.ok) return { outcome: "refused", code: plan.code, detail: plan.detail };
        if (sentThisRun(intent.idempotencyKey)) return ALREADY_SENT;
        // Every call counts as a write, so a plan is started only where all of it fits.
        const left = allowance?.mutationsLeft() ?? null;
        if (left !== null && plan.calls.length > left) return tooLong(plan.calls.length, left);

        const pass: Pass = {
            effectId: intent.idempotencyKey,
            capability: intent.capability,
            repository: intent.repository,
            item: intent.item,
            config,
            records: effect.records,
            allowance,
            payload,
        };
        const gate = await mayApply(pass, intent);
        if (!gate.ok) return gate.result;

        let changed = false;
        for (const [index, call] of plan.calls.entries()) {
            const step = await send(pass, index + 1, call);
            if (step.kind === "stop") {
                return changed ? cut(plan.calls, index, step.result) : step.result;
            }
            changed ||= step.changed;
        }
        return changed ? APPLIED : ALREADY_HELD;
    };

    return {
        async applyAll(effects, config, allowance, payload) {
            const outcomes: EffectOutcome[] = [];
            for (const effect of effects) {
                const { intent } = effect;
                const spent = allowance?.exhausted() ?? null;
                // A spent lane holds the effect back: nothing is recorded, and the next firing decides it again.
                const result =
                    spent === null
                        ? await apply(effect, config, allowance, payload)
                        : laneSpent(spent, "decided again next sweep");
                outcomes.push({
                    effectId: intent.idempotencyKey,
                    capability: intent.capability,
                    operation: intent.operation,
                    item: intent.item,
                    ...result,
                });
            }
            return outcomes;
        },
    };
}
