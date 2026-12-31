/** The words an effect's standing is printed in, for every answer the fold gives. */

import { describe, expect, it } from "vitest";
import { Store, type Fact } from "../../../src/store/index.ts";
import { standing } from "../../../src/shell/observe/standing.ts";

const AT = "2026-09-12T09:00:00.000Z";
const later = (seconds: number): string => new Date(Date.parse(AT) + seconds * 1000).toISOString();

const fact = (over: Partial<Fact> = {}): Fact => ({
    effectId: "effect-a",
    seq: 1,
    kind: "sent",
    at: AT,
    revision: "revision-1",
    capability: "triageQueue",
    repository: { owner: "o", repo: "r" },
    item: { kind: "issue", number: 40 },
    verb: "postComment",
    login: null,
    code: null,
    detail: null,
    payload: '{"verb":"postComment"}',
    ...over,
});

/** A store holding the facts given, in the order given. */
function holding(...facts: readonly Fact[]): Store {
    const store = new Store();
    for (const recorded of facts) store.ledger.record(recorded);
    return store;
}

describe("where one effect stands", () => {
    it("says neverStarted for an effect no fact names, or one only warned about", () => {
        const warned = fact({ seq: 0, kind: "warned", verb: null, payload: "{}" });

        expect(standing(holding(), "effect-a")).toBe("neverStarted");
        expect(standing(holding(warned), "effect-a")).toBe("neverStarted");
    });

    it("counts the attempts of a send nobody closed", () => {
        const store = holding(fact(), fact({ at: later(1) }));

        expect(standing(store, "effect-a")).toBe("open (seq 1 of ≥1, attempts 2)");
    });

    it("says how a closed send settled", () => {
        const store = holding(fact(), fact({ kind: "landed", at: later(1), payload: null }));

        expect(standing(store, "effect-a")).toBe("settled landed (seq 1 of ≥1)");
    });

    it("names the next call of a plan stopped part-way, against the longest seq seen", () => {
        const store = holding(
            fact(),
            fact({ kind: "landed", at: later(1), payload: null }),
            fact({ seq: 2, at: later(2) }),
            fact({ seq: 2, kind: "unsent", at: later(3) }),
        );

        expect(standing(store, "effect-a")).toBe("resumable (next seq 2 of ≥2)");
    });

    it("says why facts that close no open send are inconsistent", () => {
        const store = holding(fact({ kind: "landed", payload: null }));

        expect(standing(store, "effect-a")).toBe(
            "inconsistent (a landed at seq 1 closes no open send)",
        );
    });

    it("reads only the effect it was asked about", () => {
        const store = holding(
            fact(),
            fact({ effectId: "effect-b", kind: "landed", payload: null }),
        );

        expect(standing(store, "effect-a")).toBe("open (seq 1 of ≥1, attempts 1)");
    });
});
