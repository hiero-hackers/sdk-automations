/**
 * What prDashboard decides, and what it refuses to decide: a resolver that
 * cannot answer is an undetermined row, never a pass, and never a fail.
 */

import { describe, expect, it } from "vitest";
import {
    handleFor,
    parseConfig,
    projectCapabilityView,
    type PrMeaning,
    type Projection,
    type ResolverAnswer,
    type ResolverName,
    type ResolverSource,
    type WorkItemState,
} from "@hiero-hackers/automation-core";
import { prDashboard, prDashboardDeclaration } from "./capability.ts";
import {
    configEnabling,
    factsFor,
    OBSERVED_AT,
    REPOSITORY,
    sweptPullRequest,
    webhookPullRequest,
} from "@hiero-hackers/automation-core/author/testing";

const ITEM = { kind: "pullRequest", number: 12 } as const;
const ISSUE_11 = { kind: "issue", number: 11 } as const;
const ISSUE_9 = { kind: "issue", number: 9 } as const;
const OPENED = new Date("2026-07-01T00:00:00.000Z");
const COMMITTED = new Date("2026-07-03T00:00:00.000Z");
/** A change request the one commit answers, and one made after it. */
const ANSWERED = new Date("2026-07-02T00:00:00.000Z");
const STANDING = new Date("2026-07-04T00:00:00.000Z");

const view = (settings: Readonly<Record<string, unknown>>) =>
    projectCapabilityView(
        prDashboard.declaration,
        configEnabling(["prDashboard"], [prDashboard.declaration], { prDashboard: settings }),
    );

const on = { enabled: true } as const;
const everything = view({
    checks: {
        dcoSignoff: on,
        gpgSignature: on,
        mergeConflicts: on,
        linkedIssues: { enabled: true, assignedIssues: on },
    },
});
const linksOnly = view({ checks: { linkedIssues: on } });

const pullRequest = (state: Partial<WorkItemState<PrMeaning>> = {}, draft = false) =>
    factsFor(
        prDashboard.declaration,
        webhookPullRequest({
            item: ITEM,
            readiness: { draft, openedAt: OPENED },
            position: {
                kind: "position",
                state: { meaning: null, blocked: false, closedBy: null, ...state },
                ignored: [],
            } satisfies Projection<PrMeaning>,
        }),
    );

const commit = (sha: string, summary: string, over: Partial<Commit> = {}): Commit => ({
    sha,
    summary,
    signedOff: true,
    verified: true,
    committedAt: COMMITTED,
    merge: false,
    ...over,
});
interface Commit {
    sha: string;
    summary: string;
    signedOff: boolean;
    verified: boolean;
    committedAt: Date;
    merge: boolean;
}

const RATE_LIMITED: ResolverAnswer<never> = {
    ok: false,
    reason: "rateLimited",
    detail: "secondary rate limit on this installation",
};

const COMMITS = [commit("abc1234def", "fix: handle empty payload")];

/**
 * A source answering each resolver by name; an unlisted one is rate limited.
 * The three every evaluation asks default to a person, one clean commit and no change request.
 */
function answers(
    scripted: Partial<Record<ResolverName, unknown>>,
    asked: { query: string; input: unknown }[] = [],
): ResolverSource {
    const script = {
        isAutomationActor: false,
        commitAttestations: COMMITS,
        changesRequested: null,
        ...scripted,
    };
    return async (query, input) => {
        asked.push({ query, input });
        const answer = script[query];
        return await Promise.resolve(
            (answer === undefined ? RATE_LIMITED : { ok: true, value: answer }) as never,
        );
    };
}

/** Everything answered, every check passing. */
const CLEAN: Partial<Record<ResolverName, unknown>> = {
    commitAttestations: COMMITS,
    mergeability: true,
    linkedIssues: [ISSUE_11],
    assigneesOf: ["opener"],
};

const evaluate = async (
    config: ReturnType<typeof view>,
    source: ResolverSource,
    facts = pullRequest(),
) => {
    const handle = handleFor(prDashboardDeclaration, facts, source);
    const intents = await prDashboard.evaluate(facts, config, handle);
    const first = intents[0]?.desired;
    return {
        intents,
        handle,
        body: first !== undefined && "body" in first ? first.body : null,
        label: intents.find((intent) => intent.operation === "applyMappedLabel")?.desired ?? null,
    };
};

/** A document mapping the two positions the verdict may set, beside the harness's own. */
const MAPPED = {
    labels: {
        awaitingTriage: "status: triage",
        blocked: "blocked",
        needsReview: "status: needs review",
        needsRevision: "status: needs revision",
    },
};
const labelling = (listed: readonly string[], checks: Readonly<Record<string, unknown>>) =>
    projectCapabilityView(
        prDashboard.declaration,
        configEnabling(
            ["prDashboard"],
            [prDashboard.declaration],
            { prDashboard: { checks, applyLabels: listed } },
            MAPPED,
        ),
    );
const BOTH = ["needsRevision", "needsReview"] as const;
const LINKS = { linkedIssues: on };

