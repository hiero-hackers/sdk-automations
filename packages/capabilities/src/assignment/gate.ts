/** assignment's skill gate: whether a tier is open to someone with these completions. It asks nothing. */

import { SKILL_TIERS, type Skill } from "@hiero-hackers/automation-core/author";

/** Completions of the tier below that open each tier; the easiest tier has none below it. */
export type GateNumbers = Readonly<Record<Exclude<Skill, "goodFirstIssue">, number>>;

/** What a tier asks for: a number of completions, at the nearest mapped tier below it. */
export interface Requirement {
    readonly below: Skill;
    readonly needed: number;
}

/** What a refused claim was measured against, and the highest tier open to the commenter instead. */
export interface TierProgress extends Requirement {
    readonly tier: Skill;
    readonly done: number;
    readonly open: Skill;
}

/** A tier's place in core's order, easiest first. */
const rank = (tier: Skill): number => SKILL_TIERS.indexOf(tier);

/** The hardest tier in a list: an issue carrying two is the harder one's (D272). */
export function highest(tiers: readonly Skill[]): Skill | null {
    return tiers.reduce<Skill | null>(
        (top, tier) => (top === null || rank(tier) > rank(top) ? tier : top),
        null,
    );
}

/** The nearest mapped tier above `tier`; `null` where the repository maps none. */
export function nextAbove(mapped: readonly Skill[], tier: Skill): Skill | null {
    return SKILL_TIERS.find((each) => rank(each) > rank(tier) && mapped.includes(each)) ?? null;
}

/** `null` is an open tier: no number set, or no mapped tier below it to count. */
export function requirementOf(
    numbers: GateNumbers,
    mapped: readonly Skill[],
    tier: Skill,
): Requirement | null {
    const needed = tier === "goodFirstIssue" ? 0 : numbers[tier];
    const below = highest(mapped.filter((each) => rank(each) < rank(tier)));
    return needed === 0 || below === null ? null : { below, needed };
}

/** One completion at the tier or above opens it, whatever the count below (D272). */
function opens(
    numbers: GateNumbers,
    mapped: readonly Skill[],
    tier: Skill,
    completed: readonly Skill[],
): boolean {
    const asks = requirementOf(numbers, mapped, tier);
    if (asks === null) return true;
    if (completed.some((each) => rank(each) >= rank(tier))) return true;
    return completed.filter((each) => each === asks.below).length >= asks.needed;
}

/** `null` where the tier is open to someone with these completions, one tier per completed issue. */
export function measure(
    numbers: GateNumbers,
    mapped: readonly Skill[],
    tier: Skill,
    completed: readonly Skill[],
): TierProgress | null {
    const asks = requirementOf(numbers, mapped, tier);
    if (asks === null || opens(numbers, mapped, tier, completed)) return null;

    const lower = mapped
        .filter((each) => rank(each) < rank(tier))
        .sort((a, b) => rank(b) - rank(a));
    return {
        tier,
        ...asks,
        done: completed.filter((each) => each === asks.below).length,
        open: lower.find((each) => opens(numbers, mapped, each, completed)) ?? asks.below,
    };
}
