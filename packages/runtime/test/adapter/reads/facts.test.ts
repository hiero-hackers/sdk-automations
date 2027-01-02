/**
 * The sweep's reader, against recorded GitHub responses: one fixture per read
 * the sweep makes, plus the two shapes every paged read has to survive — a
 * 304 answered from the client's own cache, and a list that runs past page one.
 *
 * The invariant under test is the honesty rule, in both of its halves. A read
 * that FAILED and a read the matrix has not CONFIRMED both leave their group
 * `UNREAD`, and neither ever contributes a shorter list — so the cases here
 * assert on the group rather than on the call, because the group is what a
 * capability sees.
 *
 * Every response below is scripted through the real client
 * (`harness.ts`'s `httpHarness`), so admission, the token, the ETag cache and
 * the failure classifier are the production ones. Nothing here reaches GitHub.
 */

import { describe, expect, it } from "vitest";
import {
    NO_CONFIG,
    parseConfigDocument,
    PRODUCERS,
    UNREAD,
    type NeededGroups,
    type RepositoryConfig,
} from "@hiero-hackers/automation-core";
import {
    CONFIRMED_SWEEP_READS,
    createFactsReader,
    readChangesRequestedAt,
    readDraft,
    readLastCommitAt,
    readPullRequestActivity,
    readReapableSince,
    readReview,
    SWEEP_READS,
    type ClosedIssues,
    type FactsReader,
    type FactsReaderOptions,
    type OpenItem,
} from "../../../src/adapter/reads/facts.ts";
import { VERDICT_GAP_MS } from "../../../src/adapter/reads/test-merge.ts";
import {
    httpHarness,
    failure,
    installationToken,
    json,
    routed,
    success,
    TEST_REPOSITORY,
    type ResponseStep,
} from "../harness.ts";

/** The instant every record here is dated at — the sweep's own clock. */
const NOW = new Date("2026-09-09T12:00:00.000Z");

const TRIAGE_LABEL = "status: triage";
const REVISION_LABEL = "status: needs revision";
const SKILL_LABEL = "skill: beginner";

function configWith(commands = '\n  commands:\n    working: "/working"'): RepositoryConfig {
    const result = parseConfigDocument(
        `schemaVersion: 2
mode: observe
mappings:
  labels:
    awaitingTriage: "${TRIAGE_LABEL}"
    needsRevision: "${REVISION_LABEL}"
  skills:
    beginner: "${SKILL_LABEL}"
${commands}
`,
        { revision: "rev-facts-1", knownCapabilities: [] },
    );
    expect(result.ok, "the suite's configuration parses").toBe(true);
    if (!result.ok) throw new Error("unreachable: asserted above");
    return result.config;
}

/** The same, for a status GitHub answers with no usable body. */
const refuses =
    (status: number, body = "no"): ResponseStep =>
    () =>
        failure(status, body);

/** The list rows the routes below answer with, and the reader turns into items. */
const ISSUE_ROW = {
    number: 12,
    state: "open",
    locked: false,
    updated_at: "2026-09-01T09:00:00Z",
    labels: [{ name: TRIAGE_LABEL }, { name: SKILL_LABEL }],
    user: { login: "ada" },
    assignees: [{ login: "ada" }],
};

const PULL_ROW = {
    number: 34,
    state: "open",
    locked: false,
    updated_at: "2026-09-02T09:00:00Z",
    labels: [],
    user: { login: "grace" },
    assignees: [{ login: "grace" }],
    pull_request: { url: "https://api.github.com/pulls/34" },
};

const ASSIGNED_ADA = {
    event: "assigned",
    assignee: { login: "ada" },
    created_at: "2026-08-01T00:00:00Z",
};

const ASSIGNED_GRACE = {
    event: "assigned",
    assignee: { login: "grace" },
    created_at: "2026-08-02T00:00:00Z",
};

const WORKING_ADA = {
    user: { login: "ada" },
    created_at: "2026-08-20T00:00:00Z",
    body: "/working on it now",
};

/** Pull request 34 closes issue 12, and closes nothing else. */
const CLOSES_12 = {
    nodes: [
        {
            number: 12,
            repository: { nameWithOwner: `${TEST_REPOSITORY.owner}/${TEST_REPOSITORY.repo}` },
        },
    ],
    pageInfo: { hasNextPage: false, endCursor: null },
};

/** That answer in whichever shape the query asked for — aliased, or one pull request. */
const linkAnswerJudged =
    (mergeable: string): ResponseStep =>
    (_url, init) =>
        success(
            JSON.stringify({
                data: {
                    repository: String(init.body).includes('"LinkedIssuesBatch"')
                        ? { p0: { number: 34, mergeable, closingIssuesReferences: CLOSES_12 } }
                        : {
                              nameWithOwner: `${TEST_REPOSITORY.owner}/${TEST_REPOSITORY.repo}`,
                              pullRequest: { number: 34, closingIssuesReferences: CLOSES_12 },
                          },
                },
            }),
        );

const linkAnswer = linkAnswerJudged("MERGEABLE");

/** The whole happy repository: one issue, one pull request that closes it. */
function wholeRepository(): Readonly<Record<string, ResponseStep>> {
    return {
        "/issues?": json([ISSUE_ROW, PULL_ROW]),
        "/issues/12/timeline": json([ASSIGNED_ADA]),
        "/issues/12/comments": json([WORKING_ADA]),
        "/issues/34/timeline": json([ASSIGNED_GRACE]),
        "/issues/34/comments": json([]),
        "/graphql": linkAnswer,
    };
}

