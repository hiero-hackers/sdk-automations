/**
 * The token a run holds: its expiry instant, the outcome contract, and the static source.
 */

import { describe, expect, it } from "vitest";
import {
    isWellFormedTokenOutcome,
    isPastExpiry,
    staticTokenSource,
} from "../../../src/adapter/client/token.ts";
import { HOUR_MS, installationToken as token, TEST_NOW as START } from "../harness.ts";

describe("reading a token's age", () => {
    it("is past expiry at the expiry instant, not a millisecond later", () => {
        const expiry = new Date(START.getTime() + HOUR_MS);
        expect(isPastExpiry(token("t1", expiry), new Date(expiry.getTime() - 1))).toBe(false);
        expect(isPastExpiry(token("t1", expiry), expiry)).toBe(true);
        expect(isPastExpiry(token("t1", expiry), new Date(expiry.getTime() + 1))).toBe(true);
    });
});

describe("the token-outcome contract, held directly", () => {
    // The HTTP client contains every throw, so a predicate that crashed on a
    // malformed shape would be indistinguishable there. Only a direct call
    // can tell refusing from exploding.
    const valid = { ok: true as const, token: token("t", new Date(START.getTime() + HOUR_MS)) };

    it("accepts both well-formed outcomes", () => {
        expect(isWellFormedTokenOutcome(valid)).toBe(true);
        expect(isWellFormedTokenOutcome({ ok: false, failure: { kind: "transient" } })).toBe(true);
    });

    it.each([
        ["undefined", undefined],
        ["null", null],
        ["a number", 7],
        ["a missing discriminator", {}],
        ["a non-boolean discriminator", { ok: "yes" }],
        ["a truthy non-boolean ok beside a valid token", { ok: "yes", token: valid.token }],
        [
            "a function failure carrying a kind",
            { ok: false, failure: Object.assign(() => 0, { kind: "transient" }) },
        ],
        ["a null token", { ok: true, token: null }],
        ["a string token", { ok: true, token: "token" }],
        [
            "a function token with token fields",
            { ok: true, token: Object.assign(() => 0, valid.token) },
        ],
        ["a non-string value", { ok: true, token: { ...valid.token, value: 1 } }],
        ["a string expiry", { ok: true, token: { ...valid.token, expiresAt: "later" } }],
        [
            "an invalid Date expiry",
            { ok: true, token: { ...valid.token, expiresAt: new Date(Number.NaN) } },
        ],
        ["non-array grants", { ok: true, token: { ...valid.token, grants: {} } }],
        ["a null failure", { ok: false, failure: null }],
        ["a string failure", { ok: false, failure: "transient" }],
        ["a missing failure kind", { ok: false, failure: {} }],
        ["a non-string failure kind", { ok: false, failure: { kind: 1 } }],
    ])("refuses %s without throwing", (_label, outcome) => {
        expect(isWellFormedTokenOutcome(outcome as never)).toBe(false);
    });
});

describe("a static token source", () => {
    const expiresAt = new Date(START.getTime() + HOUR_MS);
    const grants = ["contents:read", "issues:write"] as const;
    const given = token("minted-elsewhere", expiresAt);
    const make = () => staticTokenSource({ value: "minted-elsewhere", grants, expiresAt });

    it("serves the token unchanged with its grants", async () => {
        const outcome = await make().current();
        expect(isWellFormedTokenOutcome(outcome)).toBe(true);
        expect(outcome).toEqual({
            ok: true,
            token: { value: "minted-elsewhere", expiresAt, grants },
        });
    });

    it("refuses with badCredentials once that token is invalidated", async () => {
        const source = make();
        source.invalidate(given);
        expect(await source.current()).toEqual({ ok: false, failure: { kind: "badCredentials" } });
        expect(await source.current()).toEqual({ ok: false, failure: { kind: "badCredentials" } });
    });

    it("ignores the invalidation of another token", async () => {
        const source = make();
        source.invalidate(token("someone-elses", expiresAt));
        expect(await source.current()).toMatchObject({ ok: true });
    });
});
