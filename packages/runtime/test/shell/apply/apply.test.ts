/**
 * The write path's one promise: an approved effect is gated once, sent call by call
 * inside the run that decided it, and the outcome says what GitHub ended up holding.
 *
 * A test that asserted only the final world would pass for a path that sent twice and
 * got lucky, so the assertions are on the calls made as well as the world reached.
 * The store is real: one `Store` is one run, and the run after it starts empty (D257).
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
    writeRequestFor,
    type CommentFact,
    type Effect,
    type ItemRef,
} from "@hiero-hackers/automation-core";
import {
    fold,
    Store,
    type Fact,
    type LandedWrite,
    type LedgerState,
    type StoredWarning,
} from "../../../src/store/index.ts";
import {
    createApplier,
    type Applier,
    type EffectExternalsSource,
} from "../../../src/shell/apply/apply.ts";
import type { EffectOutcome } from "../../../src/shell/effects.ts";
import { standing } from "../../../src/shell/observe/standing.ts";
import { stubbedExternals } from "../stubbed-externals.ts";
import { spending } from "../spending.ts";
import {
    ACT_EFFECT_ID,
    appComment,
    askedEffect,
    appComments,
    BASE,
    callsOf,
    CAUSE_AT,
    CLOSE_EFFECT_ID,
    closeEffect,
    commentEffect,
    configFor,
    configWithCapabilityOff,
    copiedComment,
    fakeGitHub,
    ITEM,
    labelEffect,
    markerOf,
    PULL,
    READY_LABEL,
    releaseEffect,
    REPOSITORY,
    TRIAGE_LABEL,
    WARNING_BODY,
    warningEffect,
    type FakeGitHub,
} from "./effect-harness.ts";

let store: Store;

beforeEach(() => {
    store = new Store();
});
interface ApplierOverrides {
    readonly externals?: EffectExternalsSource;
    readonly clock?: () => Date;
    readonly store?: Store;
}

function applierOver(github: FakeGitHub, overrides: ApplierOverrides = {}): Applier {
    const owner = overrides.store ?? store;
    return createApplier({
        ledger: owner.ledger,
        writer: github.writer,
        reader: github.reader,
        externals: overrides.externals ?? (() => stubbedExternals()),
        clock: overrides.clock ?? (() => BASE),
    });
}

const keyOf = (effect: ReturnType<typeof labelEffect>): string => effect.intent.idempotencyKey;

/** Where the run's ledger says one effect stands, for a plan of `planLength` calls. */
const stateOf = (effectId: string, planLength: number, of: Store = store): LedgerState =>
    fold(of.ledger.factsOf(effectId), planLength);

/** Every effect on the two items these cases write to whose newest send nothing has closed. */
function openSends(): string[] {
    return [ITEM, PULL]
        .flatMap((item) => store.ledger.effectsOn(REPOSITORY, item))
        .filter((effectId) => standing(store, effectId).startsWith("open "));
}

/** One `sent` fact, as the applier appends one. */
function sent(effectId: string, over: Partial<Fact> = {}): void {
    store.ledger.record({
        effectId,
        seq: 1,
        kind: "sent",
        at: BASE.toISOString(),
        revision: "rev-1",
        capability: "triageQueue",
        repository: REPOSITORY,
        item: ITEM,
        verb: "addLabel",
        login: null,
        code: null,
        detail: null,
        payload: null,
        ...over,
    });
}

/** The `landed` fact that closes one, carrying the same identity (D159). */
function landed(effectId: string, over: Partial<Fact> = {}): void {
    sent(effectId, { ...over, kind: "landed" });
}

/** The `warned` fact an act's warning comment appends when it lands (architecture.md §5, D162). */
function warn(effectId: string, item: ItemRef, snapshot: Omit<StoredWarning, "effectId">): void {
    store.ledger.record({
        effectId,
        seq: 0,
        kind: "warned",
        at: snapshot.warnedAt,
        revision: "rev-1",
        capability: "triageQueue",
        repository: REPOSITORY,
        item,
        verb: null,
        login: null,
        code: null,
        detail: null,
        payload: JSON.stringify(snapshot),
    });
}

const one = (outcomes: readonly EffectOutcome[]): EffectOutcome => {
    expect(outcomes).toHaveLength(1);
    return outcomes[0]!;
};

// ─── The fresh path ──────────────────────────────────────────────────

describe("an effect nothing has started", () => {
    it("re-gates, journals, sends and proves the postcondition", async () => {
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toEqual({
            effectId: keyOf(effect),
            capability: "triageQueue",
            operation: "applyMappedLabel",
            item: ITEM,
            outcome: "applied",
            code: null,
            detail: null,
        });
        expect(github.calls).toEqual([`addLabel ${READY_LABEL}`]);
        expect(github.world.labels).toEqual([READY_LABEL]);
        expect(stateOf(keyOf(effect), 2)).toMatchObject({
            kind: "settled",
            how: "landed",
        });
    });

    /** D202: the repository lacks the mapped name, so it is defined first, in the platform's colour. */
    it("defines a label the repository lacks before adding it", async () => {
        const lacking = fakeGitHub({ definedLabels: [] });
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(lacking).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(lacking.calls).toEqual([
            `createLabel ${READY_LABEL} 0e8a16`,
            `addLabel ${READY_LABEL}`,
        ]);
        expect(lacking.world.definedLabels).toEqual([READY_LABEL]);
    });

    it("continues when another writer defines the label first", async () => {
        const github = fakeGitHub({ definedLabels: [] });
        const createLabel = github.writer.createLabel;
        github.faults.scripted = [{ outcome: "conflict", detail: "label already exists" }];
        Object.assign(github.writer, {
            createLabel: async (...args: Parameters<typeof createLabel>) => {
                const result = await createLabel(...args);
                github.world.definedLabels?.push(args[0]);
                return result;
            },
        });

        const outcome = one(
            await applierOver(github).applyAll([labelEffect({ meaning: "ready" })], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(github.calls).toEqual([
            `createLabel ${READY_LABEL} 0e8a16`,
            `addLabel ${READY_LABEL}`,
        ]);
        expect(github.world.labels).toEqual([READY_LABEL]);
    });

    it("leaves a label the repository defines exactly as it is", async () => {
        const holding = fakeGitHub({ definedLabels: [TRIAGE_LABEL] });

        await applierOver(holding).applyAll(
            [labelEffect({ meaning: "awaitingTriage" })],
            configFor(),
        );

        expect(holding.calls).toEqual([`addLabel ${TRIAGE_LABEL}`]);
        expect(holding.world.definedLabels).toEqual([TRIAGE_LABEL]);
    });

    it("cannot say who defined a label when the list is unreadable after a conflict", async () => {
        const github = fakeGitHub({ definedLabels: [] });
        Object.assign(github.writer, {
            createLabel: () => {
                github.faults.presence = "unknown";
                return Promise.resolve({ outcome: "conflict", detail: "label already exists" });
            },
        });

        const outcome = one(
            await applierOver(github).applyAll([labelEffect({ meaning: "ready" })], configFor()),
        );

        expect(outcome).toMatchObject({
            outcome: "unknown",
            code: "writeUnknown",
            detail: "the read-back could not establish whether another writer defined this label",
        });
        expect(github.world.labels).toEqual([]);
    });

    it("leaves an add open when the item's labels cannot be read back", async () => {
        const github = fakeGitHub();
        const addLabel = github.writer.addLabel;
        Object.assign(github.writer, {
            addLabel: async (...args: Parameters<typeof addLabel>) => {
                const result = await addLabel(...args);
                github.faults.presence = "unknown";
                return result;
            },
        });
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({
            outcome: "unknown",
            code: "postconditionUnconfirmed",
            detail: "GitHub accepted the addLabel but the read-back answered unknown",
        });
        expect(stateOf(keyOf(effect), 2)).toMatchObject({ kind: "open", seq: 2 });
    });

    it("stops at the define when the repository's label list cannot be read", async () => {
        const github = fakeGitHub({ definedLabels: [] });
        github.faults.presence = "unknown";
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "unknown", code: "writeUnknown" });
        expect(github.calls).toEqual([]);
    });

    it("says `already` when GitHub reports the postcondition already held", async () => {
        const github = fakeGitHub({ labels: [READY_LABEL] });
        github.faults.scripted = [{ outcome: "already" }];
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "already", code: null });
    });

    it("says `already` when every call of the plan already held, and why", async () => {
        const github = fakeGitHub({ labels: [READY_LABEL] });
        github.faults.scripted = [{ outcome: "already" }];

        const outcome = one(
            await applierOver(github).applyAll([labelEffect({ meaning: "ready" })], configFor()),
        );

        expect(outcome.detail).toBe("every call in this plan already held");
    });

    it("never sends an effect twice in one run, whatever became of the first", async () => {
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "ready" });
        const applier = applierOver(github);

        await applier.applyAll([effect], configFor());
        const second = one(await applier.applyAll([effect], configFor()));

        expect(second).toEqual({
            effectId: keyOf(effect),
            capability: "triageQueue",
            operation: "applyMappedLabel",
            item: ITEM,
            outcome: "already",
            code: null,
            detail: "this run already sent this effect; nothing more is sent",
        });
        expect(github.calls).toHaveLength(1);
    });

    it("does not send again after a send GitHub asked to retry", async () => {
        const github = fakeGitHub();
        github.faults.scripted = [{ outcome: "retryLater", detail: "secondary rate limit" }];
        const effect = labelEffect({ meaning: "ready" });
        const applier = applierOver(github);

        const first = one(await applier.applyAll([effect], configFor()));
        const second = one(await applier.applyAll([effect], configFor()));

        expect(first).toMatchObject({
            outcome: "retryLater",
            code: "writeRetryLater",
            detail: "secondary rate limit",
        });
        expect(second).toMatchObject({ outcome: "already" });
        expect(callsOf(github, "addLabel")).toHaveLength(1);
        expect(github.world.labels).toEqual([]);
        expect(openSends()).toHaveLength(1);
    });

    it("journals the configuration revision the decision was made under", async () => {
        const github = fakeGitHub();
        github.faults.scripted = [{ outcome: "retryLater", detail: "rate limited" }];
        const effect = labelEffect({ meaning: "ready" });

        await applierOver(github).applyAll([effect], configFor("active", "rev-abc"));

        expect(store.ledger.factsOf(keyOf(effect))).toMatchObject([
            { kind: "sent", verb: "defineLabel", revision: "rev-abc" },
            { kind: "landed", verb: "defineLabel", revision: "rev-abc" },
            { kind: "sent", verb: "addLabel", revision: "rev-abc" },
        ]);
    });

    it("applies each approved effect in turn, in the order it was approved", async () => {
        const github = fakeGitHub();

        const outcomes = await applierOver(github).applyAll(
            [labelEffect({ meaning: "ready" }), commentEffect({ body: "hello" })],
            configFor(),
        );

        expect(outcomes.map((o) => o.operation)).toEqual([
            "applyMappedLabel",
            "postManagedComment",
        ]);
        expect(github.calls.map((call) => call.split(" ")[0])).toEqual([
            "addLabel",
            "createComment",
        ]);
    });

    it("refuses a plan it cannot build, and journals nothing", async () => {
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "inProgress" });
        // A parsed document maps every meaning (D203); a hand-built one may not.
        const config = configFor();
        const labels = { ...config.mappings.labels };
        delete (labels as Record<string, string>)["inProgress"];
        const unmapped = { ...config, mappings: { ...config.mappings, labels } };

        const outcome = one(await applierOver(github).applyAll([effect], unmapped));

        expect(outcome).toMatchObject({ outcome: "refused", code: "labelUnmapped" });
        expect(github.calls).toEqual([]);
        expect(stateOf(keyOf(effect), 1)).toEqual({ kind: "neverStarted" });
    });
});