/** The pull request's own reads, answering every fact the review group folds. */
const REVIEW_ROUTES = {
    "/pulls/34/reviews": json([
        {
            state: "CHANGES_REQUESTED",
            user: { login: "linus" },
            submitted_at: "2026-08-26T00:00:00Z",
        },
        { state: "COMMENTED", user: { login: "linus" } },
    ]),
    "/pulls/34/commits": json([
        { commit: { committer: { date: "2026-08-30T00:00:00Z" } } },
        { commit: { committer: { date: "2026-08-28T00:00:00Z" } } },
    ]),
    "/pulls/34": json({ draft: true, created_at: "2026-08-01T00:00:00Z" }),
    "/issues/34/timeline": json([
        ASSIGNED_GRACE,
        { event: "convert_to_draft", created_at: "2026-08-25T00:00:00Z" },
        { event: "reviewed", state: "changes_requested", submitted_at: "2026-08-26T00:00:00Z" },
        {
            event: "labeled",
            label: { name: REVISION_LABEL },
            created_at: "2026-08-27T00:00:00Z",
        },
    ]),
};

interface Harness {
    readonly reader: FactsReader;
    readonly urls: () => string[];
    /** The operation each POST named, so a case can say which query was sent. */
    readonly operations: () => string[];
}

/**
 * The grants a sweep's installation actually holds. The default harness token
 * carries `issues:write` alone, and the linked-issue query is refused without
 * `pull_requests:read` — a refusal that would make every links case pass for
 * the wrong reason.
 */
const SWEEP_GRANTS = [
    {
        ok: true as const,
        token: {
            ...installationToken("sweep-token"),
            grants: ["issues:write", "pull_requests:read"] as const,
        },
    },
];

/** What a repository enabling every sweep capability needs: the whole row. */
const EVERY_GROUP: NeededGroups = PRODUCERS.sweep;

function readerOver(
    routes: Readonly<Record<string, ResponseStep>>,
    config = configWith(),
    groups: NeededGroups = EVERY_GROUP,
    merges: Pick<FactsReaderOptions, "mergesAsked" | "sleep"> = {},
): Harness {
    const http = httpHarness([routed(routes)], { outcomes: SWEEP_GRANTS });
    return {
        reader: createFactsReader({
            http: http.client,
            repository: TEST_REPOSITORY,
            config,
            clock: () => NOW,
            groups,
            ...merges,
        }),
        urls: () => http.scripted.calls.map((call) => call.url),
        operations: () =>
            http.scripted.calls
                .filter((call) => call.init.body !== undefined)
                .map(
                    (call) =>
                        (JSON.parse(String(call.init.body)) as { operationName: string })
                            .operationName,
                ),
    };
}

/** What one pull request closes, read the way the driver reads it: for the whole list. */
async function closesFor(reader: FactsReader, number: number): Promise<ClosedIssues> {
    const answered = await reader.linksFor([number]);
    return answered.get(number) ?? UNREAD;
}

/** One pull-request record, with its links read first, as the driver orders them. */
async function pullFacts(
    reader: FactsReader,
    listedItem: OpenItem,
    openIssues: readonly OpenItem[],
) {
    return reader.pullRequestFacts(
        listedItem,
        openIssues,
        await closesFor(reader, listedItem.item.number),
    );
}

/** The listed items, asserted readable so each case can index them. */
async function listed(reader: FactsReader): Promise<readonly OpenItem[]> {
    const outcome = await reader.openItems();
    expect(outcome.ok, "the open-item list was readable").toBe(true);
    if (!outcome.ok) throw new Error("unreachable: asserted above");
    return outcome.items;
}

describe("the confirmed read set", () => {
    it("names every read the matrix confirmed, which is all nine", () => {
        expect([...CONFIRMED_SWEEP_READS].sort()).toEqual(
            [
                "assignedAt",
                "changesRequested",
                "draft",
                "lastCommitAt",
                "lastWorkingAt",
                "linkedIssues",
                "linkedIssuesBatch",
                "openItems",
                "reapableSince",
            ].sort(),
        );
        expect(SWEEP_READS.filter((read) => !CONFIRMED_SWEEP_READS.includes(read))).toEqual([]);
    });
});

