/**
 * triageQueue — put a new issue in the triage queue: label it, welcome its author, hold it until triaged (`design.md`).
 * The lock lifts when someone with triage access marks it ready or requests information. The words are `messages.ts`.
 */

import {
    declareCapability,
    frameTextUsable,
    type Capability,
    type CapabilityView,
    type IntentFor,
    type PlatformHandle,
    type Skill,
} from "@hiero-hackers/automation-core/author";
import { headerAndFooter, skillRow, unlocked, welcome, type ChecklistRow } from "./messages.ts";
import { TRIAGE_QUEUE_SETTINGS } from "./settings.ts";

export const triageQueueDeclaration = declareCapability({
    name: "triageQueue",
    triggers: [{ kind: "event", event: "issues" }],
    needs: ["locked", "skills"],
    settings: TRIAGE_QUEUE_SETTINGS,
    requiredMappings: { labels: ["awaitingTriage"] },
    labels: ["awaitingTriage"],
    resolvers: ["isAutomationActor"],
    intents: [
        "applyMappedLabel",
        "postManagedComment",
        "lockIssue",
        "unlockIssue",
        "frameIssueBody",
    ],
});

export type TriageQueueDeclaration = typeof triageQueueDeclaration;

type Facts = Parameters<Capability<TriageQueueDeclaration>["evaluate"]>[0];
type View = CapabilityView<TriageQueueDeclaration>;
type Platform = PlatformHandle<TriageQueueDeclaration>;
type Intents = readonly IntentFor<TriageQueueDeclaration>[];
type LabelArrival = Extract<Facts["arrival"], { readonly kind: "label" }>;

type Outcome = "ready" | "needsInfo";

/** The rows the repository asked for, in a fixed order; empty when it asked for none. */
function checklist(facts: Facts, config: View): readonly ChecklistRow[] {
    const rows: ChecklistRow[] = [];
    if (config.settings.requirements.skill) rows.push(skillRow(facts.skills));
    return rows;
}

/** The one managed welcome, posted at the gate and rewritten as the checklist changes. */
function welcomeIntent(
    facts: Facts,
    config: View,
    platform: Platform,
    rows: readonly ChecklistRow[],
    occasion: { readonly cause: string; readonly explain: string },
) {
    return platform.intent({
        operation: "postManagedComment",
        desired: {
            kind: "notice",
            topic: "welcome",
            body: welcome(
                facts.author,
                config.settings.lockUntilTriaged &&
                    (facts.arrival?.kind === "opened" || facts.locked),
                rows,
            ),
        },
        cause: occasion.cause,
        explain: occasion.explain,
    });
}

/** The entry gate: the label, the welcome, then the lock — last, so the author can read why. */
function onOpened(facts: Facts, config: View, platform: Platform): Intents {
    // A conflicted item has no position to reason from, and D35 forbids repair.
    if (facts.position.kind === "conflict") {
        return platform.skip(
            "Skipped: the item holds more than one workflow position.",
            `conflicting: ${facts.position.positions.join(", ")}`,
            "a conflict is reported, never repaired (D35)",
        );
    }
    // Already past the gate — triageQueue is the entry gate only. A template-applied triage label is still at it.
    const { meaning } = facts.position.state;
    if (meaning !== null && meaning !== "awaitingTriage") return [];

    const { welcome: welcomed, lockUntilTriaged } = config.settings;
    const rows = checklist(facts, config);
    const intents: IntentFor<TriageQueueDeclaration>[] = [];
    if (meaning === null) {
        intents.push(
            platform.intent({
                operation: "applyMappedLabel",
                desired: { meaning: "awaitingTriage" },
                cause: "issueWithoutPosition",
                explain: "Placed the new issue in triage.",
            }),
        );
    }
    if (welcomed || lockUntilTriaged || rows.length > 0) {
        intents.push(
            welcomeIntent(facts, config, platform, rows, {
                cause: "issueWithoutPosition",
                explain: "Welcomed the author and said the issue awaits triage.",
            }),
        );
    }
    if (lockUntilTriaged && !facts.locked) {
        intents.push(
            platform.intent({
                operation: "lockIssue",
                desired: { reason: "the issue is waiting for triage" },
                explain: "Locked the conversation until the issue is triaged.",
            }),
        );
    }
    return intents;
}

/** A checklist label moved while the issue waits: the welcome is rewritten, and nothing else. */
function onChecklistChanged(facts: Facts, config: View, platform: Platform): Intents {
    const rows = checklist(facts, config);
    if (rows.length === 0) return [];
    if (facts.position.kind !== "position") return [];
    const { meaning } = facts.position.state;
    if (meaning !== "awaitingTriage" && meaning !== "needsInfo") return [];
    return [
        welcomeIntent(facts, config, platform, rows, {
            cause: "triageChecklistChanged",
            explain: "Updated the triage checklist in the welcome.",
        }),
    ];
}

