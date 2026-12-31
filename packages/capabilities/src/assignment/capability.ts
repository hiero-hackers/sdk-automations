/**
 * assignment — let a contributor claim work, and release it again (`design.md`): the two
 * commands, claimability, the skill gate and the cap. The words are `messages.ts`.
 */

import {
    declareCapability,
    meaningsOf,
    type Capability,
    type CapabilityView,
    type IntentFor,
    type PlatformHandle,
    type Skill,
} from "@hiero-hackers/automation-core/author";
import { highest, measure, nextAbove, requirementOf, type TierProgress } from "./gate.ts";
import {
    alreadyClaimed,
    atCap,
    claimed,
    deniedBy,
    notYetClaimable,
    released,
    tierNotOpen,
} from "./messages.ts";
import { ASSIGNMENT_SETTINGS } from "./settings.ts";

/** No `requiredMappings`: a command word has no default spelling, so the guard below says it instead. */
export const assignmentDeclaration = declareCapability({
    name: "assignment",
    triggers: [{ kind: "event", event: "issue_comment" }],
    needs: ["command", "skills"],
    settings: ASSIGNMENT_SETTINGS,
    resolvers: ["isAutomationActor", "assigneesOf", "openAssignments", "completedAssignments"],
    intents: ["postManagedComment", "assign", "unassign"],
});

export type AssignmentDeclaration = typeof assignmentDeclaration;

type Facts = Parameters<Capability<AssignmentDeclaration>["evaluate"]>[0];
type View = CapabilityView<AssignmentDeclaration>;
type Platform = PlatformHandle<AssignmentDeclaration>;
type Intents = readonly IntentFor<AssignmentDeclaration>[];

/** Each block, and the command word it cannot act without. */
const COMMAND_OF = { autoAssign: "assign", unassign: "unassign" } as const;

/** Every enabled block whose command word is unmapped, at its dotted path in the parser's words. */
function unmappedCommands(view: View): readonly string[] {
    return (Object.keys(COMMAND_OF) as (keyof typeof COMMAND_OF)[])
        .filter((block) => view.settings[block].enabled)
        .filter((block) => !view.mapped.commands.includes(COMMAND_OF[block]))
        .map((block) => {
            const command = COMMAND_OF[block];
            return `capabilities.assignment.${block}.enabled: the ${command} command needs mappings.commands.${command}, and this repository has not mapped it`;
        });
}

/** The skill gate switched on where no tier is mapped, at its dotted path. */
function unmappedGate(view: View): readonly string[] {
    const { autoAssign } = view.settings;
    const gated = autoAssign.enabled && autoAssign.skillGate.enabled;
    return gated && view.mapped.skills.length === 0
        ? [
              "capabilities.assignment.autoAssign.skillGate.enabled: the skill gate needs mappings.skills, and this repository has not mapped a tier",
          ]
        : [];
}

/** Each intent's occasion, part of its identity (D65): a claim asked for, or a release. */
const CLAIM = "claimRequested";
const RELEASE = "releaseRequested";

/** GitHub logins are case-insensitive; the commenter and an assignee may be spelt apart. */
const sameLogin = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** What a refusal says, to whom, and how the operator surface records it. */
interface Refusal {
    readonly login: string;
    readonly body: string;
    readonly explain: string;
}

/** The one managed notice per person on this issue; a refusal claims nothing absent. */
function refusal(platform: Platform, { login, body, explain }: Refusal) {
    return platform.intent({
        operation: "postManagedComment",
        desired: { kind: "notice", topic: login, body },
        cause: CLAIM,
        explain,
    });
}

/** One tier per completed issue: the hardest it carries (D272). */
const tiersOf = (closed: readonly { readonly skills: readonly Skill[] }[]): readonly Skill[] =>
    closed.flatMap(({ skills }) => highest(skills) ?? []);

/** A block that is on carries its keys; one that is off carries none. */
type AutoAssign = Extract<View["settings"]["autoAssign"], { readonly enabled: true }>;
type SkillGate = Extract<AutoAssign["skillGate"], { readonly enabled: true }>;

/** What the gate found: `refused` is `null` at an open tier, `completed` where it never asked. */
interface Gated {
    readonly refused: string | null;
    readonly completed: readonly Skill[] | null;
}

const UNASKED: Gated = { refused: null, completed: null };

/** The skill gate: it asks only for a gated tier, words its own refusal, and keeps what it read. */
async function gateOn(
    facts: Facts,
    view: View,
    platform: Platform,
    login: string,
    autoAssign: AutoAssign,
    gate: SkillGate,
): Promise<Gated> {
    const tier = highest(facts.skills);
    if (tier === null || requirementOf(gate, view.mapped.skills, tier) === null) return UNASKED;

    const completed = tiersOf(await platform.ask("completedAssignments", { login }));
    const short = measure(gate, view.mapped.skills, tier, completed);
    if (short === null) return { refused: null, completed };

    const browse = gate.linkOpenIssues
        ? { anyOf: autoAssign.claimableOnlyWhen, noneOf: autoAssign.notClaimableWhen }
        : null;
    return { refused: tierNotOpen(login, short, browse), completed };
}

/** The claimer's completions, or `null`: a line nobody can count is dropped, never the claim. */
async function completionsOf(platform: Platform, login: string): Promise<readonly Skill[] | null> {
    const closed = await platform.resolve("completedAssignments", { login });
    return closed.ok ? tiersOf(closed.value) : null;
}