describe("the open-item list", () => {
    it("carries labels, state, author, assignees and updated_at, and flags a pull request", async () => {
        const { reader, urls } = readerOver(wholeRepository());

        const items = await listed(reader);

        expect(items).toEqual([
            {
                item: { kind: "issue", number: 12 },
                author: "ada",
                labels: [TRIAGE_LABEL, "skill: beginner"],
                assignees: ["ada"],
                closedBy: null,
                updatedAt: new Date(ISSUE_ROW.updated_at),
                entry: ISSUE_ROW,
            },
            {
                item: { kind: "pullRequest", number: 34 },
                author: "grace",
                labels: [],
                assignees: ["grace"],
                closedBy: null,
                updatedAt: new Date(PULL_ROW.updated_at),
                entry: PULL_ROW,
            },
        ]);
        expect(urls()[0]).toContain("state=open");
        expect(urls()[0]).toContain("per_page=100");
    });

    it("walks to the last page the link header names", async () => {
        const second = { ...ISSUE_ROW, number: 99, assignees: [] };
        const { reader, urls } = readerOver({
            "&page=1": json([ISSUE_ROW], {
                link: '<https://api.github.com/x?page=2>; rel="next", <https://api.github.com/x?page=2>; rel="last"',
            }),
            "&page=2": json([second]),
        });

        const items = await listed(reader);

        expect(items.map(({ item }) => item.number)).toEqual([12, 99]);
        expect(urls()).toHaveLength(2);
    });

    it("walks on through a next-only header, the shape cursor pagination sends", async () => {
        const { reader, urls } = readerOver({
            "&page=1": json([ISSUE_ROW], {
                link: '<https://api.github.com/x?after=c1>; rel="next"',
            }),
            "&page=2": json([{ ...ISSUE_ROW, number: 98, assignees: [] }], {
                link: '<https://api.github.com/x?after=c2>; rel="next"',
            }),
            "&page=3": json([{ ...ISSUE_ROW, number: 99, assignees: [] }], {
                link: '<https://api.github.com/x?page=2>; rel="prev"',
            }),
        });

        const items = await listed(reader);

        expect(items.map(({ item }) => item.number)).toEqual([12, 98, 99]);
        expect(urls()).toHaveLength(3);
    });

    it("is unread when a next-only list runs past the walk's bound", async () => {
        const { reader, urls } = readerOver({
            "/issues?": json([ISSUE_ROW], {
                link: '<https://api.github.com/x?after=c>; rel="next"',
            }),
        });

        await expect(reader.openItems()).resolves.toEqual({
            ok: false,
            detail: "the open-item list: the list is longer than 50 pages",
        });
        expect(urls()).toHaveLength(50);
    });

    it("reads a list of fifty pages whole: five thousand open items", async () => {
        const row = (number: number) => ({ ...ISSUE_ROW, number, assignees: [] });
        const pages = Object.fromEntries(
            Array.from({ length: 50 }, (_, index) => [
                // The trailing `&` keeps page 5 from answering for page 50.
                `&page=${String(index + 1)}&`,
                json(
                    [row(index + 1)],
                    index < 49 ? { link: '<https://api.github.com/x?after=c>; rel="next"' } : {},
                ),
            ]),
        );
        const { reader, urls } = readerOver(pages);

        const items = await listed(reader);

        expect(items.map(({ item }) => item.number)).toEqual(
            Array.from({ length: 50 }, (_, index) => index + 1),
        );
        expect(urls()).toHaveLength(50);
    });

    it("lists once an item a shifting list carried onto the next page too", async () => {
        const moved = { ...ISSUE_ROW, number: 98, assignees: [] };
        const { reader } = readerOver({
            "&page=1": json([ISSUE_ROW, moved], {
                link: '<https://api.github.com/x?after=c1>; rel="next"',
            }),
            "&page=2": json([moved, { ...ISSUE_ROW, number: 99, assignees: [] }]),
        });

        const items = await listed(reader);

        expect(items.map(({ item }) => item.number)).toEqual([12, 98, 99]);
    });

    it("is unusable when the second copy of an item cannot be read", async () => {
        const { reader } = readerOver({
            "&page=1": json([ISSUE_ROW], {
                link: '<https://api.github.com/x?after=c1>; rel="next"',
            }),
            "&page=2": json([{ ...ISSUE_ROW, updated_at: "never" }]),
        });

        await expect(reader.openItems()).resolves.toEqual({
            ok: false,
            detail: "the open-item list carried an unreadable item",
        });
    });

    it.each([
        ["a body that is not an array", json({ message: "nope" })],
        ["a refusal", refuses(500, "boom")],
    ])("is unusable on %s", async (_what, step) => {
        const { reader } = readerOver({ "/issues?": step });

        const outcome = await reader.openItems();

        expect(outcome.ok).toBe(false);
    });

    /** D216: a group read off the row leaves only itself unread when the row lacks it. */
    it("keeps a row without `locked`, whose issue record reads it unread", async () => {
        const { reader } = readerOver({
            ...wholeRepository(),
            "/issues?": json([{ ...ISSUE_ROW, locked: undefined }, PULL_ROW]),
        });
        const items = await listed(reader);

        const record = await reader.issueFacts(items[0]!, []);

        expect(items).toHaveLength(2);
        expect(record.locked).toBe(UNREAD);
        expect(record.skills).toEqual(["beginner"]);
    });

    it("is unusable when one row cannot be read, rather than shorter", async () => {
        const { reader } = readerOver({
            "/issues?": json([ISSUE_ROW, { ...PULL_ROW, labels: [{ name: 7 }] }]),
        });

        await expect(reader.openItems()).resolves.toEqual({
            ok: false,
            detail: "the open-item list carried an unreadable item",
        });
    });

    it("spends no second call when GitHub answers a repeat read 304", async () => {
        const http = httpHarness([
            success(JSON.stringify([ISSUE_ROW]), { etag: 'W/"list-1"' }),
            new Response(null, { status: 304 }),
        ]);
        const reader = createFactsReader({
            http: http.client,
            repository: TEST_REPOSITORY,
            config: configWith(),
            clock: () => NOW,
            groups: EVERY_GROUP,
        });

        const first = await listed(reader);
        const again = await listed(reader);

        expect(again).toEqual(first);
        expect(new Headers(http.scripted.calls[1]!.init.headers).get("if-none-match")).toBe(
            'W/"list-1"',
        );
    });
});