describe("prDashboard", () => {
    /** `claims.closed` is `false` rather than absent: an omitted claim is vacuous. */
    it("asks for one managed comment on the observed pull request, claiming it is open", async () => {
        const { intents } = await evaluate(linksOnly, answers({ linkedIssues: [] }));
        expect(intents).toEqual([
            {
                capability: "prDashboard",
                repository: REPOSITORY,
                item: ITEM,
                operation: "postManagedComment",
                desired: {
                    kind: "summary",
                    body: [
                        "Hey @opener 👋 Thanks for the PR!",
                        "**Waiting on you** — This repository requires all of these checks to pass before review.",
                        "❌ **Issue link** — This pull request does not reference an issue. Adding a closing reference keeps the issue and the pull request in step.",
                    ].join("\n\n"),
                },
                claims: { meaningsPresent: [], meaningsAbsent: [], closed: false },
                cause: { cause: "pullRequestChecked", observedAt: OBSERVED_AT },
                explanation: {
                    capability: "prDashboard",
                    summary: "Reported the quality checks on this pull request.",
                    detail: ["linkedIssues: fail"],
                },
                grace: null,
                touchedAt: COMMITTED,
                idempotencyKey: expect.any(String),
            },
        ]);
    });

    /** The dashboard stands when the checks pass, so a fixed failure is updated, not left. */
    it("renders every enabled check, in the design's order, when all pass", async () => {
        const { body, handle } = await evaluate(everything, answers(CLEAN));
        expect(body).toBe(
            [
                "Hey @opener 👋 Thanks for the PR!",
                "**Waiting on reviewers** — Every check passes.",
                "✅ **DCO sign-off** — Every commit carries a sign-off.",
                "✅ **GPG signature** — Every commit has a verified signature.",
                "✅ **Merge conflicts** — This branch merges cleanly.",
                "✅ **Issue link** — Linked to #11.",
                "✅ **Assignment** — You are assigned to every linked issue.",
            ].join("\n\n"),
        );
        expect(handle.explanations).toEqual([]);
    });

    it("lists the commits that fail each commit check, with hostile subjects rendered inert", async () => {
        const commits = [
            commit("1111111aaa", "feat: hi @bob `rm -rf` *now*", {
                signedOff: false,
                verified: false,
            }),
            commit("2222222bbb", "Merge branch 'main'", { signedOff: false, merge: true }),
            commit("3333333ccc", "fix: fine"),
        ];
        const { body } = await evaluate(
            view({
                checks: {
                    dcoSignoff: { enabled: true, guide: "https://example.test/signing" },
                    gpgSignature: on,
                },
            }),
            answers({ commitAttestations: commits }),
        );
        expect(body).toBe(
            [
                "Hey @opener 👋 Thanks for the PR!",
                "**Waiting on you** — This repository requires all of these checks to pass before review.",
                // The merge commit is GitHub's own and exempt from DCO.
                "❌ **DCO sign-off** — These commits carry no `Signed-off-by` trailer:\n`1111111` feat: hi @​bob \\`rm -rf\\` \\*now\\*\nSee the guide: https://example.test/signing",
                // Merges are judged for a signature like any other commit.
                "❌ **GPG signature** — These commits have no verified signature:\n`1111111` feat: hi @​bob \\`rm -rf\\` \\*now\\*",
            ].join("\n\n"),
        );
    });

    it("renders one row when only one commit check is enabled", async () => {
        const commits = [commit("1111111aaa", "chore: unsigned", { signedOff: false })];
        const dco = await evaluate(
            view({ checks: { dcoSignoff: on } }),
            answers({ commitAttestations: commits }),
        );
        expect(dco.body).toContain("❌ **DCO sign-off**");
        expect(dco.body).not.toContain("GPG");
        const gpg = await evaluate(
            view({ checks: { gpgSignature: on } }),
            answers({ commitAttestations: commits }),
        );
        expect(gpg.body).toContain("✅ **GPG signature**");
        expect(gpg.body).not.toContain("DCO");
    });

    it("reads the commits once for both commit checks, and asks each resolver about the pull request", async () => {
        const asked: { query: string; input: unknown }[] = [];
        await evaluate(everything, answers(CLEAN, asked));
        expect(asked).toEqual([
            { query: "isAutomationActor", input: { login: "opener" } },
            { query: "commitAttestations", input: { item: ITEM } },
            { query: "mergeability", input: { item: ITEM } },
            { query: "linkedIssues", input: { item: ITEM } },
            { query: "assigneesOf", input: { item: ISSUE_11 } },
            { query: "changesRequested", input: { item: ITEM } },
        ]);
    });

    it("fails the merge check on a branch GitHub cannot merge", async () => {
        const { body } = await evaluate(
            view({ checks: { mergeConflicts: on } }),
            answers({ mergeability: false }),
        );
        expect(body).toContain(
            "❌ **Merge conflicts** — This branch has conflicts with its base branch.",
        );
    });

    it("shows the merge guide only for confirmed conflicts", async () => {
        const configured = view({
            checks: {
                mergeConflicts: { enabled: true, guide: "https://example.test/merge" },
                linkedIssues: on,
            },
        });
        const conflict = await evaluate(
            configured,
            answers({ mergeability: false, linkedIssues: [] }),
        );
        expect(conflict.body).toContain("base branch.\nSee the guide: https://example.test/merge");
        for (const mergeability of [true, undefined]) {
            const result = await evaluate(configured, answers({ mergeability, linkedIssues: [] }));
            expect(result.body).not.toContain("https://example.test/merge");
        }
    });

    /** D51: GitHub still computing is neither a conflict nor an all-clear. */
    it("renders a merge check GitHub has not resolved as undetermined, withholding the all-clear", async () => {
        const { body, handle } = await evaluate(
            everything,
            answers({
                ...CLEAN,
                mergeability: undefined,
            }),
        );
        expect(body).toContain(
            "⏳ **Merge conflicts** — GitHub has not said yet whether this branch merges cleanly.",
        );
        expect(body).toContain(
            "**Still checking** — A check could not run this time. It runs again on the next update to this pull request.",
        );
        expect(body).not.toContain("Every check passes");
        expect(handle.explanations).toEqual([
            {
                capability: "prDashboard",
                summary: "The mergeConflicts check could not run: a resolver could not answer.",
                detail: [
                    "resolver reason: rateLimited",
                    "secondary rate limit on this installation",
                ],
            },
        ]);
    });

    it("names the linked issues the author is not assigned to", async () => {
        const { body } = await evaluate(
            view({
                checks: {
                    linkedIssues: {
                        enabled: true,
                        assignedIssues: { enabled: true, guide: "https://example.test/assign" },
                    },
                },
            }),
            async (query, input) =>
                await Promise.resolve(
                    (query === "isAutomationActor"
                        ? { ok: true, value: false }
                        : query === "commitAttestations"
                          ? { ok: true, value: COMMITS }
                          : query === "changesRequested"
                            ? { ok: true, value: null }
                            : query === "linkedIssues"
                              ? { ok: true, value: [ISSUE_9, ISSUE_11] }
                              : {
                                    ok: true,
                                    value:
                                        (input as { item: { number: number } }).item.number === 11
                                            ? ["opener"]
                                            : ["someone"],
                                }) as never,
                ),
        );
        expect(body).toBe(
            [
                "Hey @opener 👋 Thanks for the PR!",
                "**Waiting on you** — This repository requires all of these checks to pass before review.",
                "✅ **Issue link** — Linked to #9, #11.",
                "❌ **Assignment** — You are not assigned to #9.\nSee the guide: https://example.test/assign",
            ].join("\n\n"),
        );
    });

    /** Nothing linked is a failure to act on, not a wait. */
    it("fails the assignment check while no issue is linked, asking nobody's assignees", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const { body, handle } = await evaluate(
            view({
                checks: {
                    linkedIssues: {
                        enabled: true,
                        assignedIssues: { enabled: true, guide: "https://example.test/assign" },
                    },
                },
            }),
            answers({ linkedIssues: [] }, asked),
        );
        expect(body).toContain(
            "❌ **Assignment** — No issue is linked, so we cannot tell whether you are assigned to it. Link the issue this pull request closes to check assignment.\nSee the guide: https://example.test/assign",
        );
        expect(asked.map(({ query }) => query)).toEqual([
            "isAutomationActor",
            "commitAttestations",
            "linkedIssues",
            "changesRequested",
        ]);
        expect(handle.explanations).toEqual([]);
    });

    it("matches the author to an assignee regardless of login case", async () => {
        const { body } = await evaluate(
            view({ checks: { linkedIssues: { enabled: true, assignedIssues: on } } }),
            answers({ linkedIssues: [ISSUE_11], assigneesOf: ["OPENER"] }),
        );
        expect(body).toContain("✅ **Assignment**");
    });

    it("renders an unreadable assignee list as undetermined", async () => {
        const { body, handle } = await evaluate(
            view({ checks: { linkedIssues: { enabled: true, assignedIssues: on } } }),
            answers({ linkedIssues: [ISSUE_11] }),
        );
        expect(body).toContain(
            "⏳ **Assignment** — The linked issues' assignees could not be read this time.",
        );
        expect(handle.explanations.map((e) => e.summary)).toEqual([
            "The assignedIssues check could not run: a resolver could not answer.",
        ]);
    });

    /** One unanswered read explains once; the row that depends on it is undetermined in silence. */
    it("renders both link rows undetermined when the links cannot be read, explaining once", async () => {
        const { body, handle } = await evaluate(
            everything,
            answers({ ...CLEAN, linkedIssues: undefined }),
        );
        expect(body).toContain(
            "⏳ **Issue link** — The linked issues could not be read this time.",
        );
        expect(body).toContain(
            "⏳ **Assignment** — The linked issues' assignees could not be read this time.",
        );
        expect(handle.explanations.map((e) => e.summary)).toEqual([
            "The linkedIssues check could not run: a resolver could not answer.",
        ]);
    });

    it("renders both commit checks undetermined when the commits cannot be read", async () => {
        const { body } = await evaluate(
            everything,
            answers({
                ...CLEAN,
                commitAttestations: undefined,
            }),
        );
        expect(body).toContain("⏳ **DCO sign-off** — The commits could not be read this time.");
        expect(body).toContain("⏳ **GPG signature** — The commits could not be read this time.");
    });

    /** A dashboard of question marks helps nobody: nothing is posted, and the operator is told. */
    it("skips, posting nothing and never asking the reviews, when no enabled check could run", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const { intents, handle } = await evaluate(linksOnly, answers({}, asked));
        expect(intents).toEqual([]);
        expect(asked.map(({ query }) => query)).not.toContain("changesRequested");
        expect(handle.skipped).toBe(false);
        expect(handle.explanations).toEqual([
            {
                capability: "prDashboard",
                summary: "The linkedIssues check could not run: a resolver could not answer.",
                detail: [
                    "resolver reason: rateLimited",
                    "secondary rate limit on this installation",
                ],
            },
            {
                capability: "prDashboard",
                summary: "Skipped: no enabled check could run.",
                detail: ["linkedIssues: undetermined"],
            },
        ]);
    });

    /** The guide is where the design puts it: on the failure, and nowhere else. */
    it("ends the failing check with the guide the repository configured, and a passing one without", async () => {
        const withGuide = view({
            checks: { linkedIssues: { enabled: true, guide: "https://example.test/linking" } },
        });
        const failing = await evaluate(withGuide, answers({ linkedIssues: [] }));
        expect(failing.body).toContain("in step.\nSee the guide: https://example.test/linking");
        const passing = await evaluate(withGuide, answers({ linkedIssues: [ISSUE_11] }));
        expect(passing.body).not.toContain("guide");
    });

    /**
     * A check runs only where a repository wrote `enabled: true`. The throwing
     * resolver proves an unasked question rather than a discarded answer.
     */
    it("runs no check for a repository that enables none, and never asks", async () => {
        const unreachable: ResolverSource = () => {
            throw new Error("a parked check asks nothing");
        };
        expect((await evaluate(view({}), unreachable)).intents).toEqual([]);
        const parked = await evaluate(
            view({ checks: { linkedIssues: { enabled: false }, mergeConflicts: {} } }),
            unreachable,
        );
        expect(parked.intents).toEqual([]);
        expect(parked.handle.explanations).toEqual([]);
    });

    /** The spec IS the schema, so the names a maintainer writes are pinned. */
    it("declares the checks a repository may switch on, each parked until enabled", () => {
        expect(Object.keys(prDashboard.declaration.settings)).toEqual([
            "checks",
            "applyLabels",
            "remindReviewers",
            "authorRecord",
        ]);
        expect(view({}).settings).toEqual({
            checks: {
                dcoSignoff: { enabled: false },
                gpgSignature: { enabled: false },
                mergeConflicts: { enabled: false },
                linkedIssues: { enabled: false },
            },
            applyLabels: [],
            remindReviewers: { enabled: false },
            authorRecord: { enabled: false },
        });
        expect(linksOnly.settings.checks.linkedIssues).toEqual({
            enabled: true,
            guide: null,
            assignedIssues: { enabled: false },
        });
    });

    /** Phase 3: the sweep re-evaluates every open pull request, so a base that moved is rechecked within the hour. */
    it("rechecks a swept pull request exactly as a delivered one", async () => {
        const swept = factsFor(
            prDashboard.declaration,
            sweptPullRequest({ item: ITEM, readiness: { draft: false, openedAt: OPENED } }),
        );
        const { intents, body } = await evaluate(
            view({ checks: { mergeConflicts: on } }),
            answers({ mergeability: false }),
            swept,
        );
        expect(intents).toHaveLength(1);
        expect(intents[0]?.cause).toEqual({ cause: "pullRequestChecked", observedAt: OBSERVED_AT });
        expect(body).toContain("❌ **Merge conflicts**");
    });

    /** The file's `since` judges the touch, so every intent states it and none is keyed by it (D255). */
    it("dates both intents at the newest commit, or at the opening when that is later", async () => {
        const newest = new Date("2026-07-09T00:00:00.000Z");
        const pushed = await evaluate(
            labelling(BOTH, LINKS),
            answers({
                linkedIssues: [],
                commitAttestations: [
                    commit("a1", "one"),
                    commit("b2", "two", { committedAt: newest }),
                ],
            }),
        );
        expect(pushed.intents.map((intent) => intent.touchedAt)).toEqual([newest, newest]);
        const stale = new Date("2026-06-01T00:00:00.000Z");
        const opened = await evaluate(
            labelling(BOTH, LINKS),
            answers({
                linkedIssues: [],
                commitAttestations: [commit("a1", "one", { committedAt: stale })],
            }),
        );
        expect(opened.intents.map((intent) => intent.touchedAt)).toEqual([OPENED, OPENED]);
        expect(opened.intents.map((intent) => intent.idempotencyKey)).toEqual(
            pushed.intents.map((intent) => intent.idempotencyKey),
        );
    });

    it("dates the pull request from its opening when the commits cannot be read, and says so", async () => {
        const { intents, handle } = await evaluate(
            linksOnly,
            answers({ linkedIssues: [], commitAttestations: undefined }),
        );
        expect(intents.map((intent) => intent.touchedAt)).toEqual([OPENED]);
        expect(handle.explanations).toEqual([
            {
                capability: "prDashboard",
                summary: "Dated the pull request from its opening: its commits could not be read.",
                detail: [
                    "resolver reason: rateLimited",
                    "secondary rate limit on this installation",
                ],
            },
        ]);
    });

    /** The words ask a person to sign off and self-assign; a bot can do neither. */
    it("says nothing on a bot-authored pull request, and asks nothing else", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const { intents, handle } = await evaluate(
            everything,
            answers({ ...CLEAN, isAutomationActor: true }, asked),
        );
        expect(intents).toEqual([]);
        expect(asked.map(({ query }) => query)).toEqual(["isAutomationActor"]);
        expect(handle.explanations).toEqual([]);
    });

    it("reads each linked issue's assignees once, and only issues", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const { body } = await evaluate(
            view({ checks: { linkedIssues: { enabled: true, assignedIssues: on } } }),
            answers(
                {
                    linkedIssues: [ISSUE_11, ISSUE_11, { kind: "pullRequest", number: 3 }],
                    assigneesOf: ["opener"],
                },
                asked,
            ),
        );
        expect(asked.filter(({ query }) => query === "assigneesOf")).toEqual([
            { query: "assigneesOf", input: { item: ISSUE_11 } },
        ]);
        expect(body).toContain("✅ **Assignment**");
    });

    it("names at most twenty failing commits, then counts the rest", async () => {
        const commits = Array.from({ length: 25 }, (_, i) =>
            commit(`${String(i).padStart(7, "0")}abc`, `chore: ${String(i)}`, { signedOff: false }),
        );
        const { body } = await evaluate(
            view({ checks: { dcoSignoff: on } }),
            answers({ commitAttestations: commits }),
        );
        expect(body).toContain("`0000019` chore: 19\n…and 5 more");
        expect(body).not.toContain("chore: 20");
    });

    describe("labels (phase 2)", () => {
        it("asks for needsRevision on any failure, along the map's edge", async () => {
            const { intents, label } = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [] }),
            );
            expect(intents.map((intent) => intent.operation)).toEqual([
                "postManagedComment",
                "applyMappedLabel",
            ]);
            expect(label).toEqual({ meaning: "needsRevision", cause: "checksFailed" });
            expect(intents[1]?.explanation.summary).toBe(
                "Set the position to needsRevision from the checks' verdict.",
            );
        });

        it("asks for needsReview when every check passes on a pull request that is ready", async () => {
            const { label } = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [ISSUE_11] }),
            );
            expect(label).toEqual({ meaning: "needsReview", cause: "checksPassed" });
        });

        it("resolves a revision when the checks pass again", async () => {
            const { label } = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [ISSUE_11] }),
                pullRequest({ meaning: "needsRevision" }),
            );
            expect(label).toEqual({ meaning: "needsReview", cause: "revisionResolved" });
        });

        it("never asks for needsReview on a draft, and still posts the dashboard", async () => {
            const { intents, label } = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [ISSUE_11] }),
                pullRequest({}, true),
            );
            expect(intents).toHaveLength(1);
            expect(label).toBeNull();
        });

        it("asks nothing, and says nothing, of a pull request already in needsReview", async () => {
            const { label, handle } = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [ISSUE_11] }),
                pullRequest({ meaning: "needsReview" }),
            );
            expect(label).toBeNull();
            expect(handle.explanations).toEqual([]);
        });

        it("withholds needsReview while a check is undetermined, and still fails on a failure", async () => {
            const checks = { mergeConflicts: on, linkedIssues: on };
            const undetermined = await evaluate(
                labelling(BOTH, checks),
                answers({ linkedIssues: [ISSUE_11] }),
            );
            expect(undetermined.label).toBeNull();
            const failing = await evaluate(labelling(BOTH, checks), answers({ linkedIssues: [] }));
            expect(failing.label).toEqual({ meaning: "needsRevision", cause: "checksFailed" });
        });

        /** `readyToMerge` is the maintainers' step past review; passing checks never pull it back. */
        it("never asks for needsReview from readyToMerge, and still fails it on a failure", async () => {
            const ready = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [ISSUE_11] }),
                pullRequest({ meaning: "readyToMerge" }),
            );
            expect(ready.label).toBeNull();
            expect(ready.handle.explanations).toEqual([]);
            const failing = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [] }),
                pullRequest({ meaning: "readyToMerge" }),
            );
            expect(failing.label).toEqual({ meaning: "needsRevision", cause: "checksFailed" });
        });

        it("sets only the positions the repository listed", async () => {
            const { label } = await evaluate(
                labelling(["needsReview"], LINKS),
                answers({ linkedIssues: [] }),
            );
            expect(label).toBeNull();
        });

        /** The engine would refuse an edge the map does not draw; nothing is asked and the operator is told. */
        it("leaves a position the map cannot move, saying so", async () => {
            const already = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [] }),
                pullRequest({ meaning: "needsRevision" }),
            );
            expect(already.label).toBeNull();
            expect(already.handle.explanations.map((e) => e.summary)).toEqual([
                "Left the position alone: no edge on the workflow map moves this pull request to needsRevision.",
            ]);
            const conflicted = factsFor(
                prDashboard.declaration,
                webhookPullRequest({
                    item: ITEM,
                    readiness: { draft: false, openedAt: OPENED },
                    position: {
                        kind: "conflict",
                        positions: ["needsReview", "needsRevision"],
                        blocked: false,
                        closedBy: null,
                        ignored: [],
                    },
                }),
            );
            const conflict = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [] }),
                conflicted,
            );
            expect(conflict.intents).toHaveLength(1);
            expect(conflict.label).toBeNull();
        });

        it("tells the operator about a listed position it never sets, and sets the rest", async () => {
            const { label, handle } = await evaluate(
                labelling(["blocked", "needsRevision"], LINKS),
                answers({ linkedIssues: [] }),
            );
            expect(label).toEqual({ meaning: "needsRevision", cause: "checksFailed" });
            expect(handle.explanations).toEqual([
                {
                    capability: "prDashboard",
                    summary: "applyLabels names blocked, a position prDashboard never sets.",
                    detail: ["it sets needsRevision and needsReview only"],
                },
            ]);
        });

        /** Every meaning is mapped by default (D203); a name that is no meaning is refused with the file. */
        it("refuses a listed name that is no meaning", () => {
            const result = parseConfig(
                {
                    schemaVersion: 2,
                    capabilities: {
                        prDashboard: { enabled: true, applyLabels: ["nonsense"] },
                    },
                    mappings: { labels: { awaitingTriage: "status: triage" } },
                },
                { revision: "rev-labels", knownCapabilities: [prDashboard.declaration] },
            );
            expect(result.ok ? [] : result.errors.map((e) => `${e.code} @ ${e.path}`)).toEqual([
                "settingInvalid @ capabilities.prDashboard.applyLabels.0",
            ]);
        });
    });

    describe("the review (phase 4)", () => {
        const GREETING = "Hey @opener 👋 Thanks for the PR!";
        const LINKED = "✅ **Issue link** — Linked to #11.";
        const WAITING_ON_REVIEWERS = "**Waiting on reviewers** — Every check passes.";
        const CHANGES_REQUESTED = "**Waiting on you** — A reviewer has requested changes.";
        const CHECKS_FAILED =
            "**Waiting on you** — This repository requires all of these checks to pass before review.";
        const REVIEWS_UNREAD =
            "**Still checking** — The reviews could not be read this time. They are read again on the next update to this pull request.";
        const STANDING_ROW =
            "💬 **Review** — Changes were requested on 2026-07-04. Push a commit that addresses them and this pull request goes back to the reviewers.";
        const ANSWERED_ROW =
            "💬 **Review** — Changes were requested on 2026-07-02, and commits have been pushed since. Re-request the review so the reviewer knows it is ready for another look.";
        const passing = (review: Date | null | undefined) =>
            answers({ linkedIssues: [ISSUE_11], changesRequested: review });

        it("heads a standing change request Waiting on you, and asks for needsRevision by the review's cause", async () => {
            const { intents, body, label } = await evaluate(
                labelling(BOTH, LINKS),
                passing(STANDING),
            );
            expect(body).toBe([GREETING, CHANGES_REQUESTED, LINKED, STANDING_ROW].join("\n\n"));
            // From no position: the edge names the review, never a failed check.
            expect(label).toEqual({ meaning: "needsRevision", cause: "reviewRequestedChanges" });
            expect(intents.map((intent) => intent.explanation)).toEqual([
                {
                    capability: "prDashboard",
                    summary: "Reported the quality checks on this pull request.",
                    detail: ["linkedIssues: pass", "review: standing"],
                },
                {
                    capability: "prDashboard",
                    summary: "Set the position to needsRevision from a reviewer's change request.",
                    detail: [],
                },
            ]);
        });

        it("moves a pull request out of needsReview on the same cause", async () => {
            const { label } = await evaluate(
                labelling(BOTH, LINKS),
                passing(STANDING),
                pullRequest({ meaning: "needsReview" }),
            );
            expect(label).toEqual({ meaning: "needsRevision", cause: "reviewRequestedChanges" });
        });

        it("hands the wait back once a commit is newer than the request", async () => {
            const { intents, body, label } = await evaluate(
                labelling(BOTH, LINKS),
                passing(ANSWERED),
                pullRequest({ meaning: "needsRevision" }),
            );
            expect(body).toBe([GREETING, WAITING_ON_REVIEWERS, LINKED, ANSWERED_ROW].join("\n\n"));
            expect(label).toEqual({ meaning: "needsReview", cause: "revisionResolved" });
            expect(intents[0]?.explanation.detail).toEqual([
                "linkedIssues: pass",
                "review: answered",
            ]);
        });

        /** D241: only a NEWER commit answers; a tie leaves the wait with the author. */
        it("leaves a request standing against a commit dated the same instant, or no commit at all", async () => {
            const tied = await evaluate(labelling(BOTH, LINKS), passing(COMMITTED));
            expect(tied.label).toEqual({
                meaning: "needsRevision",
                cause: "reviewRequestedChanges",
            });
            const empty = await evaluate(
                labelling(BOTH, LINKS),
                answers({
                    linkedIssues: [ISSUE_11],
                    commitAttestations: [],
                    changesRequested: ANSWERED,
                }),
            );
            expect(empty.body).toContain(CHANGES_REQUESTED);
        });

        it("judges by the newest commit, wherever GitHub lists it", async () => {
            const old = commit("a1", "one", { committedAt: OPENED });
            const fresh = commit("b2", "two", {
                committedAt: new Date("2026-07-09T00:00:00.000Z"),
            });
            for (const commits of [
                [old, fresh],
                [fresh, old],
            ]) {
                const { body } = await evaluate(
                    linksOnly,
                    answers({
                        linkedIssues: [ISSUE_11],
                        commitAttestations: commits,
                        changesRequested: STANDING,
                    }),
                );
                expect(body).toContain(WAITING_ON_REVIEWERS);
                expect(body).toContain("and commits have been pushed since");
            }
        });

        it("reports no review once none stands, in the comment or to the operator", async () => {
            const { intents, body } = await evaluate(linksOnly, passing(null));
            expect(body).not.toContain("**Review**");
            expect(intents[0]?.explanation.detail).toEqual(["linkedIssues: pass"]);
        });

        it("renders the headline and the review row for a repository that applies no label", async () => {
            const { intents, body } = await evaluate(linksOnly, passing(STANDING));
            expect(intents).toHaveLength(1);
            expect(body).toContain(CHANGES_REQUESTED);
            expect(body).toContain(STANDING_ROW);
        });

        it("lets a failing check outrank the review: its cause, its headline, both rows", async () => {
            const { body, label } = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [], changesRequested: STANDING }),
                pullRequest({ meaning: "needsReview" }),
            );
            expect(label).toEqual({ meaning: "needsRevision", cause: "checksFailed" });
            expect(body).toContain(CHECKS_FAILED);
            expect(body).not.toContain(CHANGES_REQUESTED);
            expect(body).toContain("❌ **Issue link**");
            expect(body).toContain(STANDING_ROW);
        });

        it("lets a standing change request outrank an undetermined check", async () => {
            const { body, label } = await evaluate(
                labelling(BOTH, { mergeConflicts: on, linkedIssues: on }),
                passing(STANDING),
            );
            expect(body).toContain(CHANGES_REQUESTED);
            expect(label).toEqual({ meaning: "needsRevision", cause: "reviewRequestedChanges" });
        });

        /** A maintainer's step past review is theirs: only a failing check moves it. */
        it("leaves readyToMerge alone under a change request, heading it Ready to merge", async () => {
            const { body, label, handle } = await evaluate(
                labelling(BOTH, LINKS),
                passing(STANDING),
                pullRequest({ meaning: "readyToMerge" }),
            );
            expect(body).toBe(
                [
                    GREETING,
                    "**Ready to merge** — This pull request has been marked ready to merge.",
                    LINKED,
                    STANDING_ROW,
                ].join("\n\n"),
            );
            expect(label).toBeNull();
            expect(handle.explanations).toEqual([]);
        });

        it("says so when a change request finds the pull request already in needsRevision", async () => {
            const { label, handle } = await evaluate(
                labelling(BOTH, LINKS),
                passing(STANDING),
                pullRequest({ meaning: "needsRevision" }),
            );
            expect(label).toBeNull();
            expect(handle.explanations.map((e) => e.summary)).toEqual([
                "Left the position alone: no edge on the workflow map moves this pull request to needsRevision.",
            ]);
        });

        it("labels a draft a reviewer sent back, and heads a clean draft Draft", async () => {
            const sentBack = await evaluate(
                labelling(BOTH, LINKS),
                passing(STANDING),
                pullRequest({}, true),
            );
            expect(sentBack.label).toEqual({
                meaning: "needsRevision",
                cause: "reviewRequestedChanges",
            });
            const clean = await evaluate(
                labelling(BOTH, LINKS),
                passing(null),
                pullRequest({}, true),
            );
            expect(clean.body).toBe(
                [
                    GREETING,
                    "**Draft** — Every check passes. Mark this pull request ready for review when you want a review.",
                    LINKED,
                ].join("\n\n"),
            );
            expect(clean.label).toBeNull();
        });

        it("heads a draft Still checking while a check is undetermined, and Ready to merge past a draft", async () => {
            const waiting = await evaluate(
                view({ checks: { mergeConflicts: on, linkedIssues: on } }),
                passing(null),
                pullRequest({}, true),
            );
            expect(waiting.body).toContain("**Still checking** — A check could not run this time.");
            expect(waiting.body).not.toContain("**Draft**");
            const marked = await evaluate(
                linksOnly,
                passing(null),
                pullRequest({ meaning: "readyToMerge" }, true),
            );
            expect(marked.body).toContain("**Ready to merge**");
        });

        /** D51: reviews nobody could read are not "no change request". */
        it("withholds needsReview while the reviews cannot be read, and tells the operator", async () => {
            const { intents, body, label, handle } = await evaluate(
                labelling(BOTH, LINKS),
                passing(undefined),
            );
            expect(body).toBe([GREETING, REVIEWS_UNREAD, LINKED].join("\n\n"));
            expect(label).toBeNull();
            expect(intents[0]?.explanation.detail).toEqual([
                "linkedIssues: pass",
                "review: unread",
            ]);
            expect(handle.explanations).toEqual([
                {
                    capability: "prDashboard",
                    summary: "The review could not be read: a resolver could not answer.",
                    detail: [
                        "resolver reason: rateLimited",
                        "secondary rate limit on this installation",
                    ],
                },
            ]);
        });

        it("still fails a failing check while the reviews cannot be read", async () => {
            const { body, label } = await evaluate(
                labelling(BOTH, LINKS),
                answers({ linkedIssues: [], changesRequested: undefined }),
            );
            expect(body).toContain(CHECKS_FAILED);
            expect(label).toEqual({ meaning: "needsRevision", cause: "checksFailed" });
        });

        it("names the check, not the reviews, when neither could be read", async () => {
            const { body } = await evaluate(
                view({ checks: { mergeConflicts: on, linkedIssues: on } }),
                passing(undefined),
            );
            expect(body).toContain("**Still checking** — A check could not run this time.");
            expect(body).not.toContain(REVIEWS_UNREAD);
        });

        /** Whether a request was answered is the commits' to say; unread commits leave it unread. */
        it("reads a change request it cannot date against the commits as unread, and none as none", async () => {
            const requested = await evaluate(
                linksOnly,
                answers({
                    linkedIssues: [ISSUE_11],
                    commitAttestations: undefined,
                    changesRequested: STANDING,
                }),
            );
            expect(requested.body).toContain(REVIEWS_UNREAD);
            expect(requested.body).not.toContain("**Review**");
            const none = await evaluate(
                linksOnly,
                answers({ linkedIssues: [ISSUE_11], commitAttestations: undefined }),
            );
            expect(none.body).toContain(WAITING_ON_REVIEWERS);
        });
    });

    /** D125: an unknown key is a document defect, refused whether or not it runs. */
    it("refuses a configuration that still supplies a marker", () => {
        const result = parseConfig(
            {
                schemaVersion: 2,
                capabilities: { prDashboard: { enabled: false, marker: "<!-- x -->" } },
            },
            { revision: "rev-marker", knownCapabilities: [prDashboard.declaration] },
        );
        expect(result.ok ? [] : result.errors.map((e) => `${e.code} @ ${e.path}`)).toEqual([
            "unknownKey @ capabilities.prDashboard.marker",
        ]);
    });

    it("refuses a check the App does not run", () => {
        const result = parseConfig(
            {
                schemaVersion: 2,
                capabilities: {
                    prDashboard: { enabled: true, checks: { spelling: { enabled: true } } },
                },
            },
            { revision: "rev-checks", knownCapabilities: [prDashboard.declaration] },
        );
        expect(result.ok ? [] : result.errors.map((e) => `${e.code} @ ${e.path}`)).toEqual([
            "unknownKey @ capabilities.prDashboard.checks.spelling",
        ]);
    });

    /** The nesting is the dependency: a sub-check is a block inside its parent's. */
    it("refuses a sub-check written beside its parent rather than inside it", () => {
        const result = parseConfig(
            {
                schemaVersion: 2,
                capabilities: {
                    prDashboard: {
                        enabled: true,
                        checks: {
                            linkedIssues: { enabled: true },
                            assignedIssues: { enabled: true },
                        },
                    },
                },
            },
            { revision: "rev-nesting", knownCapabilities: [prDashboard.declaration] },
        );
        expect(result.ok ? [] : result.errors.map((e) => `${e.code} @ ${e.path}`)).toEqual([
            "unknownKey @ capabilities.prDashboard.checks.assignedIssues",
        ]);
    });
});

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): Date => new Date(OBSERVED_AT.getTime() - days * DAY_MS);
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

