/** Everything assignment says to a contributor, and the words it says it in. */

import {
    commandWord,
    inert,
    mentions,
    openIssuesLink,
    quiet,
    skillWord,
    type IssueSearch,
    type MappableMeaning,
} from "@hiero-hackers/automation-core/author";
import type { TierProgress } from "./gate.ts";

/** Meaning names in prose, never their labels (authoring.md §3.2): `a`, `b` or `c`. */
function listed(meanings: readonly MappableMeaning[], conjunction: "and" | "or"): string {
    const named = meanings.map((meaning) => `\`${meaning}\``);
    const rest = named.slice(0, -1);
    const last = named.slice(-1).join("");
    return rest.length === 0 ? last : `${rest.join(", ")} ${conjunction} ${last}`;
}

/** Only a repository that releases on request is told how to; the platform spells the command. */
const stepAway = (canRelease: boolean): string =>
    canRelease ? ` If you need to step away, comment ${commandWord("unassign")}.` : "";

/** How far the claimer is from the next tier up, and whether this issue reaches its number. */
function toward(progress: TierProgress | null): string {
    if (progress === null) return "";
    const { tier, below, needed, done } = progress;
    const issues = needed === 1 ? "issue that opens" : "issues that open";
    const reaches = done + 1 >= needed ? "; completing this one opens it" : "";
    return ` You have completed ${String(done)} of the ${String(needed)} ${skillWord(below)} ${issues} the ${skillWord(tier)} tier here${reaches}.`;
}

/** The newcomer's welcome, each resource the maintainer's own line; `null` is a claimer who gets none. */
function welcome(resources: readonly string[] | null): string {
    if (resources === null) return "";
    const greeting = "\n\nWelcome — it looks like you are new here.";
    if (resources.length === 0) return greeting;
    const listed = resources.map((line) => `- ${quiet(line)}`).join("\n");
    return `${greeting} These will help you get started:\n\n${listed}`;
}

/** The claim, confirmed to the commenter it was made for, with the next tier's progress and the welcome where each is told. */
export function claimed(
    login: string,
    canRelease: boolean,
    progress: TierProgress | null,
    resources: readonly string[] | null,
): string {
    return `✅ Hi ${mentions([login])} — you are assigned to this issue. Thank you for picking it up!${stepAway(canRelease)}${toward(progress)}${welcome(resources)}`;
}

/** The holders are named, not mentioned: the refusal is for the commenter alone. */
export function alreadyClaimed(login: string, holders: readonly string[]): string {
    const named = holders.map((holder) => inert(`@${holder}`)).join(", ");
    return `Hi ${mentions([login])}, this issue is already assigned to ${named}. Try again when it has no assignees.`;
}

/** The next step: triage ends with `ready` and the claim can follow; otherwise the rule's own condition. */
const nextStep = (carried: readonly MappableMeaning[], otherwise: string): string =>
    carried.includes("awaitingTriage")
        ? " Try again after the team finishes triage."
        : ` ${otherwise}`;

/** A claim refused by the `notClaimableWhen` meanings the issue carries. */
export function deniedBy(login: string, carried: readonly MappableMeaning[]): string {
    return `Hi ${mentions([login])}, this issue cannot be claimed while it is marked ${listed(carried, "and")}.${nextStep(carried, "Try again when the team removes the restriction.")}`;
}

/** A claim refused because the issue carries none of the `claimableOnlyWhen` meanings. */
export function notYetClaimable(
    login: string,
    required: readonly MappableMeaning[],
    carried: readonly MappableMeaning[],
): string {
    return `Hi ${mentions([login])}, only an issue marked ${listed(required, "or")} can be claimed here.${nextStep(carried, "Try again once the team adds a required label.")}`;
}

/** A claim refused at `maxOpen`, counting only the assignments `capIgnores` leaves in. */
export function atCap(login: string, held: number, limit: number, canRelease: boolean): string {
    const assignments = held === 1 ? "1 open assignment" : `${String(held)} open assignments`;
    const release = canRelease
        ? ` You can release an assignment with ${commandWord("unassign")}.`
        : "";
    return `Hi ${mentions([login])}, you already have ${assignments}, and this repository's limit is ${String(limit)}. Try again when you are below the limit.${release}`;
}

/** The gate's last sentence: the tier open to the commenter, linked to its issues when `browse` is given. */
function openNow(open: IssueSearch["skill"], browse: Omit<IssueSearch, "skill"> | null): string {
    if (browse === null) return `Issues at the ${skillWord(open)} tier are open to you.`;
    const issues = `open, unassigned ${skillWord(open)} issues`;
    return `You can claim one of the ${openIssuesLink(issues, { skill: open, ...browse })}.`;
}

/** A claim refused by the skill gate: the tier, what opens it, how far along, and what is open now. */
export function tierNotOpen(
    login: string,
    progress: TierProgress,
    browse: Omit<IssueSearch, "skill"> | null,
): string {
    const { tier, below, needed, done, open } = progress;
    const issues = needed === 1 ? "issue" : "issues";
    return `Hi ${mentions([login])}, this issue is at the ${skillWord(tier)} tier, which opens here after ${String(needed)} completed ${skillWord(below)} ${issues}. You have completed ${String(done)} so far. ${openNow(open, browse)}`;
}

/** Rewrites the claim notice in place, so it tells the whole story: claimed, then released. */
export function released(login: string, othersRemain: boolean, canClaim: boolean): string {
    const next =
        !othersRemain && canClaim
            ? ` You can request this issue again with ${commandWord("assign")} when it is open for claims.`
            : "";
    return `${mentions([login])} claimed this issue and has since been unassigned at their request.${next}`;
}