// ─── A send nothing confirmed ────────────────────────────────────────

describe("a send GitHub did not confirm", () => {
    /** A seam that throws is a crash: the pass ends there, and nothing was recorded or sent. */
    it("records nothing when the item read throws, so a later pass starts fresh", async () => {
        const github = fakeGitHub();
        github.faults.itemReadThrows = true;
        const effect = commentEffect({ body: "hello" });

        await expect(applierOver(github).applyAll([effect], configFor())).rejects.toThrow(
            "the item read seam broke",
        );

        expect(store.ledger.factsOf(keyOf(effect))).toEqual([]);
        expect(github.calls).toEqual([]);

        github.faults.itemReadThrows = false;
        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(callsOf(github, "createComment")).toHaveLength(1);
        expect(appComments(github)).toHaveLength(1);
    });

    /**
     * GitHub said it applied the change and the read-back says it is not
     * there. Nothing may close on that: the send stays open in the run's
     * summary, rather than the ledger recording a landing nobody saw.
     */
    it("will not close a call whose postcondition it could not see", async () => {
        const github = fakeGitHub();
        // Reported as applied, but the fake's world is left untouched.
        github.faults.scripted = [{ outcome: "applied" }];
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({
            outcome: "unknown",
            code: "postconditionUnconfirmed",
            detail: "GitHub accepted the addLabel but the read-back answered notHeld",
        });
        expect(openSends()).toHaveLength(1);
    });

    it("leaves the row open when GitHub itself could not say what happened", async () => {
        const github = fakeGitHub();
        github.faults.scripted = [{ outcome: "unknown", detail: "the connection dropped" }];
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({
            outcome: "unknown",
            code: "writeUnknown",
            detail: "the connection dropped",
        });
        expect(openSends()).toHaveLength(1);
    });
});

// ─── Case 2: a run that died, seen by the run that replaces it ───────

/** The next run's ledger is empty, so GitHub is all it has to go on (D257). */
describe("a run that died after sending, seen by the run that replaces it", () => {
    it("finds the comment the dead run posted, and sends nothing", async () => {
        const github = fakeGitHub();
        github.faults.crashOn = "createComment";
        const effect = commentEffect({ body: "hello" });

        await expect(applierOver(github).applyAll([effect], configFor())).rejects.toThrow(
            "crash after createComment",
        );

        const next = new Store();
        github.faults.crashOn = null;
        const outcome = one(
            await applierOver(github, { store: next }).applyAll([effect], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "already" });
        expect(callsOf(github, "createComment")).toHaveLength(1);
        expect(stateOf(keyOf(effect), 1, next)).toMatchObject({
            kind: "settled",
            how: "landed",
        });
    });
});

// ─── Case 3: the double post that cannot happen ──────────────────────

describe("a comment create whose answer was lost", () => {
    it("is never posted twice, however many runs decide it again", async () => {
        const github = fakeGitHub();
        github.faults.crashOn = "createComment";
        const effect = commentEffect({ body: "hello" });
        await expect(applierOver(github).applyAll([effect], configFor())).rejects.toThrow();

        github.faults.crashOn = null;
        for (let retry = 0; retry < 3; retry += 1) {
            await applierOver(github, { store: new Store() }).applyAll([effect], configFor());
        }

        expect(callsOf(github, "createComment")).toHaveLength(1);
        expect(appComments(github)).toHaveLength(1);
    });
});

// ─── Case 5, 11: the apply-time re-gate ──────────────────────────────