/** A weekly clock, so the default may move without moving every date below. */
const WEEKLY = { enabled: true, remindEvery: "7d" };

/** The reminder on, weekly, beside the link check; a test states only what it changes. */
const reminding = (
    remind: Readonly<Record<string, unknown>> = {},
    checks: Readonly<Record<string, unknown>> = LINKS,
) => view({ checks, remindReviewers: { ...WEEKLY, ...remind } });

const NOTHING_SINCE = { readyAt: null, requestedAt: null, reviewed: [] };

/** Every check passing on a pull request whose one commit is `quiet` days old, and nothing since. */
const quietFor = (
    quiet: number,
    activity: Readonly<Record<string, unknown>> = {},
): Partial<Record<ResolverName, unknown>> => ({
    ...CLEAN,
    commitAttestations: [commit("abc1234def", "fix: x", { committedAt: daysAgo(quiet) })],
    reviewActivity: { ...NOTHING_SINCE, ...activity },
});

/** A pull request opened sixty days before the observation, so its commit is the newer date. */
const waiting = (state: Partial<WorkItemState<PrMeaning>> = {}, draft = false, at = OBSERVED_AT) =>
    factsFor(
        prDashboard.declaration,
        webhookPullRequest({
            item: ITEM,
            observedAt: at,
            readiness: { draft, openedAt: daysAgo(60) },
            position: {
                kind: "position",
                state: { meaning: null, blocked: false, closedBy: null, ...state },
                ignored: [],
            } satisfies Projection<PrMeaning>,
        }),
    );