/** The gate's measure of the next tier up, for the confirmation; `null` where it has nothing to tell (D275). */
async function progressOf(
    facts: Facts,
    view: View,
    platform: Platform,
    login: string,
    gate: SkillGate,
    known: readonly Skill[] | null,
): Promise<TierProgress | null> {
    const tier = gate.showProgress ? highest(facts.skills) : null;
    const next = tier === null ? null : nextAbove(view.mapped.skills, tier);
    if (next === null || requirementOf(gate, view.mapped.skills, next) === null) return null;

    // The gate's own read where it made one: completions are never asked twice.
    const completed = known ?? (await completionsOf(platform, login));
    return completed === null ? null : measure(gate, view.mapped.skills, next, completed);
}

/** A claim: block and bot, holders, claimability, the skill gate, the cap, then the assign and its notice. */
async function onAssign(facts: Facts, view: View, platform: Platform, login: string) {
    const { autoAssign, unassign } = view.settings;
    if (!autoAssign.enabled) return [];
    const canRelease = unassign.enabled;
    if (await platform.ask("isAutomationActor", { login })) return [];

    const holders = await platform.ask("assigneesOf", { item: facts.item });
    if (holders.some((holder) => sameLogin(holder, login))) {
        return platform.skip(
            "Skipped: the commenter already holds this issue.",
            `commenter: ${login}`,
        );
    }
    if (holders.length > 0) {
        return [
            refusal(platform, {
                login,
                body: alreadyClaimed(login, holders),
                explain: "Told the commenter the issue is already claimed.",
            }),
        ];
    }

    // Deny wins: a meaning in notClaimableWhen refuses whatever claimableOnlyWhen allows.
    const carried = meaningsOf(facts);
    const denied = autoAssign.notClaimableWhen.filter((meaning) => carried.includes(meaning));
    if (denied.length > 0) {
        return [
            refusal(platform, {
                login,
                body: deniedBy(login, denied),
                explain: "Told the commenter why the issue cannot be claimed.",
            }),
        ];
    }
    const required = autoAssign.claimableOnlyWhen;
    if (required.length > 0 && !required.some((meaning) => carried.includes(meaning))) {
        return [
            refusal(platform, {
                login,
                body: notYetClaimable(login, required, carried),
                explain: "Told the commenter the issue is not claimable yet.",
            }),
        ];
    }

    const gate = autoAssign.skillGate;
    const tiers = gate.enabled
        ? await gateOn(facts, view, platform, login, autoAssign, gate)
        : UNASKED;
    if (tiers.refused !== null) {
        return [
            refusal(platform, {
                login,
                body: tiers.refused,
                explain: "Told the commenter the issue's skill tier is not open to them yet.",
            }),
        ];
    }

    if (autoAssign.maxOpen > 0) {
        const open = await platform.ask("openAssignments", { login });
        const held = open.filter(
            ({ meanings }) => !meanings.some((meaning) => autoAssign.capIgnores.includes(meaning)),
        ).length;
        if (held >= autoAssign.maxOpen) {
            return [
                refusal(platform, {
                    login,
                    body: atCap(login, held, autoAssign.maxOpen, canRelease),
                    explain: "Told the commenter they are at this repository's cap.",
                }),
            ];
        }
    }

    // Asked last: a refused claim never pays for the read.
    const progress = gate.enabled
        ? await progressOf(facts, view, platform, login, gate, tiers.completed)
        : null;

    // The notice rides the assign, posted only once GitHub shows the commenter assigned.
    const body = claimed(login, canRelease, progress);
    return [
        platform.intent({
            operation: "assign",
            desired: { login, notice: { topic: login, body } },
            cause: CLAIM,
            claims: { meaningsAbsent: autoAssign.notClaimableWhen },
            explain: "Assigned the commenter, who claimed the issue, and confirmed it to them.",
        }),
    ];
}

/** A release: only the commenter's own assignment, never anyone else's (P3). */
async function onUnassign(facts: Facts, view: View, platform: Platform, login: string) {
    const { autoAssign, unassign } = view.settings;
    if (!unassign.enabled) return [];
    if (await platform.ask("isAutomationActor", { login })) return [];

    const holders = await platform.ask("assigneesOf", { item: facts.item });
    if (!holders.some((holder) => sameLogin(holder, login))) {
        return platform.skip(
            "Skipped: the commenter is not assigned to this issue, so nothing of theirs was released.",
            `commenter: ${login}`,
        );
    }
    const othersRemain = holders.some((holder) => !sameLogin(holder, login));
    return [
        platform.intent({
            operation: "unassign",
            desired: {
                login,
                notice: { topic: login, body: released(login, othersRemain, autoAssign.enabled) },
            },
            cause: RELEASE,
            explain: "Unassigned the commenter at their request, and confirmed it to them.",
        }),
    ];
}

export const assignment: Capability<AssignmentDeclaration> = {
    declaration: assignmentDeclaration,

    async evaluate(facts, view, platform): Promise<Intents> {
        const unmapped = [...unmappedCommands(view), ...unmappedGate(view)];
        if (unmapped.length > 0) return platform.skip("Skipped: settings unusable.", ...unmapped);

        // A command speaks for whoever typed it, never for the delivery's sender.
        const { issued, by } = facts.command;
        if (issued === "assign") return onAssign(facts, view, platform, by);
        if (issued === "unassign") return onUnassign(facts, view, platform, by);
        return [];
    },
};