describe("the assignees group", () => {
    it("dates each assignment from the timeline and each reset from the comments", async () => {
        const { reader } = readerOver(wholeRepository());
        const items = await listed(reader);

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).toEqual([
            {
                login: "ada",
                assignedAt: new Date(ASSIGNED_ADA.created_at),
                lastWorkingAt: new Date(WORKING_ADA.created_at),
            },
        ]);
        expect(record.trigger).toEqual({ kind: "sweep" });
        expect(record.observedAt).toEqual(NOW);
    });

    it("keeps the NEWEST assignment per login, not the first", async () => {
        const { reader } = readerOver({
            ...wholeRepository(),
            "/issues/12/timeline": json([
                { ...ASSIGNED_ADA, created_at: "2026-07-01T00:00:00Z" },
                ASSIGNED_ADA,
                { event: "labeled", created_at: "2026-09-01T00:00:00Z" },
            ]),
        });
        const items = await listed(reader);

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).toMatchObject([{ assignedAt: new Date(ASSIGNED_ADA.created_at) }]);
    });

    it("counts a `/working` only as a comment's FIRST token", async () => {
        const { reader } = readerOver({
            ...wholeRepository(),
            "/issues/12/comments": json([
                { ...WORKING_ADA, body: "I am still /working on this" },
                { ...WORKING_ADA, body: "" },
            ]),
        });
        const items = await listed(reader);

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).toMatchObject([{ lastWorkingAt: null }]);
    });

    it("reads no comment page at all when the repository maps no `working` spelling", async () => {
        const { reader, urls } = readerOver(wholeRepository(), configWith(""));
        const items = await listed(reader);

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).toMatchObject([{ lastWorkingAt: null }]);
        expect(urls().some((url) => url.includes("/comments"))).toBe(false);
    });

    it.each([
        ["the timeline refuses", { "/issues/12/timeline": refuses(403) }],
        ["the comments refuse", { "/issues/12/comments": refuses(403) }],
        ["an assignee has no assignment event", { "/issues/12/timeline": json([]) }],
        [
            "an assigned event names nobody",
            {
                "/issues/12/timeline": json([
                    { event: "assigned", created_at: "2026-08-01T00:00:00Z" },
                ]),
            },
        ],
        [
            "a comment has no author",
            { "/issues/12/comments": json([{ created_at: "2026-08-01T00:00:00Z", body: "hi" }]) },
        ],
        [
            "the timeline is longer than a walk may cover",
            {
                "/issues/12/timeline": json([ASSIGNED_ADA], {
                    link: '<https://api.github.com/x?page=11>; rel="last"',
                }),
            },
        ],
    ])("goes unread when %s", async (_what, override) => {
        const { reader } = readerOver({ ...wholeRepository(), ...override });
        const items = await listed(reader);

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).toBe(UNREAD);
    });
});

describe("the links group", () => {
    it("joins a pull request's closing references to the issues already listed", async () => {
        const { reader } = readerOver(wholeRepository());
        const items = await listed(reader);

        const record = await pullFacts(reader, items[1]!, [items[0]!]);

        expect(record.links).toEqual({
            issues: [
                {
                    item: { kind: "issue", number: 12 },
                    assignees: [
                        {
                            login: "ada",
                            assignedAt: new Date(ASSIGNED_ADA.created_at),
                            lastWorkingAt: new Date(WORKING_ADA.created_at),
                        },
                    ],
                },
            ],
        });
    });

    it("drops a reference to an issue this sweep did not list, rather than reading it", async () => {
        const { reader, urls } = readerOver(wholeRepository());
        const items = await listed(reader);

        const record = await pullFacts(reader, items[1]!, []);

        expect(record.links).toEqual({ issues: [] });
        expect(urls().some((url) => url.includes("/issues/12/"))).toBe(false);
    });

    it("lists a linked issue nobody is assigned to, and reads no page of it", async () => {
        const { reader, urls } = readerOver({
            ...wholeRepository(),
            "/issues?": json([{ ...ISSUE_ROW, assignees: [] }, PULL_ROW]),
        });
        const items = await listed(reader);

        const record = await pullFacts(reader, items[1]!, [items[0]!]);

        expect(record.links).toEqual({
            issues: [{ item: { kind: "issue", number: 12 }, assignees: [] }],
        });
        expect(urls().some((url) => url.includes("/issues/12/"))).toBe(false);
    });

    it("goes unread when a linked issue's clocks cannot be read", async () => {
        const { reader } = readerOver({
            ...wholeRepository(),
            "/issues/12/timeline": refuses(502),
        });
        const items = await listed(reader);

        const record = await pullFacts(reader, items[1]!, [items[0]!]);

        expect(record.links).toBe(UNREAD);
    });

    it("goes unread when the query cannot be answered", async () => {
        const { reader } = readerOver({ ...wholeRepository(), "/graphql": refuses(502) });
        const items = await listed(reader);

        const record = await pullFacts(reader, items[1]!, [items[0]!]);

        expect(record.links).toBe(UNREAD);
    });

    it("reads every listed pull request in one POST, and sends none when nobody needs links", async () => {
        const { reader, operations } = readerOver(wholeRepository());
        const unneeded = readerOver(wholeRepository(), configWith(), {
            issue: [],
            pullRequest: ["review"],
        });
        await listed(reader);

        const answered = await reader.linksFor([34]);
        const asked = await unneeded.reader.linksFor([34]);

        expect([...answered.keys()]).toEqual([34]);
        expect(answered.get(34)).toEqual([{ kind: "issue", number: 12 }]);
        expect(operations()).toEqual(["LinkedIssuesBatch"]);
        expect(asked.get(34)).toBe(UNREAD);
        expect(unneeded.urls().some((url) => url.endsWith("/graphql"))).toBe(false);
    });

    it("answers every pull request unread when the batch refused", async () => {
        const { reader } = readerOver({ ...wholeRepository(), "/graphql": refuses(502) });
        await listed(reader);

        const answered = await reader.linksFor([34, 35]);

        expect([...answered.values()]).toEqual([UNREAD, UNREAD]);
    });

    it("takes an issue's open pull requests from the driver, unread and all", async () => {
        const { reader } = readerOver(wholeRepository());
        const items = await listed(reader);

        const withLinks = await reader.issueFacts(items[0]!, [{ kind: "pullRequest", number: 34 }]);
        const withoutLinks = await reader.issueFacts(items[0]!, UNREAD);

        expect(withLinks.links).toEqual({
            openPullRequests: [{ kind: "pullRequest", number: 34 }],
        });
        expect(withoutLinks.links).toBe(UNREAD);
    });

    /**
     * D214, inactivity's shape: issues need links, pull requests do not. The batch is still
     * sent, because an issue's links are its inverse; the issue a pull request closes is not
     * read on that pull request's behalf, and a failure there cannot touch its record.
     */
    it("reads no linked issue's clocks for a pull request that does not need links", async () => {
        const { reader, urls, operations } = readerOver(
            { ...wholeRepository(), ...REVIEW_ROUTES, "/issues/12/timeline": refuses(502) },
            configWith(),
            { issue: ["assignees", "links"], pullRequest: ["assignees", "review", "readiness"] },
        );
        const items = await listed(reader);

        const record = await pullFacts(reader, items[1]!, [items[0]!]);

        expect(operations()).toEqual(["LinkedIssuesBatch"]);
        expect(record.links).toBe(UNREAD);
        expect(record.assignees).not.toBe(UNREAD);
        expect(record.review).not.toBe(UNREAD);
        expect(urls().some((url) => url.includes("/issues/12/"))).toBe(false);
    });

    it("reads one item's clocks once, however many records name it", async () => {
        const { reader, urls } = readerOver(wholeRepository());
        const items = await listed(reader);

        await pullFacts(reader, items[1]!, [items[0]!]);
        await reader.issueFacts(items[0]!, []);

        expect(urls().filter((url) => url.includes("/issues/12/timeline"))).toHaveLength(1);
    });
});

