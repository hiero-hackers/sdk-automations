/** Everything triageQueue says to a contributor, and the words it says it in. */

import {
    commandWord,
    mentions,
    quiet,
    skillWord,
    type Skill,
} from "@hiero-hackers/automation-core/author";

/** One line of the triage checklist. It reports, and moves nothing (D271). */
export interface ChecklistRow {
    readonly done: boolean;
    readonly text: string;
}

/** The skill row: status for the author, who cannot add labels — the team sets exactly one tier. */
export function skillRow(skills: readonly Skill[]): ChecklistRow {
    const [tier] = skills;
    if (tier === undefined)
        return { done: false, text: "Skill level — the team sets one skill label" };
    if (skills.length > 1) {
        return { done: false, text: "Skill level — more than one skill label; the team keeps one" };
    }
    return { done: true, text: `Skill level — ${tier}` };
}

/** The welcome a new issue earns; the locked form says why its author cannot reply yet, and what lifts it. */
export function welcome(
    author: string,
    locked: boolean,
    checklist: readonly ChecklistRow[],
): string {
    const opening = `👋 Hi ${mentions([author])} — thanks for opening this issue. It is in the triage queue`;
    const message = locked
        ? `${opening}, and the conversation is locked until the team has triaged it. The conversation will reopen when the team marks the issue ready or asks you for more information.`
        : `${opening}; the team will triage it and follow up here.`;
    if (checklist.length === 0) return message;
    const rows = checklist.map((row) => `- [${row.done ? "x" : " "}] ${row.text}`);
    return `${message}\n\nTriage checklist:\n${rows.join("\n")}`;
}

/** The notice a released issue earns when the repository asked for one. */
export const unlocked = (author: string, outcome: "ready" | "needsInfo"): string =>
    outcome === "needsInfo"
        ? `Hi ${mentions([author])}, the team needs more information. Please reply here with the requested details.`
        : `✅ Hi ${mentions([author])} — this issue has been triaged and marked ready. The conversation is open again.`;

/** One tier's built-in words: the header, naming the label as this repository spells it, and the step only that tier asks for. */
interface TierWords {
    readonly header: string;
    readonly step: string;
}

const TIER_WORDS: { readonly [T in Skill]: TierWords } = {
    goodFirstIssue: {
        header: `> 🐥 **Good first issue** · ${skillWord("goodFirstIssue")} — a small, well-contained change for a first-time contributor. You need no experience with this project.`,
        step: "**Solve it:** follow the steps in this issue, and keep the change inside what it asks for.",
    },
    beginner: {
        header: `> 🧑‍🎓 **Beginner issue** · ${skillWord("beginner")} — a well-scoped task for a contributor ready to read the codebase and own a small change.`,
        step: "**Research, then solve it:** read the code this issue names and its tests, and work out the approach yourself.",
    },
    intermediate: {
        header: `> 🧑‍💻 **Intermediate issue** · ${skillWord("intermediate")} — a larger task that reaches more than one part of the project, with design decisions to own.`,
        step: "**Propose your approach** in a comment here before you write code. Early feedback saves rework.",
    },
    advanced: {
        header: `> 🧑‍🔬 **Advanced issue** · ${skillWord("advanced")} — architectural or core work for a contributor who knows this project well. The solution itself may need discovering.`,
        step: "**Propose your design** in a comment here before you build: the approach, the alternatives, and what it affects.",
    },
};

/** The built-in footer: the claim step only where the repository maps the command that makes one. */
function builtInFooter(tier: Skill, issue: number, canClaim: boolean): string {
    const steps = [
        ...(canClaim
            ? [
                  `**Claim it:** comment ${commandWord("assign")} here and wait to be assigned before you open a pull request.`,
              ]
            : []),
        "**Get oriented:** read this repository's contributing guide before you start.",
        TIER_WORDS[tier].step,
        `**Open a pull request** whose description says \`Closes #${String(issue)}\`.`,
    ];
    const numbered = steps.map((step, index) => `${String(index + 1)}. ${step}`);
    return [
        "## How to work on this",
        "",
        ...numbered,
        "",
        "**Stuck?** Comment here with what you have tried.",
    ].join("\n");
}

/** A maintainer's own lines as one block of text: joined as written, and notifying nobody. */
const stated = (lines: readonly string[]): string => lines.map(quiet).join("\n");

/** What a repository wrote for one tier; an empty list keeps the built-in words. */
export interface OwnWords {
    readonly header: readonly string[];
    readonly footer: readonly string[];
}

/** The header and footer written around an issue's text for its one skill tier. */
export function headerAndFooter(
    tier: Skill,
    own: OwnWords,
    issue: number,
    canClaim: boolean,
): { readonly header: string; readonly footer: string } {
    return {
        header: own.header.length > 0 ? stated(own.header) : TIER_WORDS[tier].header,
        footer: own.footer.length > 0 ? stated(own.footer) : builtInFooter(tier, issue, canClaim),
    };
}