describe("re-gating at apply time", () => {
    it("refuses after a human closed the item in the gap, and journals nothing", async () => {
        const github = fakeGitHub();
        // Between decide() and here: someone closed the issue.
        github.world.closed = true;
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "refused", code: "itemClosed" });
        expect(github.calls).toEqual([]);
        expect(stateOf(keyOf(effect), 1)).toEqual({ kind: "neverStarted" });
    });

    it("refuses when the claim the capability made no longer matches the item", async () => {
        // The capability claimed `awaitingTriage` was present; it is not.
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "ready", displacing: "awaitingTriage" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "refused", code: "preconditionStale" });
        expect(github.calls).toEqual([]);
    });

    it("reads a pull request's own state, merge included", async () => {
        const pr = { kind: "pullRequest", number: 9 } as const;
        const open = fakeGitHub();
        const merged = fakeGitHub({ closed: true, merged: true });
        const secondStore = new Store();

        const applied = one(
            await applierOver(open).applyAll(
                [labelEffect({ item: pr, meaning: "needsReview" })],
                configFor(),
            ),
        );
        const refused = one(
            await applierOver(merged, { store: secondStore }).applyAll(
                [labelEffect({ item: pr, meaning: "needsReview" })],
                configFor(),
            ),
        );

        expect(applied).toMatchObject({ outcome: "applied" });
        expect(refused).toMatchObject({ outcome: "refused", code: "itemClosed" });
        expect(refused.detail).toContain("merged");
        expect(merged.calls).toEqual([]);
    });

    it("refuses a kill switch flipped between deciding and applying", async () => {
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(
            await applierOver(github, {
                externals: () => stubbedExternals({ killSwitchActive: true }),
            }).applyAll([effect], configFor()),
        );

        expect(outcome).toMatchObject({
            outcome: "refused",
            code: "killSwitch",
            detail: "a kill switch is active",
        });
        expect(github.calls).toEqual([]);
    });

    it.each([
        ["the repository left active mode", configFor("dry-run"), "modeRecordsOnly"],
        ["the repository is disabled", configFor("disabled"), "modeDisabled"],
        ["the capability was turned off", configWithCapabilityOff(), "capabilityDisabled"],
    ])("refuses when %s between deciding and applying", async (_label, config, code) => {
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], config));

        expect(outcome).toMatchObject({ outcome: "refused", code });
        expect(github.calls).toEqual([]);
        expect(store.ledger.factsOf(keyOf(effect))).toEqual([]);
    });

    /** The gate runs core's rules, so its PRECEDENCE is core's too. */
    it("names the same code core would when two rules trip together", async () => {
        const disabledAndOff = {
            ...configFor("disabled"),
            capabilities: { triageQueue: { enabled: false, settings: {} } },
        };

        const outcome = one(
            await applierOver(fakeGitHub()).applyAll(
                [labelEffect({ meaning: "ready" })],
                disabledAndOff,
            ),
        );

        expect(outcome).toMatchObject({ outcome: "refused", code: "capabilityDisabled" });
    });

    it("refuses when the token no longer grants the write", async () => {
        const github = fakeGitHub();

        const outcome = one(
            await applierOver(github, {
                externals: () => stubbedExternals({ installationGrants: ["issues:read"] }),
            }).applyAll([labelEffect({ meaning: "ready" })], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "refused", code: "permissionMissing" });
        expect(github.calls).toEqual([]);
    });

    it("asks again for a retry rather than acting on an item it could not read", async () => {
        const github = fakeGitHub();
        github.faults.itemReadFails = true;
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "itemUnreadable" });
        expect(github.calls).toEqual([]);
    });

    it("asks again for a retry when the externals seam could not be built", async () => {
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(
            await applierOver(github, {
                externals: () => {
                    throw new Error("live externals unavailable");
                },
            }).applyAll([effect], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "externalsUnavailable" });
        expect(github.calls).toEqual([]);
    });

    it("treats an ordering lookup that threw as a conflict, not as an absence", async () => {
        const github = fakeGitHub();
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(
            await applierOver(github, {
                externals: () =>
                    stubbedExternals({
                        latestHumanChangeAt: () => {
                            throw new Error("the timeline read broke");
                        },
                    }),
            }).applyAll([effect], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "refused", code: "humanOrderingUnknown" });
        expect(github.calls).toEqual([]);
    });

    /**
     * Case 11. The seam is a FACTORY, and this is why: a source built once at
     * decision time answers with the instant that decision read, so the human
     * change below would be invisible to it. Both sources are driven here, so
     * the assertion is a difference rather than a hope.
     */
    it("sees a human change made after the decision, which a memoised source cannot", async () => {
        const humanChangedAt = new Date("2026-09-02T09:30:00.000Z");
        const decisionTimeOrdering: Date | null = null;
        const memoised: EffectExternalsSource = () =>
            stubbedExternals({ latestHumanChangeAt: () => decisionTimeOrdering });
        const perPass: EffectExternalsSource = () =>
            stubbedExternals({ latestHumanChangeAt: () => humanChangedAt });

        const stale = fakeGitHub();
        const staleOutcome = one(
            await applierOver(stale, { externals: memoised }).applyAll(
                [labelEffect({ meaning: "ready" })],
                configFor(),
            ),
        );
        expect(staleOutcome).toMatchObject({ outcome: "applied" });
        expect(stale.calls).toHaveLength(1);

        const fresh = fakeGitHub();
        const freshStore = new Store();
        const freshOutcome = one(
            await applierOver(fresh, { externals: perPass, store: freshStore }).applyAll(
                [labelEffect({ meaning: "ready" })],
                configFor(),
            ),
        );

        expect(freshOutcome).toMatchObject({ outcome: "refused", code: "newerHumanChange" });
        expect(fresh.calls).toEqual([]);
    });

    it.each([{ action: "opened" }, undefined])(
        "asks its externals with the delivery's payload: %o",
        async (payload) => {
            const asked: unknown[] = [];
            const externals: EffectExternalsSource = (given) => {
                asked.push(given);
                return stubbedExternals();
            };

            await applierOver(fakeGitHub(), { externals }).applyAll(
                [labelEffect({ meaning: "ready" })],
                configFor(),
                undefined,
                payload,
            );

            expect(asked).toEqual([payload]);
        },
    );

    /**
     * D159. GitHub names the ASSIGNEE as the actor of an `unassigned` event even
     * when the App made the release, so the only record that the platform itself
     * released `alice` is the landed fact below. The composition binds that record
     * to the ordering read; what this pins is that the apply-time gate asks the
     * BOUND seam about this item, and takes the answer it gives.
     */
    it("takes the ordering answer its composed seam gives for this item", async () => {
        const releasedAt = new Date(CAUSE_AT.getTime() + 30 * 60_000);
        sent("released-by-us", {
            at: releasedAt.toISOString(),
            verb: "releaseAssignment",
            login: "alice",
        });
        landed("released-by-us", {
            at: releasedAt.toISOString(),
            verb: "releaseAssignment",
            login: "alice",
        });

        let read: readonly LandedWrite[] | undefined;
        /** Composed as `live.ts` composes it: the journal bound to the reader, not passed to it. */
        const externals: EffectExternalsSource = () =>
            stubbedExternals({
                latestHumanChangeAt: (item) => {
                    read = store.ledger.landedOn(REPOSITORY, item);
                    return read.some(
                        (write) => write.verb === "releaseAssignment" && write.login === "alice",
                    )
                        ? null
                        : releasedAt;
                },
            });

        const github = fakeGitHub();
        const outcome = one(
            await applierOver(github, { externals }).applyAll(
                [labelEffect({ meaning: "ready" })],
                configFor(),
            ),
        );

        expect(read).toEqual([
            { verb: "releaseAssignment", login: "alice", at: releasedAt.toISOString() },
        ]);
        expect(outcome).toMatchObject({ outcome: "applied" });
    });
});

// ─── Case 6: the two-call label swap ─────────────────────────────────