describe("the merges the batch has GitHub judge before the walk (D286)", () => {
    /** Nothing enabled needs links: what a repository running the dashboard alone asks for. */
    const NO_LINKS: NeededGroups = { issue: [], pullRequest: ["readiness"] };

    /** A reader whose waits are recorded, over a batch that answers `mergeable`. */
    function judging(mergeable: string, groups: NeededGroups, mergesAsked: boolean) {
        const waits: number[] = [];
        const harness = readerOver(
            { ...wholeRepository(), "/graphql": linkAnswerJudged(mergeable) },
            configWith(),
            groups,
            {
                mergesAsked,
                sleep: (milliseconds) => {
                    waits.push(milliseconds);
                    return Promise.resolve();
                },
            },
        );
        return { ...harness, waits };
    }

    it("sends the batch for the merges alone, keeps no link from it, and waits once", async () => {
        const { reader, operations, waits } = judging("UNKNOWN", NO_LINKS, true);

        const answered = await reader.linksFor([34]);

        expect(operations()).toEqual(["LinkedIssuesBatch"]);
        expect(answered.get(34)).toBe(UNREAD);
        expect(waits).toEqual([VERDICT_GAP_MS]);
    });

    it("does not wait when GitHub had judged every merge", async () => {
        const { reader, operations, waits } = judging("MERGEABLE", NO_LINKS, true);

        await reader.linksFor([34]);

        expect(operations()).toEqual(["LinkedIssuesBatch"]);
        expect(waits).toEqual([]);
    });

    it("answers the links and waits, in the one POST, where both are wanted", async () => {
        const { reader, operations, waits } = judging("UNKNOWN", EVERY_GROUP, true);

        const answered = await reader.linksFor([34]);

        expect(operations()).toEqual(["LinkedIssuesBatch"]);
        expect(answered.get(34)).toEqual([{ kind: "issue", number: 12 }]);
        expect(waits).toEqual([VERDICT_GAP_MS]);
    });

    it("does not wait for a merge no enabled capability asks about", async () => {
        const { reader, waits } = judging("UNKNOWN", EVERY_GROUP, false);

        const answered = await reader.linksFor([34]);

        expect(answered.get(34)).toEqual([{ kind: "issue", number: 12 }]);
        expect(waits).toEqual([]);
    });

    it("sends nothing when there is no pull request to ask about", async () => {
        const { reader, urls, waits } = judging("UNKNOWN", NO_LINKS, true);

        await reader.linksFor([]);

        expect(urls()).toEqual([]);
        expect(waits).toEqual([]);
    });

    it("does not wait on a batch GitHub refused", async () => {
        const waits: number[] = [];
        const { reader } = readerOver(
            { ...wholeRepository(), "/graphql": refuses(502) },
            configWith(),
            NO_LINKS,
            {
                mergesAsked: true,
                sleep: (milliseconds) => {
                    waits.push(milliseconds);
                    return Promise.resolve();
                },
            },
        );

        const answered = await reader.linksFor([34]);

        expect(answered.get(34)).toBe(UNREAD);
        expect(waits).toEqual([]);
    });

    it("goes on with the links when the wait itself breaks", async () => {
        const { reader } = readerOver(
            { ...wholeRepository(), "/graphql": linkAnswerJudged("UNKNOWN") },
            configWith(),
            EVERY_GROUP,
            { mergesAsked: true, sleep: () => Promise.reject(new Error("no timer")) },
        );

        const answered = await reader.linksFor([34]);

        expect(answered.get(34)).toEqual([{ kind: "issue", number: 12 }]);
    });
});