type Evaluated = Awaited<ReturnType<typeof evaluate>>;

/** The reminder among what was decided, or `null`: the one managed notice. */
function reminderIn({ intents }: Evaluated) {
    const notices = intents.filter(
        (intent) => intent.operation === "postManagedComment" && intent.desired.kind === "notice",
    );
    expect(notices.length).toBeLessThanOrEqual(1);
    return notices[0] ?? null;
}

const noticeOf = (evaluated: Evaluated) =>
    reminderIn(evaluated)?.desired as { topic: string; body: string } | undefined;

describe("the reviewers' reminder", () => {
    it("reminds the reviewers once a pull request has waited on them for remindEvery", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const evaluated = await evaluate(
            reminding({ notify: ["bob", "carol"] }),
            answers(quietFor(7), asked),
            waiting(),
        );

        // Dated at the window's opening, the commit plus seven days, and never at the sweep.
        const opened = new Date(daysAgo(7).getTime() + 7 * DAY_MS);
        expect(evaluated.intents.map(({ operation }) => operation)).toEqual([
            "postManagedComment",
            "postManagedComment",
        ]);
        expect(reminderIn(evaluated)).toEqual({
            capability: "prDashboard",
            repository: REPOSITORY,
            item: ITEM,
            operation: "postManagedComment",
            desired: {
                kind: "notice",
                topic: opened.toISOString(),
                body: `👀 @bob, @carol — this pull request has been waiting on reviewers for 7 days. Every check passes, and there has been no review, review request or new commit since ${dayOf(daysAgo(7))}.`,
            },
            claims: { meaningsPresent: [], meaningsAbsent: [], closed: false },
            cause: { cause: "pullRequestChecked", observedAt: opened },
            explanation: {
                capability: "prDashboard",
                summary: "Reminded the reviewers about a pull request waiting on them.",
                detail: [`quiet since ${daysAgo(7).toISOString()}`, "waited 7 days"],
            },
            grace: null,
            idempotencyKey: expect.any(String),
        });
        // Asked last, and of this pull request.
        expect(asked.at(-1)).toEqual({ query: "reviewActivity", input: { item: ITEM } });
    });

    it("says nothing before the first remindEvery", async () => {
        const evaluated = await evaluate(reminding(), answers(quietFor(6)), waiting());

        expect(reminderIn(evaluated)).toBeNull();
        expect(evaluated.intents).toHaveLength(1);

        // One hour short of the seven days.
        const hour = new Date(daysAgo(7).getTime() + 60 * 60 * 1000);
        const short = {
            ...quietFor(7),
            commitAttestations: [commit("abc1234def", "fix: x", { committedAt: hour })],
        };
        expect(reminderIn(await evaluate(reminding(), answers(short), waiting()))).toBeNull();
    });

    it("names nobody when notify is empty, and never the author", async () => {
        const nobody = await evaluate(reminding(), answers(quietFor(7)), waiting());
        expect(noticeOf(nobody)?.body).toBe(
            `👀 This pull request has been waiting on reviewers for 7 days. Every check passes, and there has been no review, review request or new commit since ${dayOf(daysAgo(7))}.`,
        );

        // A login is held lowercase; the record's author is spelled as GitHub spells it.
        const own = await evaluate(
            reminding({ notify: ["Opener", "bob"] }),
            answers(quietFor(7)),
            waiting(),
        );
        expect(noticeOf(own)?.body).toContain("👀 @bob — this pull request");
        const alone = await evaluate(
            reminding({ notify: ["opener"] }),
            answers(quietFor(7)),
            waiting(),
        );
        expect(noticeOf(alone)?.body).toContain("👀 This pull request");
    });

    it.each([
        ["a ready mark", { readyAt: daysAgo(3) }],
        ["a review request", { requestedAt: daysAgo(2) }],
        ["a review", { reviewed: [{ login: "bob", at: daysAgo(1) }] }],
    ])("restarts the clock at %s", async (_, activity) => {
        const evaluated = await evaluate(reminding(), answers(quietFor(10, activity)), waiting());

        expect(reminderIn(evaluated)).toBeNull();
    });

    it("restarts the clock at a commit", async () => {
        const reviewed = { reviewed: [{ login: "bob", at: daysAgo(30) }] };
        const evaluated = await evaluate(reminding(), answers(quietFor(2, reviewed)), waiting());

        expect(reminderIn(evaluated)).toBeNull();
    });

    it("reminds again after a review nobody followed: a review restarts the clock and never stops it", async () => {
        const reviewed = { reviewed: [{ login: "bob", at: daysAgo(7) }] };
        const evaluated = await evaluate(reminding(), answers(quietFor(20, reviewed)), waiting());

        expect(noticeOf(evaluated)?.body).toContain(
            `for 7 days. Every check passes, and there has been no review, review request or new commit since ${dayOf(daysAgo(7))}.`,
        );
    });

    it("does not count the author's own review", async () => {
        const own = { reviewed: [{ login: "opener", at: daysAgo(1) }] };
        const evaluated = await evaluate(reminding(), answers(quietFor(7, own)), waiting());

        expect(noticeOf(evaluated)?.body).toContain(`since ${dayOf(daysAgo(7))}`);
    });

    it("opens a window every remindEvery, each its own comment, and posts the current one alone", async () => {
        const at = async (quiet: number, config = reminding()) =>
            noticeOf(await evaluate(config, answers(quietFor(quiet)), waiting()));
        const opening = (quiet: number, waited: number) =>
            new Date(daysAgo(quiet).getTime() + waited * DAY_MS).toISOString();

        // Every 7 days: the second window opens on day 14, the third on day 21.
        expect(await at(13)).toMatchObject({ topic: opening(13, 7) });
        expect((await at(13))?.body).toContain("for 7 days.");
        expect(await at(14)).toMatchObject({ topic: opening(14, 14) });
        expect((await at(14))?.body).toContain("for 14 days.");
        expect(await at(21)).toMatchObject({ topic: opening(21, 21) });
        expect((await at(27))?.body).toContain("for 21 days.");

        const own = reminding({ remindEvery: "3d" });
        expect(await at(2, own)).toBeUndefined();
        expect(await at(8, own)).toMatchObject({ topic: opening(8, 6) });
        expect((await at(8, own))?.body).toContain("for 6 days.");
    });

    it("decides one window the same on every sweep inside it", async () => {
        const later = new Date(OBSERVED_AT.getTime() + 3 * DAY_MS);
        const first = reminderIn(await evaluate(reminding(), answers(quietFor(8)), waiting()));
        const second = reminderIn(
            await evaluate(reminding(), answers(quietFor(8)), waiting({}, false, later)),
        );

        expect(first).not.toBeNull();
        expect(second?.desired).toEqual(first?.desired);
        expect(second?.cause).toEqual(first?.cause);
        expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
    });

    it.each([
        ["a draft", waiting({}, true), quietFor(30)],
        ["a failing check", waiting(), { ...quietFor(30), linkedIssues: [] }],
        ["a standing change request", waiting(), { ...quietFor(30), changesRequested: daysAgo(1) }],
        [
            "a pull request marked ready to merge",
            waiting({ meaning: "readyToMerge" }),
            quietFor(30),
        ],
        [
            "a pull request held at needsRevision",
            waiting({ meaning: "needsRevision" }),
            quietFor(30),
        ],
        ["a blocked pull request", waiting({ blocked: true }), quietFor(30)],
    ] as const)("reminds nobody about %s, and never asks", async (_, facts, script) => {
        const asked: { query: string; input: unknown }[] = [];
        const evaluated = await evaluate(reminding(), answers(script, asked), facts);

        expect(reminderIn(evaluated)).toBeNull();
        expect(asked.map(({ query }) => query)).not.toContain("reviewActivity");
    });

    it("reminds nobody while a check is undetermined or the position is conflicted", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const { mergeability: _unanswered, ...unmerged } = quietFor(30);
        const undetermined = await evaluate(
            reminding({}, { linkedIssues: on, mergeConflicts: on }),
            answers(unmerged, asked),
            waiting(),
        );
        expect(reminderIn(undetermined)).toBeNull();

        const conflicted = factsFor(
            prDashboard.declaration,
            webhookPullRequest({
                item: ITEM,
                readiness: { draft: false, openedAt: daysAgo(60) },
                position: {
                    kind: "conflict",
                    positions: ["needsReview", "readyToMerge"],
                    blocked: false,
                    closedBy: null,
                    ignored: [],
                },
            }),
        );
        expect(
            reminderIn(await evaluate(reminding(), answers(quietFor(30), asked), conflicted)),
        ).toBeNull();
        expect(asked.map(({ query }) => query)).not.toContain("reviewActivity");
    });

    it("reminds nobody when the wait cannot be read, and still posts the dashboard", async () => {
        const { reviewActivity: _unanswered, ...unread } = quietFor(30);
        const evaluated = await evaluate(reminding(), answers(unread), waiting());

        expect(reminderIn(evaluated)).toBeNull();
        expect(evaluated.body).toContain("**Waiting on reviewers**");
        expect(evaluated.handle.explanations).toEqual([
            {
                capability: "prDashboard",
                summary: "Reminded nobody: the reviewers' wait could not be read.",
                detail: ["resolver reason: rateLimited", RATE_LIMITED.detail],
            },
        ]);
    });

    it("reminds nobody when the commits cannot be read, and never asks for the rest", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const source = answers(quietFor(30), asked);
        const unread: ResolverSource = async (query, input) =>
            query === "commitAttestations"
                ? await Promise.resolve(RATE_LIMITED as never)
                : await source(query, input);
        const evaluated = await evaluate(reminding(), unread, waiting());

        expect(reminderIn(evaluated)).toBeNull();
        expect(evaluated.body).toContain("**Waiting on reviewers**");
        expect(evaluated.handle.explanations.map(({ summary }) => summary)).toContain(
            "Reminded nobody: the reviewers' wait could not be read.",
        );
        expect(asked.map(({ query }) => query)).not.toContain("reviewActivity");
    });

    it("starts no clock before the file's since", async () => {
        const since = (day: Date) =>
            projectCapabilityView(prDashboard.declaration, {
                ...configEnabling(["prDashboard"], [prDashboard.declaration], {
                    prDashboard: { checks: LINKS, remindReviewers: WEEKLY },
                }),
                since: dayOf(day),
            });

        const recent = await evaluate(since(daysAgo(5)), answers(quietFor(30)), waiting());
        expect(reminderIn(recent)).toBeNull();

        const older = await evaluate(since(daysAgo(8)), answers(quietFor(30)), waiting());
        expect(noticeOf(older)?.body).toContain(
            `for 7 days. Every check passes, and there has been no review, review request or new commit since ${dayOf(daysAgo(8))}.`,
        );
    });

    it("asks nothing for it while remindReviewers is off", async () => {
        for (const config of [linksOnly, view({ checks: LINKS, remindReviewers: {} })]) {
            const asked: { query: string; input: unknown }[] = [];
            const evaluated = await evaluate(config, answers(quietFor(30), asked), waiting());

            expect(reminderIn(evaluated)).toBeNull();
            expect(asked.map(({ query }) => query)).not.toContain("reviewActivity");
            expect(evaluated.body).toContain("**Waiting on reviewers** — Every check passes.\n");
        }
    });

    it("runs with no check enabled, posting no dashboard and setting no label", async () => {
        const alone = projectCapabilityView(
            prDashboard.declaration,
            configEnabling(
                ["prDashboard"],
                [prDashboard.declaration],
                { prDashboard: { applyLabels: BOTH, remindReviewers: WEEKLY } },
                MAPPED,
            ),
        );
        const due = await evaluate(alone, answers(quietFor(7)), waiting());

        expect(due.intents).toHaveLength(1);
        expect(noticeOf(due)?.body).toBe(
            `👀 This pull request has been waiting on reviewers for 7 days. There has been no review, review request or new commit since ${dayOf(daysAgo(7))}.`,
        );
        expect(due.handle.skipped).toBe(false);

        const early = await evaluate(alone, answers(quietFor(6)), waiting());
        expect(early.intents).toEqual([]);
        expect(early.handle.skipped).toBe(false);
    });

    it("tells the author on the dashboard when the reviewers are reminded", async () => {
        const waited = await evaluate(
            reminding({ remindEvery: "3d" }),
            answers(quietFor(1)),
            waiting(),
        );
        expect(waited.body).toContain(
            "**Waiting on reviewers** — Every check passes. Reviewers are reminded every 3 days it waits.",
        );

        const draft = await evaluate(reminding(), answers(quietFor(1)), waiting({}, true));
        expect(draft.body).toContain("**Draft**");
        expect(draft.body).not.toContain("Reviewers are reminded");
    });

    it("reminds nobody about a bot's pull request", async () => {
        const evaluated = await evaluate(
            reminding({}, {}),
            answers({ ...quietFor(30), isAutomationActor: true }),
            waiting(),
        );

        expect(evaluated.intents).toEqual([]);
    });

    it("reads its one clock at its default, and refuses a cadence that would ping by the hour", () => {
        expect(view({ remindReviewers: on }).settings.remindReviewers).toEqual({
            enabled: true,
            remindEvery: 14 * 24,
            notify: [],
        });
        expect(reminding({ remindEvery: "1d" }).settings.remindReviewers).toEqual({
            enabled: true,
            remindEvery: 24,
            notify: [],
        });
        expect(() => reminding({ remindEvery: "23h" })).toThrow(/remindEvery.*must be at least 1d/);
        expect(() => reminding({ remindAfter: "7d" })).toThrow(
            /"remindAfter" is not one of enabled, remindEvery, notify/,
        );
        expect(() => reminding({ notify: ["not a login"] })).toThrow(/notify\.0/);
    });
});

