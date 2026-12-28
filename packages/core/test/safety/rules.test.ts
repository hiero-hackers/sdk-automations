/**
 * The rule list itself — `GENERAL_RULES`, the one thing `rules.ts` exports,
 * because order is contract (D39, D52). Three claims the gates cannot make
 * for it: the order is pinned as a literal, no two rules share a name, and
 * every rule answers the value an earlier rule normally intercepts without
 * throwing. A single write through `evaluateWrite` closes the loop — the
 * order in the list is the order that fires.
 */

import { describe, it, expect } from "vitest";
import { evaluateStandingRules, GENERAL_RULES } from "../../src/safety/index.js";
import { assertedWorld } from "../../src/safety/world.js";
import { capabilityOff, config, context, evalWrite, request } from "./builders.js";

describe("the check order is contract, and now assertable directly", () => {
    /**
     * Verdict codes are contract (D39), so precedence between rules is too: an
     * operator who has closed the emergency gate must be told about the kill
     * switch, not about whatever else also refuses (D52). Precedence as a LIST
     * can be pinned outright, which is the entire reason for the shape — a
     * sequence of `if`s can only be tested by tripping several rules at once
     * and seeing which wins.
     */
    it("pins the general-rule order", () => {
        expect(GENERAL_RULES.map(([name]) => name)).toEqual([
            "observation",
            "capabilityDisabled",
            "permissionMissing",
            "itemClosed",
            "itemBlocked",
            "humanOrderingUnknown",
            "invalidTimestamp",
            "newerHumanChange",
            "modeDisabled",
            "beforeSince",
            "modeRecordsOnly",
        ]);
    });

    it("every rule has a distinct name — a duplicate would hide a reordering", () => {
        const names = GENERAL_RULES.map(([name]) => name);
        expect(new Set(names).size).toBe(names.length);
    });

    /**
     * The cost of making order DATA: the list is editable, so a rule that only
     * survives its input because an earlier rule intercepted the hard case is
     * a landmine waiting for the next reordering. Two rules read
     * `latestHumanChangeAt` after `humanOrderingUnknown` has removed the one
     * value with no `getTime()`, and their own guards against it are
     * unreachable through `evaluateGeneralRulesAfterPreflight` — so a test
     * entering there cannot see them at all.
     *
     * Every rule is therefore handed that value directly and must ANSWER: a
     * verdict or `null`, never a throw. The property is per-rule independence,
     * which is what the list shape claims and what a reordering relies on.
     */
    it.each(GENERAL_RULES.map(([name, rule]) => [name, rule] as const))(
        "%s answers unestablished ordering on its own, without the rule above it",
        (_name, rule) => {
            const write = request();
            const facts = {
                request: write,
                actionClass: write.actionClass,
                config: config(),
                mode: { mode: "active", source: "inherited" } as const,
                since: null,
                context: context({ latestHumanChangeAt: "unknown" }),
                capabilityEnabled: true,
                missing: [] as readonly string[],
            };
            expect(() => rule(facts)).not.toThrow();
            const verdict = rule(facts);
            if (verdict !== null && verdict.outcome !== "apply") {
                expect(verdict.reason.length).toBeGreaterThan(0);
            }
        },
    );

    /**
     * The behavioural half: the order in the list is the order that fires.
     * Everything below is wrong at once, and the FIRST rule wins.
     */
    it("the earliest failing rule names the code, matching the list", () => {
        const verdict = evalWrite(
            request(),
            context({
                installationGrants: [],
                world: assertedWorld(["blocked"], true),
                latestHumanChangeAt: "unknown",
            }),
            capabilityOff,
        );
        expect(verdict).toMatchObject({ outcome: "refuse", code: "capabilityDisabled" });
        const names = GENERAL_RULES.map(([n]) => n);
        expect(names.indexOf("capabilityDisabled")).toBeLessThan(
            names.indexOf("permissionMissing"),
        );
    });
});

describe("the standing rules — the item-independent half a resend re-checks", () => {
    const standing = {
        capability: "assignment",
        actionClass: "reversibleStateChange",
        requiredPermissions: ["issues:write"],
    } as const;

    it("applies when the repository still says yes", () => {
        expect(
            evaluateStandingRules(standing, config(), {
                installationGrants: ["issues:write"],
                killSwitchActive: false,
            }),
        ).toEqual({ outcome: "apply" });
    });

    it("refuses under the kill switch before any rule", () => {
        expect(
            evaluateStandingRules(standing, capabilityOff, {
                installationGrants: [],
                killSwitchActive: true,
            }),
        ).toMatchObject({ outcome: "refuse", code: "killSwitch" });
    });

    /** A resend re-checks the standing rules, so the capability's own mode holds there too. */
    it("records a capability its block holds back, under an active file", () => {
        const held = config({
            capabilities: { assignment: { enabled: true, mode: "dry-run", settings: {} } },
        });
        expect(
            evaluateStandingRules(standing, held, {
                installationGrants: ["issues:write"],
                killSwitchActive: false,
            }),
        ).toMatchObject({ outcome: "record-only", code: "modeRecordsOnly" });
    });

    it("records an occasion before the file's since, and applies one on or after it", () => {
        const since = config({ since: "2026-11-04" });
        const at = (iso: string) =>
            evalWrite(request({ causeObservedAt: new Date(iso) }), context(), since);
        expect(at("2026-11-03T23:59:59Z")).toMatchObject({
            outcome: "record-only",
            code: "beforeSince",
        });
        expect(at("2026-11-04T00:00:00Z")).toEqual({ outcome: "apply" });
        expect(at("2026-12-01T00:00:00Z")).toEqual({ outcome: "apply" });
    });

    it("judges the touch where the capability dated one, in place of the occasion", () => {
        const since = config({ since: "2026-11-04" });
        const now = new Date("2026-12-01T00:00:00Z");
        const touched = (iso: string) =>
            evalWrite(
                request({ causeObservedAt: now, touchedAt: new Date(iso) }),
                context(),
                since,
            );
        expect(touched("2026-11-03T23:59:59Z")).toMatchObject({
            outcome: "record-only",
            code: "beforeSince",
        });
        expect(touched("2026-11-04T00:00:00Z")).toEqual({ outcome: "apply" });
        const old = new Date("2026-01-01T00:00:00Z");
        expect(
            evalWrite(request({ causeObservedAt: old, touchedAt: now }), context(), since),
        ).toEqual({ outcome: "apply" });
    });

    it("applies everything when the file states no since", () => {
        const old = request({ causeObservedAt: new Date("2001-01-01T00:00:00Z") });
        expect(evalWrite(old, context(), config())).toEqual({ outcome: "apply" });
    });

    it("lets a refusal outrank the since hold-back", () => {
        const since = config({ since: "2026-11-04", mode: "disabled" });
        expect(
            evalWrite(
                request({ causeObservedAt: new Date("2026-01-01T00:00:00Z") }),
                context(),
                since,
            ),
        ).toMatchObject({ outcome: "refuse", code: "modeDisabled" });
    });

    it("refuses a capability the repository turned off, and a grant the installation lost", () => {
        expect(
            evaluateStandingRules(standing, capabilityOff, {
                installationGrants: ["issues:write"],
                killSwitchActive: false,
            }),
        ).toMatchObject({ outcome: "refuse", code: "capabilityDisabled" });
        expect(
            evaluateStandingRules(standing, config(), {
                installationGrants: [],
                killSwitchActive: false,
            }),
        ).toMatchObject({ outcome: "refuse", code: "permissionMissing" });
    });
});
