/**
 * The warning an act carries in the ledger: one `warned` fact per act, appended
 * when that act's warning comment lands and read back when the act next asks
 * (architecture.md §5).
 *
 * The fact is written here by hand rather than through the applier, because what
 * these rows depend on is the PAYLOAD — the snapshot the destructive gate matches
 * against the request it is asked about, and which binds from the first write
 * (D162). The fold over an effect's facts is `fold.test.ts`'s.
 */

import { describe, expect, it } from "vitest";
import { Store } from "../../src/store/store.ts";
import type { Fact, StoredWarning } from "../../src/store/index.ts";

const ACT =
    '["inactivity","o","r","issue","40","releaseAssignment","assignmentWentStale","2026-08-01T00:00:00.000Z"]';

const snapshot = (over: Partial<StoredWarning> = {}): Omit<StoredWarning, "effectId"> => ({
    warnedAt: "2026-09-01T00:00:00.000Z",
    gracePeriodHours: 7 * 24,
    earliestActionAt: "2026-09-08T00:00:00.000Z",
    cancelledBy: "a commit or a /working comment",
    reversesWith: "re-assign / reopen",
    actionClass: "clockTriggeredDestructive",
    capability: "inactivity",
    causeObservedAt: "2026-08-01T00:00:00.000Z",
    cause: "assignmentWentStale",
    item: "o/r#40",
    change: "release alice",
    ...over,
});

/** The fact the applier appends when a warning comment lands: seq 0, the snapshot as bytes. */
const warned = (over: Partial<Fact> = {}): Fact => ({
    effectId: ACT,
    seq: 0,
    kind: "warned",
    at: "2026-09-01T00:00:00.000Z",
    revision: "rev-1",
    capability: "inactivity",
    repository: { owner: "o", repo: "r" },
    item: { kind: "issue", number: 40 },
    verb: null,
    login: null,
    code: null,
    detail: null,
    payload: JSON.stringify(snapshot()),
    ...over,
});

describe("the warning a landed comment records", () => {
    it("reads back every field, and answers null for an act nobody warned", () => {
        const store = new Store();

        expect(store.ledger.warningFor(ACT)).toBeNull();
        store.ledger.record(warned());

        // Every field, because the six snapshot fields are what stop a
        // warning authorizing some other capability, item or change (D60):
        // a field silently dropped here would widen that authority.
        expect(store.ledger.warningFor(ACT)).toEqual({ ...snapshot(), effectId: ACT });
        expect(store.ledger.warningFor("some other effect")).toBeNull();
    });

    /** D162: the date the person was told is the date that binds, so a re-record adds nothing. */
    it("keeps one fact per act, and the FIRST promise on it", () => {
        const store = new Store();

        store.ledger.record(warned());
        store.ledger.record(
            warned({
                at: "2026-09-05T00:00:00.000Z",
                payload: JSON.stringify(
                    snapshot({
                        warnedAt: "2026-09-05T00:00:00.000Z",
                        earliestActionAt: "2026-09-12T00:00:00.000Z",
                    }),
                ),
            }),
        );

        expect(store.ledger.warningFor(ACT)).toMatchObject({
            warnedAt: "2026-09-01T00:00:00.000Z",
            earliestActionAt: "2026-09-08T00:00:00.000Z",
        });
        expect(store.ledger.factsOf(ACT)).toHaveLength(1);
    });

    it("refuses a fact whose instant or key it could not order or find", () => {
        const store = new Store();

        expect(() => store.ledger.record(warned({ at: "yesterday" }))).toThrow(/at/);
        expect(() => store.ledger.record(warned({ effectId: "  " }))).toThrow(/effectId/);
        expect(store.ledger.warningFor(ACT)).toBeNull();
    });

    /** Bytes nobody can read are no promise: the gate is never handed half a snapshot. */
    it("answers null for a payload that is not an object", () => {
        const store = new Store();

        store.ledger.record(warned({ payload: "not a snapshot" }));
        expect(store.ledger.warningFor(ACT)).toBeNull();

        store.ledger.record(warned({ effectId: "listed", payload: "[]" }));
        expect(store.ledger.warningFor("listed")).toBeNull();
    });
});