describe("the review group — the three reads protocol 6.9 confirmed", () => {
    const context = (routes: Readonly<Record<string, ResponseStep>> = REVIEW_ROUTES) => ({
        http: httpHarness([routed(routes)], { outcomes: SWEEP_GRANTS }).client,
        repository: TEST_REPOSITORY,
        config: NO_CONFIG,
    });

    it("is READ on a pull-request record, now that all three reads are confirmed", async () => {
        const { reader } = readerOver({ ...wholeRepository(), ...REVIEW_ROUTES });
        const items = await listed(reader);

        const record = await pullFacts(reader, items[1]!, [items[0]!]);

        expect(record.review).not.toBe(UNREAD);
        expect(record.review).toEqual({
            changesRequestedAt: new Date("2026-08-26T00:00:00Z"),
            reapableSince: {
                needsRevision: new Date("2026-08-27T00:00:00Z"),
                changesRequested: new Date("2026-08-26T00:00:00Z"),
                draft: new Date("2026-08-25T00:00:00Z"),
            },
            lastCommitAt: new Date("2026-08-30T00:00:00Z"),
        });
    });

    it("reads readiness with the opening, and leaves it unread when the opening is undated", async () => {
        const routes = { ...wholeRepository(), ...REVIEW_ROUTES };
        const { reader } = readerOver(routes);
        const items = await listed(reader);
        expect((await pullFacts(reader, items[1]!, [items[0]!])).readiness).toEqual({
            draft: true,
            openedAt: new Date("2026-08-01T00:00:00Z"),
        });

        const undated = readerOver({ ...routes, "/pulls/34": json({ draft: true }) });
        const record = await pullFacts(undated.reader, items[1]!, [items[0]!]);
        expect(record.readiness).toBe(UNREAD);
    });

    it("reads all three facts when asked directly", async () => {
        await expect(readReview(context(), 34)).resolves.toEqual({
            ok: true,
            value: {
                changesRequestedAt: new Date("2026-08-26T00:00:00Z"),
                reapableSince: {
                    // The no-file configuration maps every meaning by default (D203), so the labeled event dates it.
                    needsRevision: new Date("2026-08-27T00:00:00Z"),
                    changesRequested: new Date("2026-08-26T00:00:00Z"),
                    draft: new Date("2026-08-25T00:00:00Z"),
                },
                lastCommitAt: new Date("2026-08-30T00:00:00Z"),
            },
        });
    });

    const review = (login: string, state: string, at: string) => ({
        state,
        user: { login },
        submitted_at: at,
    });

    it.each(["DISMISSED", "APPROVED"])(
        "folds each reviewer to their latest DECIDING state: %s lifts a request",
        async (state) => {
            const lifted = {
                "/pulls/34/reviews": json([
                    review("linus", "CHANGES_REQUESTED", "2026-08-26T00:00:00Z"),
                    review("linus", state, "2026-08-27T00:00:00Z"),
                ]),
            };
            await expect(readChangesRequestedAt(context(lifted), 34)).resolves.toEqual({
                ok: true,
                value: null,
            });
        },
    );

    it("answers the newest change request still standing, whoever made it", async () => {
        const reviews = {
            "/pulls/34/reviews": json([
                review("linus", "CHANGES_REQUESTED", "2026-08-26T00:00:00Z"),
                review("ada", "CHANGES_REQUESTED", "2026-08-28T00:00:00Z"),
                review("grace", "CHANGES_REQUESTED", "2026-08-29T00:00:00Z"),
                review("grace", "APPROVED", "2026-08-30T00:00:00Z"),
                review("linus", "COMMENTED", "2026-08-31T00:00:00Z"),
            ]),
        };
        await expect(readChangesRequestedAt(context(reviews), 34)).resolves.toEqual({
            ok: true,
            value: new Date("2026-08-28T00:00:00Z"),
        });
    });

    const deleted = (id: number, state: string, at: string) => ({
        id,
        state,
        user: null,
        submitted_at: at,
    });

    it("keeps the latest anonymous request when an account named ghost approves", async () => {
        const reviews = {
            "/pulls/34/reviews": json([
                deleted(1, "CHANGES_REQUESTED", "2026-08-25T00:00:00Z"),
                deleted(2, "CHANGES_REQUESTED", "2026-08-26T00:00:00Z"),
                deleted(3, "COMMENTED", "2026-08-26T01:00:00Z"),
                deleted(4, "PENDING", "2026-08-26T02:00:00Z"),
                review("ghost", "APPROVED", "2026-08-27T00:00:00Z"),
            ]),
        };
        await expect(readChangesRequestedAt(context(reviews), 34)).resolves.toEqual({
            ok: true,
            value: new Date("2026-08-26T00:00:00Z"),
        });
    });

    it.each(["APPROVED", "DISMISSED"])(
        "cannot tell whose request an anonymous %s would clear",
        async (state) => {
            const reviews = {
                "/pulls/34/reviews": json([
                    deleted(1, "CHANGES_REQUESTED", "2026-08-26T00:00:00Z"),
                    deleted(2, state, "2026-08-27T00:00:00Z"),
                ]),
            };
            await expect(readChangesRequestedAt(context(reviews), 34)).resolves.toEqual({
                ok: false,
                detail: "#34 reviews: the reviewer was unknown",
            });
        },
    );

    it("does not act on a request followed by an unknown anonymous state", async () => {
        const reviews = {
            "/pulls/34/reviews": json([
                deleted(1, "CHANGES_REQUESTED", "2026-08-26T00:00:00Z"),
                deleted(2, "approved", "2026-08-27T00:00:00Z"),
            ]),
        };
        await expect(readChangesRequestedAt(context(reviews), 34)).resolves.toEqual({
            ok: false,
            detail: "#34 reviews: a review was unreadable",
        });
    });

    it("reads a dismissed anonymous review as no standing request", async () => {
        const reviews = {
            "/pulls/34/reviews": json([deleted(1, "DISMISSED", "2026-08-26T00:00:00Z")]),
        };
        await expect(readChangesRequestedAt(context(reviews), 34)).resolves.toEqual({
            ok: true,
            value: null,
        });
    });

    it.each([
        { id: 1, user: {} },
        { id: 1, user: { login: null } },
        { user: null },
        { id: 0, user: null },
        { id: 1.5, user: null },
        { id: Number.MAX_SAFE_INTEGER + 1, user: null },
    ])("refuses an unreadable reviewer or review id %j", async (entry) => {
        const reviews = { "/pulls/34/reviews": json([{ ...entry, state: "APPROVED" }]) };
        await expect(readChangesRequestedAt(context(reviews), 34)).resolves.toEqual({
            ok: false,
            detail: "#34 reviews: a review was unreadable",
        });
    });

    it("refuses an undated change request rather than guessing when it stood", async () => {
        const undated = {
            "/pulls/34/reviews": json([{ state: "CHANGES_REQUESTED", user: { login: "linus" } }]),
        };
        await expect(readChangesRequestedAt(context(undated), 34)).resolves.toEqual({
            ok: false,
            detail: "#34 reviews: a change request was undated",
        });
    });

    it("dates a pull request nobody reviewed from the moment it opened", async () => {
        const untouched = {
            "/pulls/34": json({ draft: false, created_at: "2026-08-01T00:00:00Z" }),
            "/issues/34/timeline": json([{ event: "labeled", created_at: "2026-08-30T00:00:00Z" }]),
        };
        await expect(readReapableSince(context(untouched), 34)).resolves.toEqual({
            ok: true,
            value: {
                needsRevision: new Date("2026-08-01T00:00:00Z"),
                changesRequested: new Date("2026-08-01T00:00:00Z"),
                draft: new Date("2026-08-01T00:00:00Z"),
            },
        });
    });

    it("answers a commitless pull request `null` rather than unread", async () => {
        await expect(
            readLastCommitAt(context({ "/pulls/34/commits": json([]) }), 34),
        ).resolves.toEqual({
            ok: true,
            value: null,
        });
    });

    /** `count` commits a minute apart, paged as GitHub pages them; the last is the newest. */
    const commitPages = (count: number): Record<string, ResponseStep> => {
        const commits = Array.from({ length: count }, (_, minute) => ({
            commit: {
                committer: { date: new Date(Date.UTC(2026, 7, 1, 0, minute)).toISOString() },
            },
        }));
        const pages = Math.ceil(count / 100);
        const last = { link: `<https://api.github.com/x?page=${String(pages)}>; rel="last"` };
        return Object.fromEntries(
            Array.from({ length: pages }, (_, index) => [
                `/pulls/34/commits?per_page=100&page=${String(index + 1)}`,
                json(commits.slice(index * 100, (index + 1) * 100), index === 0 ? last : undefined),
            ]),
        );
    };

    it("reads the newest of 249 commits, one short of GitHub's ceiling", async () => {
        await expect(readLastCommitAt(context(commitPages(249)), 34)).resolves.toEqual({
            ok: true,
            value: new Date(Date.UTC(2026, 7, 1, 0, 248)),
        });
    });

    it("refuses a pull request whose commits reach GitHub's 250 ceiling", async () => {
        await expect(readLastCommitAt(context(commitPages(250)), 34)).resolves.toEqual({
            ok: false,
            detail: "#34 commits: GitHub lists at most 250, and this pull request reached that limit",
        });
    });

    it("reads the newest commit or `/working` as current pull-request activity", async () => {
        const routes = {
            "/pulls/34/commits": json([
                { commit: { committer: { date: "2026-08-28T00:00:00Z" } } },
            ]),
            "/issues/34/comments": json([
                {
                    user: { login: "linus" },
                    created_at: "2026-08-30T00:00:00Z",
                    body: "/working",
                },
            ]),
        };

        await expect(readPullRequestActivity(context(routes), 34, "/working")).resolves.toEqual({
            ok: true,
            value: new Date("2026-08-30T00:00:00Z"),
        });
    });

    it.each([
        ["a draft that is not a boolean", { "/pulls/34": json({ draft: "yes" }) }],
        ["a review with no state", { "/pulls/34/reviews": json([{ user: { login: "l" } }]) }],
        ["an undated mode event", { "/issues/34/timeline": json([{ event: "convert_to_draft" }]) }],
        ["an undated commit", { "/pulls/34/commits": json([{ commit: {} }]) }],
        ["a pull request that is not an object", { "/pulls/34": json([]) }],
        ["a pull request with no created_at", { "/pulls/34": json({ draft: false }) }],
    ])("refuses %s", async (_what, override) => {
        const outcome = await readReview(context({ ...REVIEW_ROUTES, ...override }), 34);

        expect(outcome.ok).toBe(false);
    });

    it("refuses a pull request read that GitHub declined", async () => {
        await expect(readDraft(context({ "/pulls/34": refuses(403) }), 34)).resolves.toEqual({
            ok: false,
            detail: "#34 pull request: forbiddenUnrecognized",
        });
    });
});

