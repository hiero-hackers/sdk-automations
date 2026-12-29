/**
 * The run's ledger: an effect's facts and each pass's decisions, appended in memory
 * and folded on demand (D161, D163). Nothing here outlives the run that built it (D257).
 */

import type { ItemRef, RepositoryRef } from "@hiero-hackers/automation-core";
import type { Decision, Fact, LandedWrite, LedgerState, StoredWarning } from "./facts.js";
import { fold } from "./fold.js";
import { assertNonEmpty, assertUtcInstant } from "./guards.js";

/** Whether a row is about this item of this repository (D169). */
const on =
    (repository: RepositoryRef, item: ItemRef) =>
    (row: { readonly repository: RepositoryRef; readonly item: ItemRef }): boolean =>
        row.repository.owner === repository.owner &&
        row.repository.repo === repository.repo &&
        row.item.kind === item.kind &&
        row.item.number === item.number;

/** Oldest first. The sort is stable, so rows of one instant keep the order they were appended in. */
const byInstant = (left: { readonly at: string }, right: { readonly at: string }): number =>
    Date.parse(left.at) - Date.parse(right.at);

/** A `warned` fact's payload read back as the snapshot it stored, or `null`. */
function warningOf(effectId: string, payload: string | null): StoredWarning | null {
    if (payload === null) return null;
    let snapshot: unknown;
    try {
        snapshot = JSON.parse(payload);
    } catch {
        return null;
    }
    if (typeof snapshot !== "object" || snapshot === null || Array.isArray(snapshot)) return null;
    return { ...(snapshot as Omit<StoredWarning, "effectId">), effectId };
}

/** An effect's history appended one fact at a time, and each pass's verdicts beside it. */
export class Ledger {
    private readonly facts: Fact[] = [];
    private readonly decisions: Decision[] = [];

    /** Append one fact. A second `warned` for the same effect appends nothing (D162). */
    record(fact: Fact): void {
        assertUtcInstant(fact.at, "at");
        assertNonEmpty(fact.effectId, "effectId");
        if (fact.kind === "warned" && this.warned(fact.effectId) !== undefined) return;
        this.facts.push(fact);
    }

    /** One effect's facts in ledger order — the fold's input, and the operator's. */
    factsOf(effectId: string): Fact[] {
        return this.facts.filter((fact) => fact.effectId === effectId);
    }

    stateOf(effectId: string, planLength: number): LedgerState {
        return fold(this.factsOf(effectId), planLength);
    }

    /** Every effect with a fact on one item, oldest first — where an explanation starts (D163). */
    effectsOn(repository: RepositoryRef, item: ItemRef): string[] {
        const facts = this.facts.filter(on(repository, item));
        return [...new Set(facts.map((fact) => fact.effectId))];
    }

    /** Every completed call the platform made on one item — what GitHub's actor cannot say (D159). */
    landedOn(repository: RepositoryRef, item: ItemRef): LandedWrite[] {
        return this.facts
            .filter((fact) => fact.kind === "landed")
            .filter(on(repository, item))
            .sort(byInstant)
            .map(({ verb, login, at }) => ({ verb, login, at }));
    }

    /** The warning standing for one effect: the earliest, because the first binds (D162). */
    warningFor(effectId: string): StoredWarning | null {
        const first = this.warned(effectId);
        return first === undefined ? null : warningOf(effectId, first.payload);
    }

    /** Append one pass's verdict on one item (D163). */
    decide(decision: Decision): void {
        assertUtcInstant(decision.at, "at");
        assertNonEmpty(decision.passId, "passId");
        this.decisions.push(decision);
    }

    decisionsOn(repository: RepositoryRef, item: ItemRef): Decision[] {
        return this.decisions.filter(on(repository, item)).sort(byInstant);
    }

    private warned(effectId: string): Fact | undefined {
        return this.facts.find((fact) => fact.effectId === effectId && fact.kind === "warned");
    }
}