function onTriaged(facts: Facts, config: View, platform: Platform, outcome: Outcome): Intents {
    const needsInfo = outcome === "needsInfo";
    if (!config.settings.lockUntilTriaged) return [];
    if (!facts.locked && needsInfo) return [];
    const intents: IntentFor<TriageQueueDeclaration>[] = [];
    if (facts.locked)
        intents.push(
            platform.intent({
                operation: "unlockIssue",
                desired: {
                    reason: needsInfo
                        ? "a person requested more information"
                        : "a person marked the issue ready",
                },
                explain: needsInfo
                    ? "Unlocked the conversation so the author can reply."
                    : "Unlocked the conversation: the issue was marked ready.",
            }),
        );
    if (config.settings.confirmUnlock) {
        intents.push(
            platform.intent({
                operation: "postManagedComment",
                desired: {
                    kind: "notice",
                    topic: needsInfo ? "needs-info" : "unlock",
                    body: unlocked(facts.author, outcome),
                },
                explain: needsInfo
                    ? "Invited the author to reply with more information."
                    : "Said the issue is ready and its conversation open.",
            }),
        );
    }
    return intents;
}

/** The one tier a header and footer are written for: none while they are off, or the issue carries no tier or two. */
function tierToFrame(facts: Facts, config: View): Skill | null {
    if (!config.settings.issueHeaderAndFooter.enabled) return null;
    const [tier, ...others] = facts.skills;
    return tier === undefined || others.length > 0 ? null : tier;
}

/** That tier's header and footer. They claim no position: the tier is the whole reason, wherever the issue stands. */
function frameIntent(tier: Skill | null, facts: Facts, config: View, platform: Platform): Intents {
    const { issueHeaderAndFooter: own } = config.settings;
    if (tier === null || !own.enabled) return [];

    const canClaim = config.mapped.commands.includes("assign");
    const words = headerAndFooter(tier, own[tier], facts.item.number, canClaim);
    if (!frameTextUsable(words.header) || !frameTextUsable(words.footer)) {
        return platform.skip(
            "Skipped the header and footer: this repository's words for the tier cannot be written.",
            `tier: ${tier}`,
            "each holds at most 4000 characters and none of the App's markers",
        );
    }
    return [
        platform.intent({
            operation: "frameIssueBody",
            desired: { tier, ...words },
            cause: "skillTierSet",
            claims: { meaningsPresent: [], meaningsAbsent: [] },
            explain: "Wrote the issue's header and footer for its skill tier.",
        }),
    ];
}

/** Either label order can leave the issue at a clean triage outcome. */
function triageOutcome(facts: Facts, arrival: LabelArrival): Outcome | null {
    if (arrival.change === "added") {
        return arrival.meaning === "ready" || arrival.meaning === "needsInfo"
            ? arrival.meaning
            : null;
    }
    if (facts.position.kind !== "position") return null;
    if (
        arrival.meaning === "needsInfo" &&
        facts.position.state.meaning === "ready" &&
        !facts.locked
    )
        return "ready";
    if (arrival.meaning !== "awaitingTriage" || !facts.locked) return null;
    const { meaning } = facts.position.state;
    return meaning === "ready" || meaning === "needsInfo" ? meaning : null;
}

export const triageQueue: Capability<TriageQueueDeclaration> = {
    declaration: triageQueueDeclaration,

    // The author opened it; the actor labelled it. Either may be a machine, and only a person's
    // issue is welcomed, given a header and footer, or released — but a skill label may come from anyone.
    async evaluate(facts, config, platform) {
        const { arrival } = facts;
        if (arrival === null) return [];
        const machine = (login: string) => platform.ask("isAutomationActor", { login });

        if (arrival.kind === "opened") {
            if (await machine(facts.author)) return [];
            const frame = frameIntent(tierToFrame(facts, config), facts, config, platform);
            return [...onOpened(facts, config, platform), ...frame];
        }
        const outcome = triageOutcome(facts, arrival);
        if (outcome !== null) {
            const actor = facts.actor?.login ?? null;
            if (actor === null || (await machine(actor))) return [];
            return onTriaged(facts, config, platform, outcome);
        }
        if (arrival.skill === null) return [];
        const update = onChecklistChanged(facts, config, platform);
        const tier = tierToFrame(facts, config);
        if (update.length === 0 && tier === null) return [];
        if (await machine(facts.author)) return [];
        return [...update, ...frameIntent(tier, facts, config, platform)];
    },
};
