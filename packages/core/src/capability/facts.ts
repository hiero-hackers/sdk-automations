/**
 * The judgements any capability makes over a fact record, and the vocabulary
 * every capability states them in. No settings of any kind live here.
 */

import { SKILL_TIERS, type MappableMeaning, type Skill } from "../config/index.ts";
import { observedMeaningsOf, type ObservedModes } from "../safety/index.ts";
import {
    closureOf,
    ISSUE_EDGES,
    isPausedByProjection,
    PR_EDGES,
    type Edge,
    type TransitionCause,
} from "../workflow/index.ts";
import {
    UNREAD,
    type AssigneeClock,
    type CommitAttestation,
    type Facts,
    type PullRequestFacts,
    type ResolverAnswer,
    type ResolverInput,
    type ResolverOutput,
    type ReviewActivity,
    type Unread,
} from "../catalogue.ts";

// ─── The three stops ─────────────────────────────────────────────────

/** A closed issue and a merged pull request have both left (D59). */
export function isOpen(facts: Facts): boolean {
    return closureOf(facts.position) === null;
}

/**
 * A paused item's clocks all stop; whether a pause exempts is the repository's
 * to say, so read this only alongside your own exemption setting.
 */
export function isPaused(facts: Facts): boolean {
    return isPausedByProjection(facts.position);
}

/** A conflicted item has no position to judge, and the platform refuses it anyway. */
export function isConflicted(facts: Facts): boolean {
    return facts.position.kind === "conflict";
}

/** Every mapped meaning the record's projection carried, both branches. */
export function meaningsOf(facts: Facts): readonly MappableMeaning[] {
    return observedMeaningsOf<MappableMeaning>(facts.position);
}

/** The two review facts the outstanding rule reads. */
type ChangeRequestFacts = Pick<
    Exclude<PullRequestFacts["review"], Unread>,
    "changesRequestedAt" | "lastCommitAt"
>;

/** A change request is outstanding until a commit newer than it hands the wait back (D241). */
export function changesOutstanding(review: ChangeRequestFacts): boolean {
    const requested = review.changesRequestedAt;
    if (requested === null) return false;
    return review.lastCommitAt === null || review.lastCommitAt.getTime() <= requested.getTime();
}

/** Which pull-request modes this record READ; one nobody read is left out, not `false`. */
export function modesOf(facts: Facts): ObservedModes {
    if (facts.kind !== "pullRequest") return {};
    return {
        ...(facts.readiness === UNREAD ? {} : { draft: facts.readiness.draft }),
        ...(facts.review === UNREAD ? {} : { changesRequested: changesOutstanding(facts.review) }),
    };
}

// ─── Counting completions ────────────────────────────────────────────

/** A tier's place in core's order, easiest first. */
const rank = (tier: Skill): number => SKILL_TIERS.indexOf(tier);

/** The hardest tier in a list: an issue carrying two is the harder one's (D272). */
export function highest(tiers: readonly Skill[]): Skill | null {
    return tiers.reduce<Skill | null>(
        (top, tier) => (top === null || rank(tier) > rank(top) ? tier : top),
        null,
    );
}

/** What one person completed: each tier that has a completion, easiest first, and those with none. */
export interface Completions {
    readonly total: number;
    readonly tiers: readonly { readonly tier: Skill; readonly count: number }[];
    readonly unlabelled: number;
}

/** Completed issues counted once each, at the hardest tier one carries (D272). */
export function tallyCompletions(
    closed: readonly { readonly skills: readonly Skill[] }[],
): Completions {
    const hardest = closed.map(({ skills }) => highest(skills));
    const counted = SKILL_TIERS.map((tier) => ({
        tier,
        count: hardest.filter((each) => each === tier).length,
    }));
    return {
        total: closed.length,
        tiers: counted.filter(({ count }) => count > 0),
        unlabelled: hardest.filter((each) => each === null).length,
    };
}

