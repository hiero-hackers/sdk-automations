/**
 * One call: recorded, sent, and proved.
 * Two rules run through it: nothing is sent the ledger did not record first, and
 * nothing is closed that was not read back. It knows no verb and no gate.
 */

import {
    matchesManagedComment,
    parseManagedMarker,
    type CommentFact,
    type ReadBack,
    type WriteResult,
    type WriteVerbs,
} from "@hiero-hackers/automation-core";
import type { FactKind, Ledger, StoredWarning } from "../../store/index.ts";
import type { Call, EffectOutcomeCode, EffectOutcomeName } from "../effects.ts";
import type { Confirmation, SendContext } from "./operations/handler.ts";
import {
    confirmCall,
    holdCall,
    operationOf,
    sendCall as sendByHandler,
    traitsOf,
} from "./operations/index.ts";
import { laneSpent, type Pass, type Stopped } from "./pass.ts";

const HOUR_MS = 60 * 60 * 1000;

/** One call either landed, or ended the pass. */
export type CallResult =
    | { readonly kind: "done"; readonly changed: boolean }
    | { readonly kind: "stop"; readonly result: Stopped };

const stop = (outcome: EffectOutcomeName, code: EffectOutcomeCode, detail: string): CallResult => ({
    kind: "stop",
    result: { outcome, code, detail },
});

/** Why a call's send closed without landing. */
interface Said {
    readonly code: string;
    readonly detail: string;
}

/** The login a call names; every other verb names none. */
const loginOf = (call: Call): string | null => ("login" in call ? call.login : null);

/**
 * Is this comment the one the call about to be sent would BE? Authorship and identity (D125).
 * The identity comes from the call's own rendered body (D145).
 */
const isMine = (body: string): ((comment: CommentFact) => boolean) => {
    const published = parseManagedMarker(body);
    const mine = "recognized" in published ? published.recognized : null;
    return (comment: CommentFact): boolean =>
        mine !== null &&
        matchesManagedComment({ body: comment.body, authoredByApp: comment.authoredByApp }, mine)
            .matches;
};

export interface CallOptions {
    /** The facts a send is recorded in, and the warning a landed comment promises (D164). */
    readonly ledger: Ledger;
    readonly writer: WriteVerbs;
    readonly reader: ReadBack;
    readonly clock: () => Date;
}

/** Append the send, send it, prove it — in that order, always. */
export type SendCall = (pass: Pass, seq: number, call: Call) => Promise<CallResult>;

export function createSender(options: CallOptions): SendCall {
    const { ledger, writer, reader, clock } = options;

    const now = (): string => clock().toISOString();

    /**
     * What one send of this pass's effect may know.
     * `isMine` is handed in: recognising the App's own comment is the choreography's business and not an operation's (D125).
     */
    const contextFor = (pass: Pass): SendContext => ({
        item: pass.item,
        writer,
        reader,
        allowance: pass.allowance,
        isMine,
        clock,
    });

    /** One call, sent by the handler that owns its verb. */
    const send = async (pass: Pass, call: Call): Promise<WriteResult> =>
        await sendByHandler(call, contextFor(pass));

    /** Does GitHub say this call's postcondition holds? */
    const confirm = async (pass: Pass, call: Call): Promise<Confirmation> =>
        await confirmCall(call, contextFor(pass));

    /** Append one fact about one call: the identity is the pass's, the verb the call's (D161). */
    const appendFact = (pass: Pass, kind: FactKind, seq: number, call: Call, said?: Said): void => {
        ledger.record({
            effectId: pass.effectId,
            seq,
            kind,
            at: now(),
            revision: pass.config.revision,
            capability: pass.capability,
            repository: pass.repository,
            item: pass.item,
            verb: call.verb,
            login: loginOf(call),
            code: said?.code ?? null,
            detail: said?.detail ?? null,
            payload: null,
        });
    };

    /** A refusal GitHub gave: the send closes as refused, and the pass stops at it. */
    const refuse = (
        pass: Pass,
        seq: number,
        call: Call,
        code: EffectOutcomeCode,
        detail: string,
    ): CallResult => {
        appendFact(pass, "refused", seq, call, { code, detail });
        return stop("refused", code, detail);
    };

    /**
     * The warning this landed comment promises, written down (architecture.md §5).
     * `warnedAt` is NOW, because the promise is made when the comment appears. Keyed by the ACT's effect id, and called only after a call is proved done.
     */
    const record = (pass: Pass, call: Call): void => {
        if (pass.records === null || !traitsOf(operationOf(call)).recordsWarning) return;
        const warnedAt = clock();
        const { request } = pass.records;
        const snapshot: Omit<StoredWarning, "effectId"> = {
            warnedAt: warnedAt.toISOString(),
            gracePeriodHours: pass.records.gracePeriodHours,
            earliestActionAt: new Date(
                warnedAt.getTime() + pass.records.gracePeriodHours * HOUR_MS,
            ).toISOString(),
            cancelledBy: pass.records.cancelledBy,
            reversesWith: pass.records.reversesWith,
            actionClass: request.actionClass,
            capability: request.capability,
            causeObservedAt: request.causeObservedAt.toISOString(),
            cause: request.cause,
            item: request.target.item,
            change: request.target.change,
        };
        // The ACT's history, not this comment's, and seq 0 because no call of it (D162).

        ledger.record({
            effectId: pass.records.effectId,
            seq: 0,
            kind: "warned",
            at: snapshot.warnedAt,
            revision: pass.config.revision,
            capability: pass.capability,
            repository: pass.repository,
            item: pass.item,
            verb: null,
            login: null,
            code: null,
            detail: null,
            payload: JSON.stringify(snapshot),
        });
    };

    /** The fact that closes a landed call, and the warning it promises. */
    const land = (pass: Pass, seq: number, call: Call): void => {
        appendFact(pass, "landed", seq, call);
        record(pass, call);
    };

    /**
     * A conflict or a forbidden write closes the send as refused, and one no endpoint carries as unsent.
     * `retryLater` and `unknown` leave it open, which is how the run's summary shows it.
     */
    return async (pass, seq, call) => {
        // The client would turn this request away, so it is never recorded as sent (D192).
        const spent = pass.allowance?.exhausted() ?? null;
        if (spent !== null) {
            return { kind: "stop", result: laneSpent(spent, "this call was not sent") };
        }
        const held = await holdCall(call, contextFor(pass));
        if (held !== null) return stop("refused", held.code, held.detail);
        appendFact(pass, "sent", seq, call);
        const answer = await send(pass, call);
        switch (answer.outcome) {
            case "applied": {
                const proof = await confirm(pass, call);
                if (proof !== "held") {
                    return stop(
                        "unknown",
                        "postconditionUnconfirmed",
                        `GitHub accepted the ${call.verb} but the read-back answered ${proof}`,
                    );
                }
                land(pass, seq, call);
                return { kind: "done", changed: true };
            }
            case "already":
                land(pass, seq, call);
                return { kind: "done", changed: false };
            case "conflict":
                return refuse(pass, seq, call, "writeConflict", answer.detail);
            case "forbidden":
                return refuse(pass, seq, call, "writeForbidden", answer.detail);
            case "unsupported":
                appendFact(pass, "unsent", seq, call, {
                    code: "writeUnsupported",
                    detail: answer.detail,
                });
                return stop("refused", "writeUnsupported", answer.detail);
            case "retryLater":
                return stop("retryLater", "writeRetryLater", answer.detail);
            case "unknown":
                return stop("unknown", "writeUnknown", answer.detail);
        }
    };
}
