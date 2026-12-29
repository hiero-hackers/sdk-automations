/** Every write operation there is, and the generic walks over them. */

import type {
    Effect,
    IntentOperation,
    RepositoryConfig,
    WriteResult,
} from "@hiero-hackers/automation-core";
import type { Call, Plan } from "../../effects.js";
import { applyMappedLabel } from "./applyMappedLabel.js";
import { assign } from "./assign.js";
import { closePullRequest } from "./closePullRequest.js";
import type {
    Confirmation,
    Hold,
    OperationHandler,
    OperationTraits,
    SendContext,
} from "./handler.js";
import { lockIssue } from "./lockIssue.js";
import { postManagedComment } from "./postManagedComment.js";
import { releaseAssignment } from "./releaseAssignment.js";
import { unassign } from "./unassign.js";
import { unlockIssue } from "./unlockIssue.js";

// ─── The registry ────────────────────────────────────────────────────

/** The only place the operations are listed; one with no handler fails to compile here. */
const HANDLERS: { readonly [K in IntentOperation]: OperationHandler<K> } = {
    postManagedComment,
    applyMappedLabel,
    assign,
    unassign,
    releaseAssignment,
    closePullRequest,
    lockIssue,
    unlockIssue,
};

// ─── The operation a call belongs to ─────────────────────────────────

/** The operation is read off the call being handed back, so both come from one entry. */
const handlerFor = (operation: IntentOperation): OperationHandler<IntentOperation> =>
    HANDLERS[operation] as OperationHandler<IntentOperation>;

const OWNER_OF_VERB = new Map<Call["verb"], IntentOperation>(
    Object.entries(HANDLERS).flatMap(([operation, handler]) =>
        handler.verbs.map((verb) => [verb, operation as IntentOperation] as const),
    ),
);

/** The operation a call belongs to. */
export function operationOf(call: Call): IntentOperation {
    // Total by construction: every member of `Call` is some handler's verb.

    return OWNER_OF_VERB.get(call.verb)!;
}

/** What the choreography may ask of an operation without naming it. */
export const traitsOf = (operation: IntentOperation): OperationTraits => HANDLERS[operation].traits;

// ─── The plan ────────────────────────────────────────────────────────

/** The calls one approved effect takes, in the order they must be sent. */
export function planFor(effect: Effect, config: RepositoryConfig): Plan {
    return handlerFor(effect.intent.operation).plan(effect, config);
}

// ─── The dispatch ────────────────────────────────────────────────────

/** Why a call is held back by its operation, or `null`; most operations hold nothing. */
export const holdCall = async (call: Call, pass: SendContext): Promise<Hold | null> =>
    (await handlerFor(operationOf(call)).hold?.(call, pass)) ?? null;

/** One call, sent. */
export const sendCall = async (call: Call, pass: SendContext): Promise<WriteResult> =>
    await handlerFor(operationOf(call)).send(call, pass);

/** Does GitHub say this call's postcondition holds? */
export const confirmCall = async (call: Call, pass: SendContext): Promise<Confirmation> =>
    await handlerFor(operationOf(call)).confirm(call, pass);