describe("a label move that displaces the position the item held", () => {
    const swap = labelEffect({ meaning: "ready", displacing: "awaitingTriage" });

    it("adds before it removes, so the item is never left with no position", async () => {
        const github = fakeGitHub({ labels: [TRIAGE_LABEL] });

        const outcome = one(await applierOver(github).applyAll([swap], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(github.calls).toEqual([`addLabel ${READY_LABEL}`, `removeLabel ${TRIAGE_LABEL}`]);
        expect(github.world.labels).toEqual([READY_LABEL]);
        expect(stateOf(keyOf(swap), 3)).toMatchObject({
            kind: "settled",
            how: "landed",
        });
    });

    it("stops the plan where GitHub refused it, and closes that call", async () => {
        const github = fakeGitHub({ labels: [TRIAGE_LABEL] });
        github.faults.scripted = [{ outcome: "conflict", detail: "the item changed underneath" }];

        const outcome = one(await applierOver(github).applyAll([swap], configFor()));

        expect(outcome).toMatchObject({
            outcome: "refused",
            code: "writeConflict",
            detail: "the item changed underneath",
        });
        expect(github.calls).toEqual([`addLabel ${READY_LABEL}`]);
        expect(openSends()).toEqual([]);
        expect(stateOf(keyOf(swap), 3)).toEqual({
            kind: "settled",
            how: "refused",
            seq: 2,
        });
    });

    /**
     * The add landed and the remove did not: the item holds both positions, which
     * projects as a conflict, and nothing later finishes the move (D265). The
     * outcome says so in place of the refusal's own code.
     */
    it("says which calls landed when GitHub refuses the last one", async () => {
        const github = fakeGitHub({ labels: [TRIAGE_LABEL] });
        Object.assign(github.writer, {
            removeLabel: () =>
                Promise.resolve({ outcome: "forbidden", detail: "the token was narrowed" }),
        });

        const outcome = one(await applierOver(github).applyAll([swap], configFor()));

        expect(outcome).toMatchObject({
            outcome: "refused",
            code: "partlyApplied",
            detail: "defineLabel, addLabel landed; removeLabel did not (writeForbidden: the token was narrowed)",
        });
        expect(github.world.labels).toEqual([TRIAGE_LABEL, READY_LABEL]);
        expect(stateOf(keyOf(swap), 3)).toEqual({ kind: "settled", how: "refused", seq: 3 });
    });
});

// ─── Case 7, 8: the managed comment already there ────────────────────

/**
 * D1, the capability study's first defect: a comment's identity is its ITEM
 * and its PURPOSE, and neither of those is the occasion that provoked it.
 *
 * The shape is prDashboard's: one dashboard comment per pull request, rewritten
 * as the checks report. Two deliveries about the same pull request are two
 * occasions — two effect ids, two journal rows — and exactly one comment.
 */
describe("a second occasion of the same purpose on the same item", () => {
    const LATER = new Date(CAUSE_AT.getTime() + 60 * 60_000);

    it("finds the standing comment and updates it in place", async () => {
        const github = fakeGitHub();
        const first = commentEffect({ body: "2 checks failing" });
        const second = commentEffect({ body: "1 check failing", observedAt: LATER });

        await applierOver(github).applyAll([first], configFor());
        const outcome = one(await applierOver(github).applyAll([second], configFor()));

        expect(second.intent.idempotencyKey).not.toBe(first.intent.idempotencyKey);
        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(callsOf(github, "createComment")).toHaveLength(1);
        expect(appComments(github)).toEqual([
            appComment(1, `${markerOf(second)}\n\n1 check failing`),
        ]);
    });

    it("answers `already` when the second occasion would say the same thing", async () => {
        const github = fakeGitHub();
        const first = commentEffect({ body: "every check passed" });
        const second = commentEffect({ body: "every check passed", observedAt: LATER });

        await applierOver(github).applyAll([first], configFor());
        const outcome = one(await applierOver(github).applyAll([second], configFor()));

        expect(outcome).toMatchObject({ outcome: "already" });
        expect(github.calls).toEqual([`createComment ${markerOf(first)}\n\nevery check passed`]);
        expect(appComments(github)).toHaveLength(1);
    });

    /**
     * The discriminator, and the reason `topic` exists: one purpose that may
     * legitimately stand more than once on an item — a warning per assignee,
     * each on its own clock and so its own occasion — is one comment per
     * topic. Without the topic these two would be one identity, and the
     * second would rewrite the first person's warning with the second's.
     */
    it("keeps one comment per topic when a purpose stands more than once", async () => {
        const github = fakeGitHub();
        const alice = commentEffect({ kind: "warning", topic: "alice", body: "alice, 30 days" });
        const bob = commentEffect({
            kind: "warning",
            topic: "bob",
            body: "bob, 14 days",
            observedAt: LATER,
        });

        await applierOver(github).applyAll([alice], configFor());
        await applierOver(github).applyAll([bob], configFor());

        expect(callsOf(github, "createComment")).toHaveLength(2);
        expect(appComments(github)).toEqual([
            appComment(1, `${markerOf(alice)}\n\nalice, 30 days`),
            appComment(2, `${markerOf(bob)}\n\nbob, 14 days`),
        ]);
    });
});

/** A marker this reader cannot read names no identity, so it recognises no comment as its own (D125). */
describe("a comment whose marker this reader does not read", () => {
    const MARKER =
        '<!-- hiero-automation:{"schemaVersion":2,"capability":"triageQueue","kind":"summary","effect":"0a70e62c14228dbe"} -->';
    const BODY = `${MARKER}\n\nthe summary`;

    it("claims no comment at all, and cannot confirm the one it posts", async () => {
        const github = fakeGitHub({ comments: [appComment(7, BODY)] });
        const approved = commentEffect({ body: "the summary" });
        const effect = {
            ...approved,
            managedComment: { ...approved.managedComment!, marker: MARKER },
        };

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(github.world.comments[0]).toEqual(appComment(7, BODY));
        expect(github.calls).toEqual([`createComment ${BODY}`]);
        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(openSends()).toHaveLength(1);
    });
});

describe("a managed comment this effect may already own", () => {
    it("updates in place when the body differs — D12's one repair", async () => {
        const effect = commentEffect({ body: "the new summary" });
        const github = fakeGitHub({
            comments: [appComment(7, `${markerOf(effect)}\n\nthe old summary`)],
        });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(github.calls).toEqual(["updateComment #7"]);
        expect(github.world.comments[0]!.body).toBe(`${markerOf(effect)}\n\nthe new summary`);
    });

    it("writes nothing at all when the body is already the one it would post", async () => {
        const effect = commentEffect({ body: "the same summary" });
        const github = fakeGitHub({
            comments: [appComment(7, `${markerOf(effect)}\n\nthe same summary`)],
        });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "already" });
        expect(github.calls).toEqual([]);
    });

    /** Case 8: a marker is evidence only under App authorship (D125). */
    it("never claims a comment carrying a copied marker under a person's name", async () => {
        const effect = commentEffect({ body: "the summary" });
        const github = fakeGitHub({
            comments: [copiedComment(9, `${markerOf(effect)}\n\npasted by a person`)],
        });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(github.calls).toEqual([`createComment ${markerOf(effect)}\n\nthe summary`]);
        expect(github.world.comments[0]).toEqual(
            copiedComment(9, `${markerOf(effect)}\n\npasted by a person`),
        );
    });

    it("does not claim another effect's comment, marker and authorship notwithstanding", async () => {
        const mine = commentEffect({ body: "mine" });
        const other = commentEffect({ kind: "warning", body: "another purpose" });
        const github = fakeGitHub({
            comments: [appComment(3, `${markerOf(other)}\n\nanother purpose`)],
        });

        const outcome = one(await applierOver(github).applyAll([mine], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(callsOf(github, "createComment")).toHaveLength(1);
        expect(github.world.comments).toHaveLength(2);
    });

    it("waits rather than creating when its own comment turned up mid-question", async () => {
        const github = fakeGitHub();
        // The list read saw nothing; the confirming read saw it. Creating on
        // that would post the second copy the two reads exist to prevent.
        github.faults.presence = "present";

        const outcome = one(
            await applierOver(github).applyAll([commentEffect({ body: "hi" })], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "writeRetryLater" });
        expect(outcome.detail).toContain("appeared between two reads");
        expect(github.calls).toEqual([]);
    });

    it("asks again for a retry when the comment list could not be read", async () => {
        const github = fakeGitHub();
        github.faults.commentReadFails = true;

        const outcome = one(
            await applierOver(github).applyAll([commentEffect({ body: "hi" })], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "writeRetryLater" });
        expect(callsOf(github, "createComment")).toEqual([]);
    });

    it("will not create while absence is unproven — the duplicate 6.5 measured", async () => {
        const github = fakeGitHub();
        github.faults.presence = "unknown";

        const outcome = one(
            await applierOver(github).applyAll([commentEffect({ body: "hi" })], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "writeRetryLater" });
        expect(callsOf(github, "createComment")).toEqual([]);
    });
});

// ─── A claim and a release the commenter asked for ───────────────────

describe("a claim and a release the commenter asked for", () => {
    const verbsOf = (github: FakeGitHub): string[] =>
        github.calls.map((call) => call.split(" ")[0]!);

    it("assigns, proves it on the list, and only then posts the notice the assign carries", async () => {
        const github = fakeGitHub();
        const effect = askedEffect("assign");

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied", code: null });
        expect(verbsOf(github)).toEqual(["assign", "createComment"]);
        expect(github.world.assignees).toEqual(["sophie"]);
        expect(appComments(github).map(({ body }) => body)).toEqual([
            `${markerOf(effect)}\n\nassign: confirmed to sophie`,
        ]);
    });

    it("never announces an assign GitHub declined while answering 201 (6.16)", async () => {
        const github = fakeGitHub({ unassignable: ["sophie"] });

        const outcome = one(
            await applierOver(github).applyAll([askedEffect("assign")], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(verbsOf(github)).toEqual(["assign"]);
        expect(github.world.assignees).toEqual([]);
        expect(appComments(github)).toEqual([]);
    });

    it("releases one login through the release endpoint, proves it gone, then posts the notice", async () => {
        const github = fakeGitHub({ assignees: ["sophie", "bob"] });
        const effect = askedEffect("unassign");

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied", code: null });
        expect(github.calls[0]).toBe("releaseAssignment sophie");
        expect(verbsOf(github)).toEqual(["releaseAssignment", "createComment"]);
        expect(github.world.assignees).toEqual(["bob"]);
        expect(appComments(github).map(({ body }) => body)).toEqual([
            `${markerOf(effect)}\n\nunassign: confirmed to sophie`,
        ]);
    });

    it("never announces a release the list still shows", async () => {
        const github = fakeGitHub({ assignees: ["sophie"] });
        github.faults.scripted.push({ outcome: "applied" });

        const outcome = one(
            await applierOver(github).applyAll([askedEffect("unassign")], configFor()),
        );

        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(github.world.assignees).toEqual(["sophie"]);
        expect(appComments(github)).toEqual([]);
    });

    it.each(["assign", "unassign"] as const)(
        "sends a %s that carries no notice as the act alone",
        async (operation) => {
            const github = fakeGitHub({ assignees: operation === "unassign" ? ["sophie"] : [] });

            const outcome = one(
                await applierOver(github).applyAll(
                    [askedEffect(operation, "sophie", null)],
                    configFor(),
                ),
            );

            expect(outcome).toMatchObject({ outcome: "applied", code: null });
            expect(callsOf(github, "createComment")).toEqual([]);
        },
    );

    /** An unreadable assignee list proves nothing, so the act is not announced. */
    it.each(["assign", "unassign"] as const)(
        "does not confirm a %s whose read-back could not be made",
        async (operation) => {
            const github = fakeGitHub({ assignees: operation === "unassign" ? ["sophie"] : [] });
            github.faults.assigneeReadFails = true;

            const outcome = one(
                await applierOver(github).applyAll([askedEffect(operation)], configFor()),
            );

            expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
            expect(callsOf(github, "createComment")).toEqual([]);
        },
    );
});

describe("issue conversation moderation", () => {
    it.each([
        ["lockIssue", false, true],
        ["unlockIssue", true, false],
    ] as const)("sends and confirms %s", async (operation, before, after) => {
        const github = fakeGitHub({ locked: before });
        const effect = labelEffect();
        const moderation = {
            ...effect,
            intent: { ...effect.intent, operation, desired: { reason: "triage" } },
        } as unknown as typeof effect;

        const outcome = one(await applierOver(github).applyAll([moderation], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied", code: null });
        expect(github.calls).toEqual([`${operation} `]);
        expect(github.world.locked).toBe(after);
    });

    it.each([
        ["lockIssue", false, "the state GitHub accepted is not the state it holds"],
        ["unlockIssue", true, "the state GitHub accepted is not the state it holds"],
        ["lockIssue", false, "the item cannot be read back"],
        ["unlockIssue", true, "the item cannot be read back"],
    ] as const)("does not confirm a %s from %s when %s", async (operation, before, why) => {
        const github = fakeGitHub({ locked: before });
        if (why === "the item cannot be read back") github.faults.itemReadFailsAfterSend = true;
        else github.faults.scripted = [{ outcome: "applied" }];
        const effect = labelEffect();
        const moderation = {
            ...effect,
            intent: { ...effect.intent, operation, desired: { reason: "triage" } },
        } as unknown as typeof effect;

        const outcome = one(await applierOver(github).applyAll([moderation], configFor()));

        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(outcome.detail).toContain(
            why === "the item cannot be read back" ? "unknown" : "notHeld",
        );
        expect(stateOf(keyOf(moderation), 1)).toMatchObject({ kind: "open", seq: 1 });
    });
});

// ─── A write the endpoint matrix has not confirmed ───────────────────

/**
 * A permission GitHub denied is a fact about the ITEM; an endpoint the platform has
 * no confirmed row for is a fact about the PLATFORM. The send closes as `unsent`,
 * so the run's summary never shows it as a write GitHub refused.
 */
describe("a write no confirmed endpoint carries yet", () => {
    const SAID = "the endpoint matrix confirms no write at PATCH https://api.github.com/nothing";
    const refuses = (github: FakeGitHub): void => {
        github.faults.scripted = [{ outcome: "unsupported", detail: SAID }];
    };

    it("refuses with `writeUnsupported`, closing the send as never sent", async () => {
        const github = fakeGitHub();
        refuses(github);
        const effect = labelEffect({ meaning: "ready" });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({
            outcome: "refused",
            code: "writeUnsupported",
            detail: SAID,
        });
        expect(github.world.labels).toEqual([]);
        expect(store.ledger.factsOf(keyOf(effect))).toMatchObject([
            { kind: "sent", seq: 1, verb: "defineLabel" },
            { kind: "landed", seq: 1, verb: "defineLabel" },
            { kind: "sent", seq: 2, verb: "addLabel" },
            { kind: "unsent", seq: 2, code: "writeUnsupported", detail: SAID },
        ]);
        expect(stateOf(keyOf(effect), 2)).toEqual({ kind: "resumable", nextSeq: 2 });
        expect(openSends()).toEqual([]);
    });
});

// ─── The allowance ───────────────────────────────────────────────────

/**
 * What a firing may still write, and what spends it (D167, D192). The lane
 * belongs to the tick, but the counting is the client's: only it knows whether
 * a call actually left the process.
 *
 * The pass that sends nothing is the one to watch. A gate refusal costs a
 * firing nothing, so a repository the rules refuse item by item cannot starve
 * the one item they would have let through.
 */
describe("the mutation lane a caller hands down", () => {
    const effect = labelEffect({ meaning: "ready" });

    it("spends one write on an effect that applied", async () => {
        const github = fakeGitHub();
        const allowance = spending({ mutations: 3 });

        const outcome = one(await applierOver(github).applyAll([effect], configFor(), allowance));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(allowance.spent()).toEqual({ core: 1, graphql: 0, mutations: 1 });
    });

    it("spends one where GitHub answered that the postcondition already held", async () => {
        const github = fakeGitHub({ labels: [READY_LABEL] });
        github.faults.scripted = [{ outcome: "already" }];
        const allowance = spending({ mutations: 3 });

        const outcome = one(await applierOver(github).applyAll([effect], configFor(), allowance));

        expect(outcome).toMatchObject({ outcome: "already" });
        expect(allowance.spent().mutations).toBe(1);
    });

    it("spends nothing on a refusal, and nothing on a send that never happened", async () => {
        const github = fakeGitHub();
        const allowance = spending({ mutations: 3 });

        const outcome = one(
            await applierOver(github).applyAll([effect], configFor("disabled"), allowance),
        );

        expect(outcome).toMatchObject({ outcome: "refused", code: "modeDisabled" });
        expect(github.calls).toEqual([]);
        expect(allowance.spent().mutations).toBe(0);
    });

    it("spends one where the call was sent and the answer was lost", async () => {
        const github = fakeGitHub();
        github.faults.scripted = [{ outcome: "unknown", detail: "the connection dropped" }];
        const allowance = spending({ mutations: 3 });

        const outcome = one(await applierOver(github).applyAll([effect], configFor(), allowance));

        expect(outcome).toMatchObject({ outcome: "unknown", code: "writeUnknown" });
        expect(allowance.spent().mutations).toBe(1);
    });

    it("refuses an effect at zero, recording nothing", async () => {
        const github = fakeGitHub();
        const allowance = spending({ mutations: 0 });

        const outcome = one(await applierOver(github).applyAll([effect], configFor(), allowance));

        expect(outcome).toEqual({
            effectId: keyOf(effect),
            capability: "triageQueue",
            operation: "applyMappedLabel",
            item: ITEM,
            outcome: "refused",
            code: "sweepWriteCap",
            detail: "this firing's write cap is spent; decided again next sweep",
        });
        expect(github.calls).toEqual([]);
        expect(store.ledger.factsOf(keyOf(effect))).toEqual([]);
    });

    it("refuses an effect when a pool of the allowance is spent, and names it", async () => {
        const github = fakeGitHub();
        const allowance = spending({ mutations: 3 });
        allowance.refusing = "core";

        const outcome = one(await applierOver(github).applyAll([effect], configFor(), allowance));

        expect(outcome).toMatchObject({
            outcome: "refused",
            code: "sweepRequestCap",
            detail: "this window's core allowance is spent; decided again next sweep",
        });
        expect(github.calls).toEqual([]);
        expect(store.ledger.factsOf(keyOf(effect))).toEqual([]);
        expect(allowance.spent().mutations).toBe(0);
    });

    it("does not journal a send when the fresh gate spends the last request", async () => {
        const github = fakeGitHub();
        const allowance = spending({ mutations: 3 });
        const applier = applierOver(github, {
            externals: () => {
                allowance.refusing = "core";
                return Promise.resolve(stubbedExternals());
            },
        });

        const outcome = one(await applier.applyAll([effect], configFor(), allowance));

        expect(outcome).toMatchObject({
            outcome: "refused",
            code: "sweepRequestCap",
            detail: "this window's core allowance is spent; this call was not sent",
        });
        expect(github.calls).toEqual([]);
        expect(store.ledger.factsOf(keyOf(effect))).toEqual([]);
    });

    /** Two calls each, and the define is a read: the first spends one write and leaves one. */
    it("holds back whole the effect the cap cannot carry to its last call", async () => {
        const github = fakeGitHub();
        const second = labelEffect({ meaning: "ready", item: PULL });
        const allowance = spending({ mutations: 2 });

        const outcomes = await applierOver(github).applyAll(
            [effect, second],
            configFor(),
            allowance,
        );

        expect(outcomes.map((outcome) => [outcome.outcome, outcome.code, outcome.detail])).toEqual([
            ["applied", null, null],
            [
                "refused",
                "sweepWriteCap",
                "this firing's write cap leaves 1 of the 2 writes this act takes; decided again next sweep",
            ],
        ]);
        expect(github.calls).toEqual([`addLabel ${READY_LABEL}`]);
        expect(store.ledger.factsOf(keyOf(second))).toEqual([]);
    });

    it("sends every call of a plan the lane has no cap on", async () => {
        const github = fakeGitHub({ labels: [TRIAGE_LABEL] });
        const swap = labelEffect({ meaning: "ready", displacing: "awaitingTriage" });

        const outcome = one(await applierOver(github).applyAll([swap], configFor(), spending()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(github.world.labels).toEqual([READY_LABEL]);
    });

    /** The cap is asked before the gate, so an effect held back costs no read. */
    it("holds an effect back before it reads the item", async () => {
        const github = fakeGitHub();
        github.faults.itemReadThrows = true;

        const outcome = one(
            await applierOver(github).applyAll([effect], configFor(), spending({ mutations: 1 })),
        );

        expect(outcome).toMatchObject({ outcome: "refused", code: "sweepWriteCap" });
    });

    it("answers `already` for an effect this run sent, whatever the cap still holds", async () => {
        const github = fakeGitHub();
        const applier = applierOver(github);
        const allowance = spending({ mutations: 2 });

        await applier.applyAll([effect], configFor(), allowance);
        const again = one(await applier.applyAll([effect], configFor(), allowance));

        expect(again).toMatchObject({ outcome: "already", code: null });
    });

    /** A pool the first call's own reads spent: the next call is not sent, and the outcome says what landed. */
    it("stops a plan at the call a spent pool reaches, and says what landed", async () => {
        const github = fakeGitHub({ labels: [TRIAGE_LABEL] });
        const swap = labelEffect({ meaning: "ready", displacing: "awaitingTriage" });
        const allowance = spending();
        const addLabel = github.writer.addLabel;
        Object.assign(github.writer, {
            addLabel: async (...args: Parameters<typeof addLabel>) => {
                const result = await addLabel(...args);
                allowance.refusing = "core";
                return result;
            },
        });

        const outcome = one(await applierOver(github).applyAll([swap], configFor(), allowance));

        expect(outcome).toMatchObject({
            outcome: "refused",
            code: "partlyApplied",
            detail: "defineLabel, addLabel landed; removeLabel did not (sweepRequestCap: this window's core allowance is spent; this call was not sent)",
        });
        expect(github.calls).toEqual([`addLabel ${READY_LABEL}`]);
        expect(store.ledger.factsOf(keyOf(swap)).map(({ kind, verb }) => [kind, verb])).toEqual([
            ["sent", "defineLabel"],
            ["landed", "defineLabel"],
            ["sent", "addLabel"],
            ["landed", "addLabel"],
        ]);
    });
});

/**
 * The moment a promise becomes a record (architecture.md §5): the applier writes the
 * warning down only once GitHub says the comment is there, so a warning that
 * never posted authorizes nothing — because nothing recorded it.
 */
describe("a warning effect's comment, once it lands", () => {
    it("records the ACT's authority, dated at the moment the comment appeared", async () => {
        const github = fakeGitHub();
        const effect = warningEffect();

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied", operation: "postManagedComment" });
        // Keyed by the ACT, not by the comment that published it.
        expect(store.ledger.warningFor(effect.intent.idempotencyKey)).toBeNull();
        expect(store.ledger.warningFor(ACT_EFFECT_ID)).toEqual({
            effectId: ACT_EFFECT_ID,
            warnedAt: BASE.toISOString(),
            gracePeriodHours: 7 * 24,
            earliestActionAt: new Date(BASE.getTime() + 7 * 24 * 60 * 60_000).toISOString(),
            cancelledBy: "a commit or a /working comment",
            reversesWith: "re-assign / reopen",
            actionClass: "clockTriggeredDestructive",
            capability: "triageQueue",
            causeObservedAt: "2026-09-02T09:00:00.000Z",
            cause: "issue opened",
            item: "hiero-hackers/sdk-automations#164",
            change: "release alice",
        });
    });

    /**
     * A pass that finds the comment already there is still a warning that
     * stands, so the record is written on `already` too — and one fact either
     * way, because the promise is one promise (D162).
     */
    it("records on `already` as well, and keeps one fact", async () => {
        const effect = warningEffect();
        const github = fakeGitHub({
            comments: [appComment(7, `${markerOf(effect)}\n\n${WARNING_BODY}`)],
        });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "already" });
        expect(github.calls).toEqual([]);
        expect(store.ledger.warningFor(ACT_EFFECT_ID)).toMatchObject({
            warnedAt: BASE.toISOString(),
        });
        expect(store.ledger.factsOf(ACT_EFFECT_ID)).toMatchObject([{ kind: "warned", seq: 0 }]);
    });

    /** An effect that records nothing writes nothing — every other effect. */
    it("writes no warning for an effect that carries none", async () => {
        const github = fakeGitHub();
        const effect = commentEffect({ kind: "warning" });

        await applierOver(github).applyAll([effect], configFor());

        expect(store.ledger.warningFor(effect.intent.idempotencyKey)).toBeNull();
        expect(store.ledger.warningFor(ACT_EFFECT_ID)).toBeNull();
    });

    /** A refused send is not a promise, so there is nothing to remember. */
    it("records nothing when the comment never posted", async () => {
        const github = fakeGitHub();
        github.faults.scripted = [{ outcome: "forbidden", detail: "no" }];

        const outcome = one(await applierOver(github).applyAll([warningEffect()], configFor()));

        expect(outcome).toMatchObject({ outcome: "refused", code: "writeForbidden" });
        expect(store.ledger.warningFor(ACT_EFFECT_ID)).toBeNull();
    });
});

/**
 * The apply-time re-gate takes the gate the decision took (architecture.md §5), so an
 * approval to release is permission to release NOW: the record is read again
 * here, and a grace still running refuses the act however long ago it was
 * approved.
 */
/**
 * The mode arm of the re-gate. A pull request's mode is native state, so it is
 * claimed on its own and re-read here — and a close whose reason was a mode
 * gets exactly the treatment a close whose reason was a label gets: refused
 * under `preconditionStale` when the evidence moved.
 */
describe("a close that claimed a native pull-request mode", () => {
    const DAY = 24 * 60 * 60_000;
    const later = (days: number) => new Date(BASE.getTime() + days * DAY);

    /** The installation that may actually close a pull request. */
    const granted: EffectExternalsSource = () =>
        stubbedExternals({ installationGrants: ["issues:write", "pull_requests:write"] });

    /**
     * The record the close's own warning comment would have written, snapshot
     * and all — taken from the ONE builder, so a change to what a close is
     * called cannot leave this row silently unmatched.
     */
    const recordWarning = (mode: "draft" | "changesRequested"): void => {
        const request = writeRequestFor(closeEffect(mode).intent);
        warn(CLOSE_EFFECT_ID, PULL, {
            warnedAt: BASE.toISOString(),
            gracePeriodHours: 7 * 24,
            earliestActionAt: later(7).toISOString(),
            cancelledBy: "a commit or a /working comment",
            reversesWith: "re-assign / reopen",
            actionClass: request.actionClass,
            capability: request.capability,
            causeObservedAt: request.causeObservedAt.toISOString(),
            cause: request.cause,
            item: request.target.item,
            change: request.target.change,
        });
    };

    const applyAt = async (github: FakeGitHub, effect: Effect) =>
        one(
            await applierOver(github, { clock: () => later(8), externals: granted }).applyAll(
                [effect],
                configFor(),
            ),
        );

    it("closes while the mode it claimed still holds, then posts its notice", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true });

        const outcome = await applyAt(github, closeEffect("draft"));

        expect(outcome).toMatchObject({ outcome: "applied", code: null });
        expect(github.calls[0]).toBe(`closePullRequest #${String(PULL.number)}`);
        expect(github.world.closed).toBe(true);
        // The notice claims a close that landed: the plan stops at the first
        // refusal, so it is sent second or not at all.
        expect(appComments(github)).toHaveLength(1);
    });

    it("refuses `preconditionStale` when the pull request was marked ready for review", async () => {
        recordWarning("draft");
        // Between the warning and here: the author pressed Ready for review.
        const github = fakeGitHub({ draft: false });

        const outcome = await applyAt(github, closeEffect("draft"));

        expect(outcome).toMatchObject({ outcome: "refused", code: "preconditionStale" });
        expect(github.calls).toEqual([]);
    });

    it("closes while the change request still stands", async () => {
        recordWarning("changesRequested");
        const github = fakeGitHub({ changesRequested: true });

        const outcome = await applyAt(github, closeEffect("changesRequested"));

        expect(outcome).toMatchObject({ outcome: "applied", code: null });
        expect(github.world.closed).toBe(true);
    });

    /** The read-back is the state, so a close GitHub accepted and did not make is not done. */
    it("answers `postconditionUnconfirmed` when the pull request is still open", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true });
        github.faults.scripted = [{ outcome: "applied" }];

        const outcome = await applyAt(github, closeEffect("draft"));

        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(outcome.detail).toContain("notHeld");
        expect(appComments(github)).toEqual([]);
    });

    /** An unreadable pull request proves nothing about the close, so the row stays open. */
    it("asks again when the close's read-back could not be made", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true });
        github.faults.itemReadFailsAfterSend = true;

        const outcome = await applyAt(github, closeEffect("draft"));

        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(outcome.detail).toContain("unknown");
        expect(github.world.closed).toBe(true);
        expect(appComments(github)).toEqual([]);
    });

    it("refuses `preconditionStale` when a later review lifted the request", async () => {
        recordWarning("changesRequested");
        const github = fakeGitHub({ changesRequested: false });

        const outcome = await applyAt(github, closeEffect("changesRequested"));

        expect(outcome).toMatchObject({ outcome: "refused", code: "preconditionStale" });
        expect(github.calls).toEqual([]);
    });

    /**
     * The cancellation the mode reasons share with every other clock-triggered
     * act: a push during the grace stops it. The mode is untouched by a
     * commit, so this row reaches `activityCancelled` rather than stopping one
     * gate earlier at the mode.
     */
    it("cancels on a push after the warning, with the mode still holding", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true });

        const outcome = await applyAt(github, closeEffect("draft", later(3)));

        expect(outcome).toMatchObject({ outcome: "refused", code: "activityCancelled" });
        expect(github.calls).toEqual([]);
    });

    it("cancels when a push happened after the decision was made", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true, activityAt: later(3) });

        const outcome = await applyAt(github, closeEffect("draft"));

        expect(outcome).toMatchObject({ outcome: "refused", code: "activityCancelled" });
        expect(github.calls).toEqual([]);
    });

    it("cancels on a push GitHub dates to the warning's own second", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true, activityAt: BASE });

        const outcome = await applyAt(github, closeEffect("draft"));

        expect(outcome).toMatchObject({ outcome: "refused", code: "activityCancelled" });
        expect(github.calls).toEqual([]);
    });

    it("uses newer live activity when the decision also saw activity", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true, activityAt: later(3) });

        const outcome = await applyAt(github, closeEffect("draft", later(2)));

        expect(outcome).toMatchObject({ outcome: "refused", code: "activityCancelled" });
        expect(github.calls).toEqual([]);
    });

    it("asks again when current pull-request activity cannot be read", async () => {
        recordWarning("draft");
        const github = fakeGitHub({ draft: true });
        github.faults.activityReadFails = true;

        const outcome = await applyAt(github, closeEffect("draft"));

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "itemUnreadable" });
        expect(outcome.detail).toContain("activity could not be read");
        expect(github.calls).toEqual([]);
    });

    it("asks again rather than closing on a mode it could not read", async () => {
        recordWarning("changesRequested");
        const github = fakeGitHub({ changesRequested: true });
        github.faults.reviewReadFails = true;

        const outcome = await applyAt(github, closeEffect("changesRequested"));

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "itemUnreadable" });
        expect(outcome.detail).toContain("the pull request's mode could not be read");
        expect(github.calls).toEqual([]);
    });
});

