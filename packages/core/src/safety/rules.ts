/**
 * The general rules every write passes, and the preflight before them —
 * `design/architecture.md` §5's mechanically checkable subset only.
 */

import {
    effectiveMode,
    sinceStart,
    type EffectiveMode,
    type RepositoryConfig,
} from "../config/index.ts";
import { missingPermissions } from "../github/index.ts";
import { isBlocked } from "../workflow/index.ts";
import type {
    RecordOnlyCode,
    SafetyRefusalCode,
    SafetyVerdict,
    WriteContext,
    WriteRequest,
} from "./types.ts";

const KILL_SWITCH: SafetyVerdict = {
    outcome: "refuse",
    code: "killSwitch",
    reason: "a kill switch is active",
};

export const secondOf = (date: Date): number => Math.floor(date.getTime() / 1000);

/** Kill switch and authoritative precondition run before either write gate. */
export function evaluatePreflight(context: WriteContext): SafetyVerdict | null {
    // Ahead of the observation short-circuit: the gate refuses those too (D117).
    if (context.killSwitchActive) return KILL_SWITCH;
    if (!context.world.preconditionHolds) {
        return {
            outcome: "refuse",
            code: "preconditionStale",
            reason: "the authoritative precondition is unavailable, conflicted, or no longer holds (rule 4)",
        };
    }
    return null;
}

/** Everything a rule may look at, derived once so no rule recomputes it. */
interface Facts {
    readonly config: RepositoryConfig;
    /** The requesting capability's mode, never the file's alone. */
    readonly mode: EffectiveMode;
    /** The start of the UTC day the file's `since` names, or `null` when it states none. */
    readonly since: Date | null;
    readonly actionClass: WriteRequest["actionClass"];
    readonly capabilityEnabled: boolean;
    readonly missing: readonly string[];
    readonly request: WriteRequest;
    readonly context: WriteContext;
}

type Rule = (f: Facts) => SafetyVerdict | null;

/** One named rule; the name is what the order is pinned by. */
type GeneralRule = readonly [name: string, rule: Rule];

const rule = (name: string, judge: Rule): GeneralRule => [name, judge];

const refuse = (code: SafetyRefusalCode, reason: string): SafetyVerdict => ({
    outcome: "refuse",
    code,
    reason,
});
const record = (code: RecordOnlyCode, reason: string): SafetyVerdict => ({
    outcome: "record-only",
    code,
    reason,
});

/** The general rules, IN ORDER — order is contract, not style (D39, D52). */
export const GENERAL_RULES: readonly GeneralRule[] = [
    rule("observation", (f) =>
        f.actionClass === "observation"
            ? record("observation", "observation records a finding")
            : null,
    ),
    rule("capabilityDisabled", (f) =>
        f.capabilityEnabled
            ? null
            : refuse(
                  "capabilityDisabled",
                  "the repository did not enable this capability (rule 1)",
              ),
    ),
    rule("permissionMissing", (f) =>
        f.missing.length === 0
            ? null
            : refuse(
                  "permissionMissing",
                  `the installation lacks ${f.missing.join(", ")} (rule 2)`,
              ),
    ),
    // Reads the derived world, never `claims.closed`, which defaults to no claim (D47).
    rule("itemClosed", (f) =>
        f.context.world.closure === null
            ? null
            : refuse(
                  "itemClosed",
                  `the item is closed (${f.context.world.closure}) — a closed item accepts no capability write`,
              ),
    ),
    rule("itemBlocked", (f) =>
        isBlocked(f.context.world.observedMeanings)
            ? refuse("itemBlocked", "the item is blocked — capability writes are paused")
            : null,
    ),
    // Before the comparison: unestablished ordering is a conflict, not an absence.
    rule("humanOrderingUnknown", (f) =>
        f.context.latestHumanChangeAt === "unknown"
            ? refuse(
                  "humanOrderingUnknown",
                  "ordering evidence for the newest human change is unavailable; the safe default is a conflict (design/architecture.md §5)",
              )
            : null,
    ),
    rule("invalidTimestamp", (f) =>
        !Number.isFinite(f.request.causeObservedAt.getTime()) ||
        (f.request.evaluatedAt !== undefined &&
            !Number.isFinite(f.request.evaluatedAt.getTime())) ||
        (f.request.touchedAt !== undefined && !Number.isFinite(f.request.touchedAt.getTime())) ||
        (f.context.latestHumanChangeAt !== null &&
            f.context.latestHumanChangeAt !== "unknown" &&
            !Number.isFinite(f.context.latestHumanChangeAt.getTime()))
            ? refuse(
                  "invalidTimestamp",
                  "the write request contains an invalid observation or human-change timestamp",
              )
            : null,
    ),
    // Ties go to the human — `>=`, not `>` (D33); GitHub dates changes in whole seconds (D221).
    rule("newerHumanChange", (f) =>
        f.context.latestHumanChangeAt !== null &&
        f.context.latestHumanChangeAt !== "unknown" &&
        secondOf(f.context.latestHumanChangeAt) >=
            secondOf(f.request.evaluatedAt ?? f.request.causeObservedAt)
            ? refuse(
                  "newerHumanChange",
                  "a human change at or after the cause conflicts; human edits are authoritative (rule 5)",
              )
            : null,
    ),
    rule("modeDisabled", (f) =>
        f.mode.mode === "disabled"
            ? refuse("modeDisabled", "the repository mode is disabled")
            : null,
    ),
    // The touch or the occasion, never `updated_at`, which every label, comment and bot write moves.
    rule("beforeSince", (f) =>
        f.since !== null &&
        (f.request.touchedAt ?? f.request.causeObservedAt).getTime() < f.since.getTime()
            ? record(
                  "beforeSince",
                  `the item's last touch or occasion predates the file's since (${f.config.since}); the effect is recorded, not applied`,
              )
            : null,
    ),
    rule("modeRecordsOnly", (f) =>
        f.mode.mode === "observe" || f.mode.mode === "dry-run"
            ? record(
                  "modeRecordsOnly",
                  `the capability's mode is ${f.mode.mode}, ${f.mode.source === "stated" ? "stated on its block" : "inherited from the file"}; the effect is recorded, not applied (rule 10)`,
              )
            : null,
    ),
];

/** The ordered rules, run in order — both gates arrive here after their own policy. */
export function evaluateGeneralRulesAfterPreflight(
    request: WriteRequest,
    config: RepositoryConfig,
    context: WriteContext,
): SafetyVerdict {
    const facts: Facts = {
        config,
        mode: effectiveMode(config, request.capability),
        since: config.since === undefined ? null : sinceStart(config.since),
        actionClass: request.actionClass,
        // Derived, never supplied: the reviewed file is the only source (D73).
        capabilityEnabled: config.capabilities[request.capability]?.enabled === true,
        missing: missingPermissions(request.requiredPermissions, context.installationGrants),
        request,
        context,
    };
    for (const [, judge] of GENERAL_RULES) {
        const verdict = judge(facts);
        if (verdict !== null) return verdict;
    }
    return { outcome: "apply" };
}
