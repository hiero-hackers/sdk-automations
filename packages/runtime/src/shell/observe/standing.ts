/** Where one effect stands, in the words the job summary prints. A read: it changes nothing. */

import { fold, type Fact, type LedgerState, type Store } from "../../store/index.js";

/** The plan length nothing records: the longest call this effect ever named. */
const planOf = (facts: readonly Fact[]): number =>
    facts.reduce((longest, fact) => Math.max(longest, fact.seq), 0);

/** `≥` carries the assumption: the plan is the longest seq seen. */
function worded(state: LedgerState, plan: number): string {
    const of = `of ≥${String(plan)}`;
    switch (state.kind) {
        case "neverStarted":
            return "neverStarted";
        case "open":
            return `open (seq ${String(state.seq)} ${of}, attempts ${String(state.attempts)})`;
        case "resumable":
            return `resumable (next seq ${String(state.nextSeq)} ${of})`;
        case "settled":
            return `settled ${state.how} (seq ${String(state.seq)} ${of})`;
        case "inconsistent":
            return `inconsistent (${state.detail})`;
    }
}

export function standing(store: Store, effectId: string): string {
    const facts = store.ledger.factsOf(effectId);
    const plan = planOf(facts);
    return worded(fold(facts, plan), plan);
}