describe("a graced act at the apply-time re-gate", () => {
    /** A day, and the two instants these rows read the promise from. */
    const DAY = 24 * 60 * 60_000;
    const later = (days: number) => new Date(BASE.getTime() + days * DAY);

    /**
     * The record the warning comment would have written. `BASE` is after the
     * intent's own causal observation, which is what the gate requires of any
     * warning: one that predates its observation is not a promise about it.
     */
    const recordWarning = (): void => {
        warn(ACT_EFFECT_ID, ITEM, {
            warnedAt: BASE.toISOString(),
            gracePeriodHours: 7 * 24,
            earliestActionAt: later(7).toISOString(),
            cancelledBy: "a commit or a /working comment",
            reversesWith: "re-assign / reopen",
            actionClass: "clockTriggeredDestructive",
            capability: "triageQueue",
            causeObservedAt: "2026-09-02T09:00:00.000Z",
            cause: "issue opened",
            item: "hiero-hackers/sdk-automations#164",
            change: "release alice",
        });
    };

    const applyAt = async (at: Date, effect = releaseEffect(), github = fakeGitHub()) => ({
        github,
        outcome: one(
            await applierOver(github, { clock: () => at }).applyAll([effect], configFor()),
        ),
    });

    it("refuses with `noWarning` when the record is gone by the time it applies", async () => {
        const { outcome, github } = await applyAt(later(8));

        expect(outcome).toMatchObject({ outcome: "refused", code: "noWarning" });
        expect(github.calls).toEqual([]);
    });

    it("refuses with `graceRunning` while the promise still has time left", async () => {
        recordWarning();

        const { outcome, github } = await applyAt(later(2));

        expect(outcome).toMatchObject({ outcome: "refused", code: "graceRunning" });
        expect(github.calls).toEqual([]);
    });

    /**
     * The general gate would have refused this `wrongEntryPoint` — a defect
     * code — rather than letting the send answer. Past the destructive gates
     * the plan runs whole: the release, proved by the assignee read, and then
     * the notice that says what the App did (architecture.md §5).
     */
    it("releases the assignment once the grace has run, then posts its notice", async () => {
        recordWarning();

        const { outcome, github } = await applyAt(
            later(8),
            releaseEffect(),
            fakeGitHub({ assignees: ["alice", "bob"] }),
        );

        expect(outcome).toMatchObject({ outcome: "applied", code: null });
        expect(github.calls[0]).toBe("releaseAssignment alice");
        // One named login, and the other assignee left where they were (D63).
        expect(github.world.assignees).toEqual(["bob"]);
        expect(appComments(github)).toHaveLength(1);
    });

    it("holds a two-call act back whole when the cap has one write left", async () => {
        recordWarning();
        const github = fakeGitHub({ assignees: ["alice"] });
        const applier = applierOver(github, { clock: () => later(8) });

        const held = one(
            await applier.applyAll([releaseEffect()], configFor(), spending({ mutations: 1 })),
        );

        expect(held).toMatchObject({ outcome: "refused", code: "sweepWriteCap" });
        expect(github.calls).toEqual([]);
        expect(github.world.assignees).toEqual(["alice"]);

        const whole = one(
            await applier.applyAll([releaseEffect()], configFor(), spending({ mutations: 2 })),
        );

        expect(whole).toMatchObject({ outcome: "applied", code: null });
        expect(github.world.assignees).toEqual([]);
        expect(appComments(github)).toHaveLength(1);
    });

    /** The release landed and its notice could not be posted: the outcome says so (D265). */
    it("says a release landed without its notice when the thread cannot be read", async () => {
        recordWarning();
        const github = fakeGitHub({ assignees: ["alice"] });
        github.faults.commentReadFails = true;

        const { outcome } = await applyAt(later(8), releaseEffect(), github);

        expect(outcome).toMatchObject({
            outcome: "retryLater",
            code: "partlyApplied",
            detail: "releaseAssignment landed; postComment did not (writeRetryLater: the comment read-back failed: GitHub refused the read)",
        });
        expect(github.world.assignees).toEqual([]);
        expect(appComments(github)).toEqual([]);
    });

    /** An unreadable assignee list proves nothing, so the row stays open. */
    it("asks again when the release's read-back could not be made", async () => {
        recordWarning();
        const unreadable = fakeGitHub({ assignees: ["alice"] });
        unreadable.faults.assigneeReadFails = true;

        const { outcome, github } = await applyAt(later(8), releaseEffect(), unreadable);

        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(outcome.detail).toContain("unknown");
        expect(appComments(github)).toEqual([]);
    });

    /** The read-back is the list, so a release GitHub accepted and did not make is not done. */
    it("answers `postconditionUnconfirmed` when the login is still assigned", async () => {
        recordWarning();
        const unmoved = fakeGitHub({ assignees: ["alice"] });
        unmoved.faults.scripted = [{ outcome: "applied" }];

        const { outcome, github } = await applyAt(later(8), releaseEffect(), unmoved);

        expect(outcome).toMatchObject({ outcome: "unknown", code: "postconditionUnconfirmed" });
        expect(outcome.detail).toContain("notHeld");
        expect(github.world.assignees).toEqual(["alice"]);
        expect(appComments(github)).toEqual([]);
    });

    it("refuses when the person acted after they were warned", async () => {
        recordWarning();
        const effect = releaseEffect();
        const active = {
            ...effect,
            intent: {
                ...effect.intent,
                grace: { ...effect.intent.grace!, activityAt: later(3) },
            },
        } as typeof effect;

        const { outcome, github } = await applyAt(later(8), active);

        expect(outcome).toMatchObject({ outcome: "refused", code: "activityCancelled" });
        expect(github.calls).toEqual([]);
    });

    it("refuses when the person said /working after the decision read the item", async () => {
        recordWarning();
        const github = fakeGitHub({ assignees: ["alice"], activityAt: later(3) });

        const { outcome } = await applyAt(later(8), releaseEffect(), github);

        expect(outcome).toMatchObject({ outcome: "refused", code: "activityCancelled" });
        expect(github.activityReads).toEqual(["alice"]);
        expect(github.calls).toEqual([]);
    });

    it("still releases when the person's last /working came before the warning", async () => {
        recordWarning();
        const github = fakeGitHub({ assignees: ["alice"], activityAt: later(-1) });

        const { outcome } = await applyAt(later(8), releaseEffect(), github);

        expect(outcome).toMatchObject({ outcome: "applied", code: null });
        expect(github.calls[0]).toBe("releaseAssignment alice");
    });

    it("asks again when the person's current activity cannot be read", async () => {
        recordWarning();
        const github = fakeGitHub({ assignees: ["alice"] });
        github.faults.activityReadFails = true;

        const { outcome } = await applyAt(later(8), releaseEffect(), github);

        expect(outcome).toMatchObject({ outcome: "retryLater", code: "itemUnreadable" });
        expect(github.calls).toEqual([]);
    });
});