describe("what one cold item sends", () => {
    const REPO = `/repos/${TEST_REPOSITORY.owner}/${TEST_REPOSITORY.repo}`;

    /** Every send after the open-item list, as the path it asked GitHub for. */
    const walked = (urls: () => string[], after: number): string[] =>
        urls()
            .slice(after)
            .map((url) => new URL(url).pathname);

    /** The whole repository with the pull request's own reads answering too. */
    const coldRepository = () => ({ ...wholeRepository(), ...REVIEW_ROUTES });

    it("reads an issue's timeline, then its comments", async () => {
        const { reader, urls } = readerOver(coldRepository());
        const items = await listed(reader);
        const listCalls = urls().length;

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).not.toBe(UNREAD);
        expect(walked(urls, listCalls)).toEqual([
            `${REPO}/issues/12/timeline`,
            `${REPO}/issues/12/comments`,
        ]);
    });

    it("reads an issue's timeline alone when the repository maps no `working`", async () => {
        const { reader, urls } = readerOver(coldRepository(), configWith(""));
        const items = await listed(reader);
        const listCalls = urls().length;

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).not.toBe(UNREAD);
        expect(walked(urls, listCalls)).toEqual([`${REPO}/issues/12/timeline`]);
    });

    it("sends nothing for an issue nobody is assigned to", async () => {
        const { reader, urls } = readerOver({
            ...coldRepository(),
            "/issues?": json([{ ...ISSUE_ROW, assignees: [] }, PULL_ROW]),
        });
        const items = await listed(reader);
        const listCalls = urls().length;

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.assignees).toEqual([]);
        expect(walked(urls, listCalls)).toEqual([]);
    });

    it("reads a pull request in five: timeline, comments, reviews, pull, commits", async () => {
        const { reader, urls } = readerOver(coldRepository());
        const items = await listed(reader);
        const closes = await closesFor(reader, 34);
        const listCalls = urls().length;

        const record = await reader.pullRequestFacts(items[1]!, [], closes);

        for (const group of [record.assignees, record.links, record.review, record.readiness]) {
            expect(group).not.toBe(UNREAD);
        }
        // The links arrived with the list, so the record itself sends no POST.
        expect(walked(urls, listCalls)).toEqual([
            `${REPO}/issues/34/timeline`,
            `${REPO}/issues/34/comments`,
            `${REPO}/pulls/34/reviews`,
            `${REPO}/pulls/34`,
            `${REPO}/pulls/34/commits`,
        ]);
    });

    /**
     * The read table by enabled set (D195): a repository whose only sweep
     * capability needs `review` pays for the three reads that group folds and
     * for nothing else — its issues cost no call at all.
     */
    it("sends the review reads alone, and nothing for an issue, for a `review`-only set", async () => {
        const { reader, urls } = readerOver(coldRepository(), configWith(), {
            issue: [],
            pullRequest: ["review"],
        });
        const items = await listed(reader);
        const listCalls = urls().length;

        const pull = await pullFacts(reader, items[1]!, [items[0]!]);
        const issue = await reader.issueFacts(items[0]!, [items[1]!.item]);

        expect(pull.review).not.toBe(UNREAD);
        for (const group of [pull.assignees, pull.links, pull.readiness]) {
            expect(group).toBe(UNREAD);
        }
        expect(issue.assignees).toBe(UNREAD);
        expect(issue.links).toBe(UNREAD);
        expect(walked(urls, listCalls)).toEqual([
            `${REPO}/pulls/34/reviews`,
            `${REPO}/pulls/34`,
            `${REPO}/issues/34/timeline`,
            `${REPO}/pulls/34/commits`,
        ]);
    });

    /**
     * A stored read stands in for the reads that made it (D193). The record is built
     * where a read one is, so it carries this sweep's instant and the list's own fields.
     */
    it("takes a record's groups from a stored read, and sends nothing for them", async () => {
        const { reader, urls } = readerOver(coldRepository());
        const items = await listed(reader);
        const listCalls = urls().length;
        const clocks = [
            {
                login: "ada",
                assignedAt: new Date("2026-07-01T00:00:00Z"),
                lastWorkingAt: null,
            },
        ];

        const issue = await reader.issueFacts(items[0]!, [], { assignees: clocks });
        const pull = await reader.pullRequestFacts(items[1]!, [], UNREAD, {
            assignees: clocks,
            links: { issues: [] },
            review: UNREAD,
            readiness: { draft: true, openedAt: new Date("2026-07-01T00:00:00.000Z") },
        });

        expect(walked(urls, listCalls)).toEqual([]);
        expect(issue.assignees).toEqual(clocks);
        expect(pull).toMatchObject({
            item: { kind: "pullRequest", number: 34 },
            observedAt: NOW,
            trigger: { kind: "sweep" },
            author: "grace",
            links: { issues: [] },
            review: UNREAD,
            readiness: { draft: true },
        });
    });

    it("reads a pull request in four when the repository maps no `working`", async () => {
        const { reader, urls } = readerOver(coldRepository(), configWith(""));
        const items = await listed(reader);
        const closes = await closesFor(reader, 34);
        const listCalls = urls().length;

        const record = await reader.pullRequestFacts(items[1]!, [], closes);

        expect(record.review).not.toBe(UNREAD);
        expect(walked(urls, listCalls)).toEqual([
            `${REPO}/issues/34/timeline`,
            `${REPO}/pulls/34/reviews`,
            `${REPO}/pulls/34`,
            `${REPO}/pulls/34/commits`,
        ]);
    });

    it("reads a pull request nobody is assigned to in four, with no comments", async () => {
        const { reader, urls } = readerOver({
            ...coldRepository(),
            "/issues?": json([ISSUE_ROW, { ...PULL_ROW, assignees: [] }]),
        });
        const items = await listed(reader);
        const closes = await closesFor(reader, 34);
        const listCalls = urls().length;

        const record = await reader.pullRequestFacts(items[1]!, [], closes);

        expect(record.assignees).toEqual([]);
        expect(record.review).not.toBe(UNREAD);
        expect(walked(urls, listCalls)).toEqual([
            `${REPO}/pulls/34/reviews`,
            `${REPO}/pulls/34`,
            `${REPO}/issues/34/timeline`,
            `${REPO}/pulls/34/commits`,
        ]);
    });
});

describe("the projection", () => {
    it("is the mapped meanings of the labels the list carried", async () => {
        const { reader } = readerOver(wholeRepository());
        const items = await listed(reader);

        const issue = await reader.issueFacts(items[0]!, []);
        const pull = await pullFacts(reader, items[1]!, []);

        expect(issue.position).toEqual({
            kind: "position",
            state: { meaning: "awaitingTriage", blocked: false, closedBy: null },
            ignored: [],
        });
        expect(issue.skills).toEqual(["beginner"]);
        expect(pull.position).toMatchObject({ kind: "position", state: { meaning: null } });
    });

    it("carries the closure the list reported rather than assuming it open", async () => {
        const { reader } = readerOver({
            ...wholeRepository(),
            "/issues?": json([{ ...ISSUE_ROW, state: "closed" }]),
        });
        const items = await listed(reader);

        const record = await reader.issueFacts(items[0]!, []);

        expect(record.position).toMatchObject({ state: { closedBy: "closedByHuman" } });
    });
});
