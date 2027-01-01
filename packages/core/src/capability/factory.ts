/**
 * Building an intent — capability-authoring ergonomics, owned (D92 3d).
 *
 * `buildIntent` reads the occasion and the claims off the record the capability
 * was handed, so an intent states only what it WANTS; a field it names narrows.
 */

import type { TypedDeclaration } from "./declaration.ts";
import { meaningsOf, moveTo } from "./facts.ts";
import type { Facts, ItemRef, RepositoryRef } from "../catalogue.ts";
import type { IntentCatalogue, IntentOperation } from "../catalogue.ts";
import { deriveIdempotencyKey, type DestructiveGrace, type Intent } from "../intents/index.ts";
import type { ClaimedFacts } from "../safety/index.ts";
import { closureOf, type TransitionCause } from "../workflow/index.ts";

/** Where and when — bound once per evaluation, not restated per intent. */
export interface IntentOccasion {
    readonly repository: RepositoryRef;
    readonly item: ItemRef;
    readonly observedAt: Date;
    readonly deliveryId?: string;
    readonly subject?: string;
}

/** What a capability says; the factory supplies the rest of the intent. */
export interface IntentSpec<K extends IntentOperation> {
    readonly operation: K;
    readonly desired: IntentCatalogue[K];
    /** What occasioned this — free text identifying the trigger, dated by the occasion. */
    readonly cause: string;
    /** Omitted fields claim nothing; `closed` defaults to no-claim, not open. */
    readonly claims?: Partial<ClaimedFacts>;
    readonly explain: { readonly summary: string; readonly detail?: readonly string[] };
    /** Stated by a clock-triggered destructive act and by nothing else (architecture.md §5). */
    readonly grace?: DestructiveGrace;
    readonly touchedAt?: Date;
}

/** A label's transition cause may be left to the map (`moveTo`); everything else is as declared. */
export type DesiredSpec<K extends IntentOperation> = K extends "applyMappedLabel"
    ? { readonly meaning: IntentCatalogue[K]["meaning"]; readonly cause?: TransitionCause }
    : IntentCatalogue[K];

/** What a capability says to `platform.intent`: the record supplies occasion, cause and claims. */
export interface IntentRequest<K extends IntentOperation> {
    readonly operation: K;
    readonly desired: DesiredSpec<K>;
    /** Free text naming the occasion; defaults to the trigger, and is part of the effect id (D65). */
    readonly cause?: string;
    /** The clock's start where an act has one; defaults to the observation (`design/architecture.md` §5). */
    readonly occasion?: Date;
    /** A named field narrows the derived claim; an omitted one is derived from the record. */
    readonly claims?: Partial<ClaimedFacts>;
    /** A stable subject of the occasion, such as the assignee whose clock ran out. */
    readonly subject?: string;
    readonly explain: string | { readonly summary: string; readonly detail?: readonly string[] };
    readonly grace?: DestructiveGrace;
    /** When the item's author last touched it, where that is not the occasion; never part of the effect id. */
    readonly touchedAt?: Date;
}

/** A spec-to-intent function with one occasion already bound. */
export type IntentMaker = <K extends IntentOperation>(spec: IntentSpec<K>) => Intent<K>;

/** Bind an occasion. Accepts any catalogue operation; see `intentFactoryFor`. */
export function intentFactory(capability: string, occasion: IntentOccasion): IntentMaker {
    return <K extends IntentOperation>(spec: IntentSpec<K>): Intent<K> => {
        const base = {
            capability,
            repository: occasion.repository,
            item: occasion.item,
            operation: spec.operation,
            claims: {
                meaningsPresent: spec.claims?.meaningsPresent ?? [],
                meaningsAbsent: spec.claims?.meaningsAbsent ?? [],
                closed: spec.claims?.closed ?? null,
                // Written in only when claimed: a key spelled `undefined` would
                // not match the same intent built from bytes.
                ...(spec.claims?.pullRequestMode === undefined
                    ? {}
                    : { pullRequestMode: spec.claims.pullRequestMode }),
            },
            desired: spec.desired,
            cause: {
                cause: spec.cause,
                observedAt: occasion.observedAt,
                ...(occasion.deliveryId === undefined ? {} : { deliveryId: occasion.deliveryId }),
                ...(occasion.subject === undefined ? {} : { subject: occasion.subject }),
            },
            explanation: {
                capability,
                summary: spec.explain.summary,
                detail: spec.explain.detail ?? [],
            },
            grace: spec.grace ?? null,
        };
        return {
            ...base,
            ...(spec.touchedAt === undefined ? {} : { touchedAt: spec.touchedAt }),
            idempotencyKey: deriveIdempotencyKey(base),
        };
    };
}

/** The declaration-aware factory — the one capabilities should use. */
export function intentFactoryFor<const D extends TypedDeclaration>(
    declaration: D,
    occasion: IntentOccasion,
): <K extends D["intents"][number]>(spec: IntentSpec<K>) => Intent<K> {
    return intentFactory(declaration.name, occasion);
}

/** Every claim the record supports: closure, the meanings seen, and a label's absence. */
function derivedClaims(facts: Facts, desired: DesiredSpec<IntentOperation>): ClaimedFacts {
    const present = meaningsOf(facts);
    const applying = "meaning" in desired ? desired.meaning : null;
    return {
        meaningsPresent: present,
        meaningsAbsent: applying !== null && !present.includes(applying) ? [applying] : [],
        closed: closureOf(facts.position) !== null,
    };
}

/** The desired payload with a label's cause chosen from the map, or `null` off it. */
function desiredOf<K extends IntentOperation>(
    facts: Facts,
    desired: DesiredSpec<K>,
): IntentCatalogue[K] | null {
    if (!("meaning" in desired)) return desired as IntentCatalogue[K];
    const cause = desired.cause ?? moveTo(facts, desired.meaning);
    return cause === null ? null : ({ meaning: desired.meaning, cause } as IntentCatalogue[K]);
}

/**
 * Build one intent from the record it is about. `null` when a label has no
 * edge to move along, which the handle reports and the map refuses anyway.
 */
export function buildIntent<K extends IntentOperation>(
    capability: string,
    facts: Facts,
    request: IntentRequest<K>,
): Intent<K> | null {
    const desired = desiredOf(facts, request.desired);
    if (desired === null) return null;
    const derived = derivedClaims(facts, request.desired);
    const explain =
        typeof request.explain === "string" ? { summary: request.explain } : request.explain;
    const cause = request.cause ?? (facts.trigger.kind === "sweep" ? "sweep" : facts.trigger.event);
    return intentFactory(capability, {
        repository: facts.repository,
        item: facts.item,
        observedAt: request.occasion ?? facts.observedAt,
        ...(request.subject === undefined ? {} : { subject: request.subject }),
        ...(facts.trigger.kind === "event" && facts.trigger.deliveryId !== undefined
            ? { deliveryId: facts.trigger.deliveryId }
            : {}),
    })({
        operation: request.operation,
        desired,
        cause,
        claims: { ...derived, ...request.claims },
        explain,
        ...(request.grace === undefined ? {} : { grace: request.grace }),
        ...(request.touchedAt === undefined ? {} : { touchedAt: request.touchedAt }),
    });
}