/** A close GitHub forbade ends the plan: the notice is never posted, in that pass or a later one. */
describe("a close GitHub forbade", () => {
    const DAY = 24 * 60 * 60_000;
    const later = (days: number) => new Date(BASE.getTime() + days * DAY);

    /** The installation that may actually close a pull request. */
    const granted: EffectExternalsSource = () =>
        stubbedExternals({ installationGrants: ["issues:write", "pull_requests:write"] });

    /** The close's own warning, so the destructive gate is not what refuses below. */
    const warnTheClose = (): void => {
        const request = writeRequestFor(closeEffect("draft").intent);
        warn(CLOSE_EFFECT_ID, PULL, {
            warnedAt: BASE.toISOString(),
            gracePeriodHours: 7 * 24,
            earliestActionAt: later(7).toISOString(),
            cancelledBy: "a commit or a /working comment",
            reversesWith: "re-assign / reopen",
            actionClass: request.actionClass,
            capability: request.capability,
            causeObservedAt: request.causeObservedAt.toISOString(),
            cause: request.cause,
            item: request.target.item,
            change: request.target.change,
        });
    };

    const closing = (github: FakeGitHub): Applier =>
        applierOver(github, { clock: () => later(8), externals: granted });

    it("answers `already` after a close GitHub forbade, and posts no notice", async () => {
        warnTheClose();
        const github = fakeGitHub({ draft: true });
        github.faults.scripted = [{ outcome: "forbidden", detail: "denied" }];

        const first = one(await closing(github).applyAll([closeEffect("draft")], configFor()));
        const second = one(await closing(github).applyAll([closeEffect("draft")], configFor()));

        expect(first).toMatchObject({ outcome: "refused", code: "writeForbidden" });
        expect(second).toEqual({
            effectId: CLOSE_EFFECT_ID,
            capability: "triageQueue",
            operation: "closePullRequest",
            item: PULL,
            outcome: "already",
            code: null,
            detail: "this run already sent this effect; nothing more is sent",
        });
        expect(callsOf(github, "createComment")).toEqual([]);
        expect(stateOf(CLOSE_EFFECT_ID, 2)).toEqual({
            kind: "settled",
            how: "refused",
            seq: 1,
        });
    });
});

