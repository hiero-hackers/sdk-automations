/**
 * The ledger's own rules: what a fact reads back as, what an item's landed
 * writes are, which rows are one item's, and which warning binds.
 * The fold those reads feed is `fold.test.ts`'s.
 */

import { describe, expect, it } from "vitest";
import type { ItemRef, RepositoryRef } from "@hiero-hackers/automation-core";
import type { Decision, Fact, FactKind, StoredWarning } from "../../src/store/index.js";
import { Store } from "../../src/store/store.js";

const ITEM: ItemRef = { kind: "issue", number: 40 };
const OTHER: ItemRef = { kind: "pullRequest", number: 41 };
const REPOSITORY: RepositoryRef = { owner: "o", repo: "r" };
/** The same item number in another repository (D169). */
const ELSEWHERE: RepositoryRef = { owner: "o", repo: "other" };
const AT = "2026-09-12T09:00:00.000Z";

const fact = (over: Partial<Fact> = {}): Fact => ({
    effectId: "effect-a",
    seq: 1,
    kind: "sent",
    at: AT,
    revision: "revision-1",
    capability: "inactivity",
    repository: REPOSITORY,
    item: ITEM,
    verb: "postComment",
    login: null,
    code: null,
    detail: null,
    payload: '{"verb":"postComment"}',
    ...over,
});

const closed = (kind: FactKind, at: string, over: Partial<Fact> = {}): Fact =>
    fact({ kind, at, payload: null, ...over });

const snapshot: Omit<StoredWarning, "effectId"> = {
    warnedAt: AT,
    gracePeriodHours: 7 * 24,
    earliestActionAt: "2026-09-19T09:00:00.000Z",
    cancelledBy: "a commit or a /working comment",
    reversesWith: "re-assign / reopen",
    actionClass: "clockTriggeredDestructive",
    capability: "inactivity",
    causeObservedAt: "2026-08-01T00:00:00.000Z",
    cause: "assignmentWentStale",
    item: "o/r#40",
    change: "release alice",
};

const decision = (over: Partial<Decision> = {}): Decision => ({
    passId: "pass-1",
    source: "webhook",
    sourceId: "00000000-0000-0000-0000-000000000001",
    at: AT,
    repository: REPOSITORY,
    item: ITEM,
    capability: "inactivity",
    verdict: "apply",
    code: null,
    detail: null,
    effectId: "effect-a",
    ...over,
});

describe("the facts an effect accumulates", () => {
    it("reads back every field, in the order appended, and folds them", () => {
        const store = new Store();
        const landed = closed("landed", "2026-09-12T09:00:01.000Z", { code: null });

        store.ledger.record(fact());
        store.ledger.record(landed);

        expect(store.ledger.factsOf("effect-a")).toEqual([fact(), landed]);
        expect(store.ledger.factsOf("effect-b")).toEqual([]);
        expect(store.ledger.stateOf("effect-a", 1)).toEqual({
            kind: "settled",
            how: "landed",
            seq: 1,
        });
        expect(store.ledger.stateOf("effect-b", 1)).toEqual({ kind: "neverStarted" });
    });

    it("refuses a fact whose instant or key it could not order or find", () => {
        const store = new Store();

        expect(() => store.ledger.record(fact({ at: "yesterday" }))).toThrow(/at/);
        expect(() => store.ledger.record(fact({ effectId: "  " }))).toThrow(/effectId/);
        expect(store.ledger.factsOf("effect-a")).toEqual([]);
    });
});

describe("the rows that are one item's", () => {
    /** One field of the item's address differs in each, and nothing else. */
    const NEAR_MISSES: readonly (readonly [string, RepositoryRef, ItemRef])[] = [
        ["another owner", { owner: "x", repo: "r" }, ITEM],
        ["another repository", ELSEWHERE, ITEM],
        ["the other kind", REPOSITORY, { kind: "pullRequest", number: 40 }],
        ["another number", REPOSITORY, { kind: "issue", number: 99 }],
    ];

    it.each(NEAR_MISSES)(
        "are not %s's at the same address otherwise",
        (_what, repository, item) => {
            const store = new Store();
            store.ledger.record(closed("landed", AT));
            store.ledger.decide(decision());

            expect(store.ledger.effectsOn(repository, item)).toEqual([]);
            expect(store.ledger.landedOn(repository, item)).toEqual([]);
            expect(store.ledger.decisionsOn(repository, item)).toEqual([]);
        },
    );
});