/** The link check on, and the author's record beside it. */
const recording = view({ checks: LINKS, authorRecord: on });

/** One completed issue per list of tiers. */
const completed = (...issues: (readonly string[])[]) =>
    issues.map((skills, index) => ({ item: { kind: "issue", number: 100 + index }, skills }));

const THREE_AND_ONE = completed(["intermediate"], ["beginner"], ["beginner"], ["beginner"]);

/** The record with its pull request counts switched on, beside the link check. */
const COUNTING = { enabled: true, pullRequests: true } as const;
const counting = view({ checks: LINKS, authorRecord: COUNTING });
const COUNTS = { merged: 12, reviewed: 9 };

const paragraphsOf = (body: string | null): readonly string[] => body?.split("\n\n") ?? [];

/** The dashboard's record paragraph for these completions, or `null` where it has none. */
const recordFor = async (done: unknown): Promise<string | null> => {
    const { body } = await evaluate(recording, answers({ ...CLEAN, completedAssignments: done }));
    return paragraphsOf(body).find((paragraph) => paragraph.startsWith("📊")) ?? null;
};

describe("the author's record", () => {
    it("ends the dashboard with the author's completed issues, each tier easiest first", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const { body, handle } = await evaluate(
            recording,
            answers({ ...CLEAN, completedAssignments: THREE_AND_ONE }, asked),
        );

        expect(body).toBe(
            [
                "Hey @opener 👋 Thanks for the PR!",
                "**Waiting on reviewers** — Every check passes.",
                "✅ **Issue link** — Linked to #11.",
                "📊 **Your contributions here**\n- 4 issues completed: 3 at <skill:beginner>, 1 at <skill:intermediate>",
            ].join("\n\n"),
        );
        expect(asked.filter(({ query }) => query === "completedAssignments")).toEqual([
            { query: "completedAssignments", input: { login: "opener" } },
        ]);
        expect(handle.explanations).toEqual([]);
    });

    it("counts an issue carrying two tiers once, at the harder", async () => {
        expect(await recordFor(completed(["beginner", "intermediate"]))).toBe(
            "📊 **Your contributions here**\n- 1 issue completed at <skill:intermediate>",
        );
    });

    it("names the issues that carried no skill label, after the tiers", async () => {
        expect(await recordFor(completed([], ["goodFirstIssue"]))).toBe(
            "📊 **Your contributions here**\n- 2 issues completed: 1 at <skill:goodFirstIssue>, 1 with no skill label",
        );
    });

    it("gives the total alone where no completed issue carries a tier", async () => {
        expect(await recordFor(completed([], [], [], []))).toBe(
            "📊 **Your contributions here**\n- 4 issues completed",
        );
        expect(await recordFor(completed([]))).toBe(
            "📊 **Your contributions here**\n- 1 issue completed",
        );
    });

    it("names the one tier in the sentence when every completion is at it", async () => {
        expect(await recordFor(completed(["beginner"], ["beginner"]))).toBe(
            "📊 **Your contributions here**\n- 2 issues completed at <skill:beginner>",
        );
    });

    it("sits after the review row", async () => {
        const { body } = await evaluate(
            recording,
            answers({ ...CLEAN, changesRequested: STANDING, completedAssignments: THREE_AND_ONE }),
        );
        const [review, record] = paragraphsOf(body).slice(-2);

        expect(review).toContain("💬 **Review**");
        expect(record).toContain("📊 **Your contributions here**");
    });

    it("leaves the paragraph out where nothing was completed", async () => {
        const without = await evaluate(linksOnly, answers(CLEAN));
        const nothing = await evaluate(recording, answers({ ...CLEAN, completedAssignments: [] }));

        expect(nothing.body).toBe(without.body);
        expect(nothing.handle.explanations).toEqual([]);
    });

    it("leaves the paragraph out when the count cannot be read, telling the operator, and changes nothing else", async () => {
        const labelled = (settings: Readonly<Record<string, unknown>>) =>
            projectCapabilityView(
                prDashboard.declaration,
                configEnabling(
                    ["prDashboard"],
                    [prDashboard.declaration],
                    { prDashboard: { checks: LINKS, applyLabels: BOTH, ...settings } },
                    MAPPED,
                ),
            );
        const without = await evaluate(labelled({}), answers(CLEAN));
        const unread = await evaluate(labelled({ authorRecord: on }), answers(CLEAN));

        expect(unread.body).toBe(without.body);
        expect(unread.label).toEqual({ meaning: "needsReview", cause: "checksPassed" });
        expect(unread.label).toEqual(without.label);
        expect(unread.handle.explanations).toEqual([
            {
                capability: "prDashboard",
                summary:
                    "Left the completed issues off the author's record: they could not be read.",
                detail: ["resolver reason: rateLimited", RATE_LIMITED.detail],
            },
        ]);
    });

    it("asks nothing for it while authorRecord is off or absent", async () => {
        const off = [
            linksOnly,
            view({ checks: LINKS, authorRecord: {} }),
            view({ checks: LINKS, authorRecord: { enabled: false } }),
        ];
        for (const config of off) {
            const asked: { query: string; input: unknown }[] = [];
            const { body } = await evaluate(
                config,
                answers({ ...CLEAN, completedAssignments: THREE_AND_ONE }, asked),
            );

            expect(asked.map(({ query }) => query)).not.toContain("completedAssignments");
            expect(body).not.toContain("Your contributions");
        }
    });

    it("asks nothing for it where no dashboard is posted: a bot, no check enabled, no check that could run", async () => {
        const done = { completedAssignments: THREE_AND_ONE, contributionCounts: COUNTS };
        const record = ["completedAssignments", "contributionCounts"];
        const queriesOf = async (
            config: ReturnType<typeof view>,
            scripted: Partial<Record<ResolverName, unknown>>,
        ) => {
            const asked: { query: string; input: unknown }[] = [];
            const { intents } = await evaluate(config, answers(scripted, asked), waiting());
            return { intents, queries: asked.map(({ query }) => query) };
        };

        const bot = await queriesOf(counting, { ...CLEAN, ...done, isAutomationActor: true });
        expect(bot).toEqual({ intents: [], queries: ["isAutomationActor"] });

        const unchecked = await queriesOf(view({ authorRecord: COUNTING }), { ...CLEAN, ...done });
        expect(unchecked).toEqual({ intents: [], queries: [] });

        const reminderOnly = await queriesOf(
            view({ remindReviewers: WEEKLY, authorRecord: COUNTING }),
            { ...quietFor(7), ...done },
        );
        expect(reminderOnly.intents).toHaveLength(1);
        expect(reminderOnly.queries.filter((query) => record.includes(query))).toEqual([]);

        const skipped = await queriesOf(counting, done);
        expect(skipped.intents).toEqual([]);
        expect(skipped.queries.filter((query) => record.includes(query))).toEqual([]);
    });

    it("reads the block as on or parked, its one flag off until asked for", () => {
        expect(view({ authorRecord: on }).settings.authorRecord).toEqual({
            enabled: true,
            pullRequests: false,
        });
        expect(counting.settings.authorRecord).toEqual({ enabled: true, pullRequests: true });
        expect(() => view({ authorRecord: { enabled: true, pullRequests: "yes" } })).toThrow(
            /pullRequests.*must be true or false/,
        );
        expect(() => view({ authorRecord: { enabled: true, comments: true } })).toThrow(
            /"comments" is not one of enabled, pullRequests/,
        );
    });

    describe("with pullRequests on", () => {
        const TITLE = "📊 **Your contributions here**";
        const COMPLETED = "- 4 issues completed: 3 at <skill:beginner>, 1 at <skill:intermediate>";
        const UNREAD = ["resolver reason: rateLimited", RATE_LIMITED.detail];

        /** The record's lines for these answers, the operator's lines beside them. */
        const recordOf = async (scripted: Partial<Record<ResolverName, unknown>>) => {
            const { body, handle } = await evaluate(counting, answers({ ...CLEAN, ...scripted }));
            const record = paragraphsOf(body).find((paragraph) => paragraph.startsWith("📊"));
            return {
                lines: record?.split("\n") ?? null,
                told: handle.explanations.map(({ summary }) => summary),
            };
        };

        it("adds the pull requests merged and reviewed, after the completed issues", async () => {
            const asked: { query: string; input: unknown }[] = [];
            const { body, handle } = await evaluate(
                counting,
                answers(
                    { ...CLEAN, completedAssignments: THREE_AND_ONE, contributionCounts: COUNTS },
                    asked,
                ),
            );

            expect(paragraphsOf(body).at(-1)).toBe(
                [
                    TITLE,
                    COMPLETED,
                    "- 12 pull requests merged",
                    "- 9 pull requests by others reviewed",
                ].join("\n"),
            );
            expect(asked.filter(({ query }) => query === "contributionCounts")).toEqual([
                { query: "contributionCounts", input: { login: "opener" } },
            ]);
            expect(handle.explanations).toEqual([]);
        });

        it("prints a count of one in the singular", async () => {
            const { lines } = await recordOf({
                completedAssignments: [],
                contributionCounts: { merged: 1, reviewed: 1 },
            });

            expect(lines).toEqual([
                TITLE,
                "- 1 pull request merged",
                "- 1 pull request by others reviewed",
            ]);
        });

        it("leaves out a count of zero, each on its own", async () => {
            const done = { completedAssignments: THREE_AND_ONE };
            const unreviewed = await recordOf({
                ...done,
                contributionCounts: { merged: 12, reviewed: 0 },
            });
            const unmerged = await recordOf({
                ...done,
                contributionCounts: { merged: 0, reviewed: 9 },
            });

            expect(unreviewed.lines).toEqual([TITLE, COMPLETED, "- 12 pull requests merged"]);
            expect(unmerged.lines).toEqual([
                TITLE,
                COMPLETED,
                "- 9 pull requests by others reviewed",
            ]);
        });

        it("opens at the pull requests where no issue was completed", async () => {
            const { lines, told } = await recordOf({
                completedAssignments: [],
                contributionCounts: COUNTS,
            });

            expect(lines).toEqual([
                TITLE,
                "- 12 pull requests merged",
                "- 9 pull requests by others reviewed",
            ]);
            expect(told).toEqual([]);
        });

        it("leaves the paragraph out when all three counts are zero", async () => {
            const { lines, told } = await recordOf({
                completedAssignments: [],
                contributionCounts: { merged: 0, reviewed: 0 },
            });

            expect(lines).toBeNull();
            expect(told).toEqual([]);
        });

        it("keeps the completed issues when the pull request counts cannot be read, telling the operator", async () => {
            const { body, handle } = await evaluate(
                counting,
                answers({ ...CLEAN, completedAssignments: THREE_AND_ONE }),
            );

            expect(paragraphsOf(body).at(-1)).toBe(`${TITLE}\n${COMPLETED}`);
            expect(handle.explanations).toEqual([
                {
                    capability: "prDashboard",
                    summary:
                        "Left the pull request counts off the author's record: they could not be read.",
                    detail: UNREAD,
                },
            ]);
        });

        it("keeps the pull request counts when the completed issues cannot be read, telling the operator", async () => {
            const { lines, told } = await recordOf({ contributionCounts: COUNTS });

            expect(lines).toEqual([
                TITLE,
                "- 12 pull requests merged",
                "- 9 pull requests by others reviewed",
            ]);
            expect(told).toEqual([
                "Left the completed issues off the author's record: they could not be read.",
            ]);
        });

        it("posts the dashboard without the paragraph when neither can be read, telling the operator of each", async () => {
            const without = await evaluate(linksOnly, answers(CLEAN));
            const unread = await evaluate(counting, answers(CLEAN));

            expect(unread.body).toBe(without.body);
            expect(unread.handle.explanations.map(({ summary }) => summary)).toEqual([
                "Left the completed issues off the author's record: they could not be read.",
                "Left the pull request counts off the author's record: they could not be read.",
            ]);
        });

        it("asks nothing for the counts while pullRequests is off or absent", async () => {
            const off = [
                recording,
                view({ checks: LINKS, authorRecord: { enabled: true, pullRequests: false } }),
            ];
            for (const config of off) {
                const asked: { query: string; input: unknown }[] = [];
                const { body } = await evaluate(
                    config,
                    answers(
                        {
                            ...CLEAN,
                            completedAssignments: THREE_AND_ONE,
                            contributionCounts: COUNTS,
                        },
                        asked,
                    ),
                );

                expect(asked.map(({ query }) => query)).not.toContain("contributionCounts");
                expect(paragraphsOf(body).at(-1)).toBe(`${TITLE}\n${COMPLETED}`);
            }
        });
    });
});