describe("the comments one item may receive in a day", () => {
    const dated = (id: number, hoursAgo: number): CommentFact => ({
        ...appComment(
            id,
            `<!-- hiero-automation:{"schemaVersion":2,"capability":"other","kind":"notice","subject":"${String(id).padStart(16, "0")}"} -->\n\nearlier`,
        ),
        createdAt: new Date(BASE.getTime() - hoursAgo * 60 * 60_000).toISOString(),
    });

    it("refuses a fourth creation inside the day, and sends nothing", async () => {
        const effect = commentEffect({ body: "one more" });
        const github = fakeGitHub({ comments: [dated(1, 1), dated(2, 5), dated(3, 20)] });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "refused", code: "commentBudget" });
        expect(github.calls).toEqual([]);
        expect(store.ledger.factsOf(keyOf(effect))).toEqual([]);
    });

    it("counts a marked comment under another name, so a misread identity cannot post without bound", async () => {
        const effect = commentEffect({ body: "one more" });
        const others = [dated(1, 1), dated(2, 5), dated(3, 20)].map((comment) => ({
            ...comment,
            authoredByApp: false,
        }));
        const github = fakeGitHub({ comments: others });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "refused", code: "commentBudget" });
        expect(github.calls).toEqual([]);
    });

    it("counts a marker it cannot read, so a defect in the marker cannot post without bound", async () => {
        const effect = commentEffect({ body: "one more" });
        const unreadable = [dated(1, 1), dated(2, 5), dated(3, 20)].map((comment) => ({
            ...comment,
            body: '<!-- hiero-automation:{"schemaVersion":3} -->\n\nearlier',
            authoredByApp: false,
        }));
        const github = fakeGitHub({ comments: unreadable });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "refused", code: "commentBudget" });
        expect(github.calls).toEqual([]);
    });

    it("counts no other workflow's comment under the login it shares", async () => {
        const effect = commentEffect({ body: "one more" });
        const foreign = [dated(1, 1), dated(2, 5), dated(3, 20)].map((comment) => ({
            ...comment,
            body: "<!-- dashboard-preview-comment -->\n\npreview",
        }));
        const github = fakeGitHub({ comments: foreign });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(github.calls).toEqual([`createComment ${markerOf(effect)}\n\none more`]);
    });

    it("creates once the oldest of the three has left the day", async () => {
        const effect = commentEffect({ body: "one more" });
        const github = fakeGitHub({ comments: [dated(1, 1), dated(2, 5), dated(3, 25)] });

        const outcome = one(await applierOver(github).applyAll([effect], configFor()));

        expect(outcome).toMatchObject({ outcome: "applied" });
        expect(github.calls).toEqual([`createComment ${markerOf(effect)}\n\none more`]);
    });

    it("rewrites a standing comment whatever the day's count", async () => {
        const effect = commentEffect({ body: "the new summary" });
        const standing = appComment(9, `${markerOf(effect)}\n\nthe old summary`);
        const github = fakeGitHub({
            comments: [dated(1, 1), dated(2, 2), dated(3, 3), standing],
        });

        expect(one(await applierOver(github).applyAll([effect], configFor()))).toMatchObject({
            outcome: "applied",
        });
        expect(github.calls).toEqual(["updateComment #9"]);
    });

    it("counts no comment GitHub did not date", async () => {
        const github = fakeGitHub({
            comments: [1, 2, 3].map((id) => appComment(id, dated(id, 1).body)),
        });

        const created = one(
            await applierOver(github).applyAll([commentEffect({ body: "x" })], configFor()),
        );

        expect(created).toMatchObject({ outcome: "applied" });
    });
});