describe("the writes the platform made on one item", () => {
    it("returns the item's landed facts by time, and nothing else's", () => {
        const store = new Store();

        store.ledger.record(fact());
        store.ledger.record(
            closed("landed", "2026-09-12T09:00:01.000Z", { verb: "releaseAssignment", login: "a" }),
        );
        store.ledger.record(fact({ effectId: "effect-b", item: OTHER }));
        store.ledger.record(
            closed("landed", "2026-09-12T09:00:02.000Z", { effectId: "effect-b", item: OTHER }),
        );
        store.ledger.record(
            closed("refused", "2026-09-12T09:00:03.000Z", { effectId: "effect-c" }),
        );

        expect(store.ledger.landedOn(REPOSITORY, ITEM)).toEqual([
            { verb: "releaseAssignment", login: "a", at: "2026-09-12T09:00:01.000Z" },
        ]);
        expect(store.ledger.landedOn(REPOSITORY, OTHER)).toEqual([
            { verb: "postComment", login: null, at: "2026-09-12T09:00:02.000Z" },
        ]);
        expect(store.ledger.landedOn(REPOSITORY, { kind: "issue", number: 99 })).toEqual([]);
    });

    it("orders them by their instants, and by arrival within one instant", () => {
        const store = new Store();
        const landed = (at: string, verb: string): Fact => closed("landed", at, { verb });

        store.ledger.record(landed("2026-09-12T09:00:02.000Z", "third"));
        store.ledger.record(landed("2026-09-12T09:00:01.000Z", "first"));
        store.ledger.record(landed("2026-09-12T09:00:01.000Z", "second"));

        expect(store.ledger.landedOn(REPOSITORY, ITEM).map(({ verb }) => verb)).toEqual([
            "first",
            "second",
            "third",
        ]);
    });

    /** D169: two repositories number their items in one sequence each. */
    it("returns nothing another repository's, at the same item number", () => {
        const store = new Store();

        store.ledger.record(fact());
        store.ledger.record(closed("landed", "2026-09-12T09:00:01.000Z"));
        store.ledger.record(fact({ effectId: "effect-elsewhere", repository: ELSEWHERE }));
        store.ledger.record(
            closed("landed", "2026-09-12T09:00:02.000Z", {
                effectId: "effect-elsewhere",
                repository: ELSEWHERE,
                verb: "addLabel",
            }),
        );

        expect(store.ledger.landedOn(REPOSITORY, ITEM)).toEqual([
            { verb: "postComment", login: null, at: "2026-09-12T09:00:01.000Z" },
        ]);
        expect(store.ledger.landedOn(ELSEWHERE, ITEM)).toEqual([
            { verb: "addLabel", login: null, at: "2026-09-12T09:00:02.000Z" },
        ]);
    });
});

describe("the effects with a fact on one item", () => {
    it("names each effect once, oldest first, and nothing another item's", () => {
        const store = new Store();

        store.ledger.record(fact({ effectId: "effect-b" }));
        store.ledger.record(closed("landed", "2026-09-12T09:00:01.000Z", { effectId: "effect-b" }));
        store.ledger.record(fact({ effectId: "effect-a", at: "2026-09-12T09:00:02.000Z" }));
        store.ledger.record(fact({ effectId: "effect-c", item: OTHER }));

        expect(store.ledger.effectsOn(REPOSITORY, ITEM)).toEqual(["effect-b", "effect-a"]);
        expect(store.ledger.effectsOn(REPOSITORY, OTHER)).toEqual(["effect-c"]);
        expect(store.ledger.effectsOn(REPOSITORY, { kind: "issue", number: 99 })).toEqual([]);
    });

    /** D169: two repositories number their items in one sequence each. */
    it("names nothing another repository's, at the same item number", () => {
        const store = new Store();

        store.ledger.record(fact());
        store.ledger.record(fact({ effectId: "effect-elsewhere", repository: ELSEWHERE }));

        expect(store.ledger.effectsOn(REPOSITORY, ITEM)).toEqual(["effect-a"]);
        expect(store.ledger.effectsOn(ELSEWHERE, ITEM)).toEqual(["effect-elsewhere"]);
    });
});