// ─── Moving an item ──────────────────────────────────────────────────

/** The cause for moving this item to `meaning`, or `null` when the map draws no such edge (D5). */
export function moveTo(facts: Facts, meaning: MappableMeaning): TransitionCause | null {
    if (facts.position.kind === "conflict") return null;
    const from: string | null = facts.position.state.meaning;
    const edges: readonly Edge<string, TransitionCause>[] =
        facts.kind === "issue" ? ISSUE_EDGES : PR_EDGES;
    return edges.find((edge) => edge.from === from && edge.to === meaning)?.causes[0] ?? null;
}

// ─── Who is a person ─────────────────────────────────────────────────

/** The one question `people` asks, and the whole of what it is handed. */
export interface ActorLookup {
    resolve(
        query: "isAutomationActor",
        input: ResolverInput<"isAutomationActor">,
    ): Promise<ResolverAnswer<ResolverOutput<"isAutomationActor">>>;
}

/** The assignees a capability may act on: never a bot, never an unanswerable login (D51). */
export async function people(
    platform: ActorLookup,
    assignees: readonly AssigneeClock[],
): Promise<readonly AssigneeClock[]> {
    const found: AssigneeClock[] = [];
    for (const assignee of assignees) {
        const isBot = await platform.resolve("isAutomationActor", { login: assignee.login });
        if (!isBot.ok || isBot.value) continue;
        found.push(assignee);
    }
    return found;
}

// ─── The clocks ──────────────────────────────────────────────────────

/** One hour, in milliseconds. */
export const HOUR_MS = 60 * 60 * 1000;

const HOURS_PER_DAY = 24;

export interface Clock {
    readonly idleSince: Date;
    readonly idleHours: number;
}

/** A pull request with the two groups its clock reads, both of them read. */
export interface PullRequestClockFacts {
    readonly assignees: Exclude<PullRequestFacts["assignees"], Unread>;
    readonly review: Exclude<PullRequestFacts["review"], Unread>;
}

/** The clock's start: the state's beginning, moved forward by any later reset. */
function startedAt(base: Date, resets: readonly (Date | null)[]): Date {
    const newest = latestOf(resets);
    return newest !== null && newest.getTime() > base.getTime() ? newest : base;
}

function clockFrom(idleSince: Date, observedAt: Date): Clock {
    return {
        idleSince,
        idleHours: Math.floor((observedAt.getTime() - idleSince.getTime()) / HOUR_MS),
    };
}

/**
 * One assignee's own clock: their assignment, reset by their own `/working`.
 * It never starts before `notBefore`, the file's `since` (D255).
 */
export function assigneeClock(
    assignee: AssigneeClock,
    observedAt: Date,
    notBefore: Date | null,
): Clock {
    return clockFrom(
        startedAt(assignee.assignedAt, [assignee.lastWorkingAt, notBefore]),
        observedAt,
    );
}

/**
 * A pull request's one clock: the reason's start, reset by a commit or any `/working` on it.
 * It never starts before `notBefore`, the file's `since` (D255).
 */
export function pullRequestClock(
    facts: PullRequestClockFacts,
    reason: keyof PullRequestClockFacts["review"]["reapableSince"],
    observedAt: Date,
    notBefore: Date | null,
): Clock {
    return clockFrom(
        startedAt(facts.review.reapableSince[reason], [
            facts.review.lastCommitAt,
            ...facts.assignees.map((assignee) => assignee.lastWorkingAt),
            notBefore,
        ]),
        observedAt,
    );
}

/** What the reviewers' clock reads: the pull request's own dates beside the review activity. */
export interface ReviewTurn {
    readonly author: string;
    readonly openedAt: Date;
    readonly lastCommitAt: Date | null;
    readonly activity: ReviewActivity;
}

