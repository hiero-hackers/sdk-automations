/**
 * One effect's facts and where it stands, or one item's effects and decisions.
 * A read, printed as plain lines — never a log line, and it changes nothing (D163).
 */

import type { ItemRef, RepositoryRef } from "@hiero-hackers/automation-core";
import { fold, type Decision, type Fact, type LedgerState, type Store } from "../../store/index.js";

/** What one question came to: the lines to print, and whether the store held an answer. */
export interface Explanation {
    readonly found: boolean;
    readonly lines: readonly string[];
}

/** How a column that holds nothing is spelled. */
const NOTHING = "-";

const column = (value: string | number | null): string =>
    value === null ? NOTHING : String(value);

const spelled = (item: ItemRef): string => `${item.kind}#${String(item.number)}`;

const spelledRepository = (repository: RepositoryRef): string =>
    `${repository.owner}/${repository.repo}`;

/** The plan length no row holds: the longest call this effect ever named. */
const planOf = (facts: readonly Fact[]): number =>
    facts.reduce((longest, fact) => Math.max(longest, fact.seq), 0);

/** One fact: its place in the effect's order, then what it says. */
function factLine(place: number, fact: Fact): string {
    return [
        place,
        fact.at,
        fact.kind,
        fact.seq,
        column(fact.verb),
        column(fact.login),
        column(fact.code),
        column(fact.detail),
    ].join("  ");
}

/** Where the effect stands. `≥` carries the assumption: the plan is the longest seq seen. */
function stateLine(state: LedgerState, plan: number): string {
    const of = `of ≥${String(plan)}`;
    switch (state.kind) {
        case "neverStarted":
            return "state: neverStarted";
        case "open":
            return `state: open (seq ${String(state.seq)} ${of}, attempts ${String(state.attempts)})`;
        case "resumable":
            return `state: resumable (next seq ${String(state.nextSeq)} ${of})`;
        case "settled":
            return `state: settled ${state.how} (seq ${String(state.seq)} ${of})`;
        case "inconsistent":
            return `state: inconsistent (${state.detail})`;
    }
}

function decisionLine(decision: Decision): string {
    return [
        "decision",
        decision.at,
        decision.source,
        decision.passId,
        decision.capability,
        decision.verdict,
        column(decision.code),
        column(decision.detail),
        column(decision.effectId),
    ].join("  ");
}

/** Where one effect stands, as `explain` words it, without the `state:` prefix. */
export function standing(store: Store, effectId: string): string {
    const facts = store.ledger.factsOf(effectId);
    const plan = planOf(facts);
    return stateLine(fold(facts, plan), plan).replace(/^state: /, "");
}

/** One effect's history in ledger order, then the fold over it. */
export function explainEffect(store: Store, effectId: string): Explanation {
    const facts = store.ledger.factsOf(effectId);
    if (facts.length === 0) {
        return { found: false, lines: [`no facts for effect "${effectId}"`] };
    }
    const plan = planOf(facts);
    return {
        found: true,
        lines: [
            `effect ${effectId}`,
            ...facts.map((fact, place) => factLine(place + 1, fact)),
            stateLine(fold(facts, plan), plan),
        ],
    };
}

/** Every effect with a fact on one item and where each stands, then its decisions, newest first. */
export function explainItem(store: Store, repository: RepositoryRef, item: ItemRef): Explanation {
    const effects = store.ledger.effectsOn(repository, item);
    const decisions = [...store.ledger.decisionsOn(repository, item)].reverse();
    return {
        found: effects.length > 0 || decisions.length > 0,
        lines: [
            spelled(item),
            ...effects.map((effectId) => {
                const state = `state: ${standing(store, effectId)}`;
                return `effect ${effectId}  ${spelledRepository(repository)}  ${state}`;
            }),
            ...decisions.map(decisionLine),
        ],
    };
}