describe("the warning that binds", () => {
    it("keeps the first, ignores a second, and answers null for an unwarned effect", () => {
        const store = new Store();
        const warned = (at: string, payload: Omit<StoredWarning, "effectId">): Fact =>
            closed("warned", at, { seq: 0, verb: null, payload: JSON.stringify(payload) });

        expect(store.ledger.warningFor("effect-a")).toBeNull();
        store.ledger.record(warned(AT, snapshot));
        store.ledger.record(
            warned("2026-09-13T09:00:00.000Z", {
                ...snapshot,
                warnedAt: "2026-09-13T09:00:00.000Z",
            }),
        );

        expect(store.ledger.warningFor("effect-a")).toEqual({ ...snapshot, effectId: "effect-a" });
        expect(store.ledger.factsOf("effect-a")).toHaveLength(1);
        expect(store.ledger.warningFor("effect-b")).toBeNull();
    });

    it.each([
        ["a number", "42"],
        ["null", "null"],
        ["an array", "[]"],
        ["not JSON", "{oops"],
    ])("answers null for a warned payload that is %s", (_what, payload) => {
        const store = new Store();
        store.ledger.record(closed("warned", AT, { seq: 0, verb: null, payload }));
        expect(store.ledger.warningFor("effect-a")).toBeNull();
    });

    it("names the argument an instant guard refused", () => {
        const store = new Store();
        expect(() => store.ledger.record(fact({ at: "yesterday" }))).toThrow(/\bat\b/);
        expect(() =>
            store.ledger.decide({
                passId: "p",
                source: "webhook",
                sourceId: "p",
                at: "yesterday",
                repository: REPOSITORY,
                item: ITEM,
                capability: "inactivity",
                verdict: "info",
                code: null,
                detail: null,
                effectId: null,
            }),
        ).toThrow(/\bat\b/);
    });

    it("binds each effect's own first warning, whatever else the ledger holds", () => {
        const store = new Store();
        const warned = (effectId: string, change: string): Fact =>
            closed("warned", AT, {
                effectId,
                seq: 0,
                verb: null,
                payload: JSON.stringify({ ...snapshot, change }),
            });

        store.ledger.record(fact());
        expect(store.ledger.warningFor("effect-a")).toBeNull();
        store.ledger.record(warned("effect-a", "release alice"));
        store.ledger.record(warned("effect-b", "release grace"));
        store.ledger.record(closed("landed", "2026-09-12T09:00:01.000Z"));

        expect(store.ledger.warningFor("effect-a")?.change).toBe("release alice");
        expect(store.ledger.warningFor("effect-b")?.change).toBe("release grace");
        expect(store.ledger.factsOf("effect-a").map(({ kind }) => kind)).toEqual([
            "sent",
            "warned",
            "landed",
        ]);
    });

    it("answers null for a warned fact that carries no payload", () => {
        const store = new Store();
        store.ledger.record(closed("warned", AT, { seq: 0, verb: null, payload: null }));
        expect(store.ledger.warningFor("effect-a")).toBeNull();
    });
});

describe("the decisions a pass records", () => {
    it("lists one item's decisions by time and validates the row", () => {
        const store = new Store();

        store.ledger.decide(decision());
        store.ledger.decide(
            decision({
                at: "2026-09-12T09:00:01.000Z",
                source: "sweep",
                verdict: "refused",
                code: "closedByHuman",
                detail: "the item is closed",
                effectId: null,
            }),
        );
        store.ledger.decide(decision({ item: OTHER }));

        expect(store.ledger.decisionsOn(REPOSITORY, ITEM).map((row) => row.verdict)).toEqual([
            "apply",
            "refused",
        ]);
        expect(store.ledger.decisionsOn(REPOSITORY, OTHER)).toEqual([decision({ item: OTHER })]);
        expect(() => store.ledger.decide(decision({ at: "soon" }))).toThrow(/at/);
        expect(() => store.ledger.decide(decision({ passId: " " }))).toThrow(/passId/);
    });

    it("orders them by their instants, and by arrival within one instant", () => {
        const store = new Store();

        store.ledger.decide(decision({ at: "2026-09-12T09:00:02.000Z", passId: "third" }));
        store.ledger.decide(decision({ at: "2026-09-12T09:00:01.000Z", passId: "first" }));
        store.ledger.decide(decision({ at: "2026-09-12T09:00:01.000Z", passId: "second" }));

        expect(store.ledger.decisionsOn(REPOSITORY, ITEM).map(({ passId }) => passId)).toEqual([
            "first",
            "second",
            "third",
        ]);
    });

    /** D169: two repositories number their items in one sequence each. */
    it("lists nothing another repository's, at the same item number", () => {
        const store = new Store();

        store.ledger.decide(decision());
        store.ledger.decide(decision({ passId: "pass-elsewhere", repository: ELSEWHERE }));

        expect(store.ledger.decisionsOn(REPOSITORY, ITEM)).toEqual([decision()]);
        expect(store.ledger.decisionsOn(ELSEWHERE, ITEM)).toEqual([
            decision({ passId: "pass-elsewhere", repository: ELSEWHERE }),
        ]);
    });
});