/**
 * The reviewers' clock: reset by a ready mark, a review request, a commit, or a review that is
 * not the author's own. It never starts before `notBefore`, the file's `since` (D255, D278).
 */
export function reviewersClock(turn: ReviewTurn, observedAt: Date, notBefore: Date | null): Clock {
    const author = turn.author.toLowerCase();
    const reviewed = turn.activity.reviewed
        .filter(({ login }) => login?.toLowerCase() !== author)
        .map(({ at }) => at);
    return clockFrom(
        startedAt(turn.openedAt, [
            turn.activity.readyAt,
            turn.activity.requestedAt,
            turn.lastCommitAt,
            ...reviewed,
            notBefore,
        ]),
        observedAt,
    );
}

export function latestOf(instants: readonly (Date | null)[]): Date | null {
    let newest: Date | null = null;
    for (const instant of instants) {
        if (instant !== null && (newest === null || instant.getTime() > newest.getTime())) {
            newest = instant;
        }
    }
    return newest;
}

/** When its author last touched a pull request: its opening or its newest commit (D255). */
export function lastTouched(openedAt: Date, commits: readonly CommitAttestation[]): Date {
    let newest = openedAt;
    for (const { committedAt } of commits) {
        // Stryker disable next-line EqualityOperator: at a tie the kept and the replacing Date are equal values.
        if (committedAt.getTime() > newest.getTime()) newest = committedAt;
    }
    return newest;
}

// ─── The words a warning is written in ───────────────────────────────

/** The people a sentence addresses, in the spelling GitHub notifies on. */
export const mentions = (logins: readonly string[]): string =>
    logins.map((login) => `@${login}`).join(", ");

/** What DOES something in quoted untrusted text; a backslash escapes each in CommonMark. */
const ACTIVE_MARKDOWN = /[\\`*_[\]()<>&|~#!]/g;

/** GitHub stops linking a mention when anything at all sits after the `@`. */
const ZERO_WIDTH_SPACE = "​";

/** Where GitHub links a bare address from: a scheme's `//`, and the dot of `www.`. */
const ADDRESS_START = /(?<=:)(?=\/\/)|(?<=www)(?=\.)/gi;

const QUOTED_LIMIT = 120;

/** Untrusted text, rendered so that it says something and does nothing. */
export function inert(text: string): string {
    const oneLine = text.replace(/\s+/gu, " ").trim();
    const capped = oneLine.length > QUOTED_LIMIT ? `${oneLine.slice(0, QUOTED_LIMIT)}…` : oneLine;
    return capped
        .replace(ACTIVE_MARKDOWN, (char) => `\\${char}`)
        .replace(ADDRESS_START, ZERO_WIDTH_SPACE)
        .replaceAll("@", `@${ZERO_WIDTH_SPACE}`);
}

/** An `@` GitHub reads as a mention: it opens a name, outside an address and after no word. */
const MENTION = /(?<!\w|:\/\/\S*)@(?=[A-Za-z0-9])/g;

/** A maintainer's own line, its links as written: it names people and notifies nobody. */
export const quiet = (line: string): string => line.replace(MENTION, `@${ZERO_WIDTH_SPACE}`);

/** The deadline a warning names: UTC, with the hour only when the grace is under a day. */
export function on(deadline: Date, graceHours: number): string {
    const iso = deadline.toISOString();
    return graceHours < HOURS_PER_DAY
        ? `**${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC**`
        : `**${iso.slice(0, 10)}**`;
}

/** A duration in the words a sentence to a contributor uses — "14 days", not `14d`. */
export function lasting(hours: number): string {
    const [count, noun] =
        hours !== 0 && hours % HOURS_PER_DAY === 0
            ? [hours / HOURS_PER_DAY, "day"]
            : [hours, "hour"];
    return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** The two sentences the platform keeps rather than posts (architecture.md §5). */
export const CANCELLED_BY = "a commit or a /working comment";
export const REVERSES_WITH = "re-assign / reopen";
