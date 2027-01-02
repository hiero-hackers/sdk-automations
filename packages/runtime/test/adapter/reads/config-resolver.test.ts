/**
 * `configAtHead` — the read behind the pull-request configuration report.
 *
 * A pull request that leaves `hammock.yml` alone costs the files list and
 * nothing else. One that touches it costs one GraphQL read more: the test merge,
 * with the file at the merge and at the base it was made on (protocol 6.19).
 * Where GitHub holds no merge, the pull request's own copy is read instead.
 *
 * The arm never guesses. A list it could not walk, a merge it could not read and a
 * missing file the list did not explain are all `unavailable`
 * (`design/architecture.md` §2).
 */

import { describe, expect, it } from "vitest";
import {
    ABSENT_CONFIG_REVISION,
    flag,
    NO_CONFIG,
    spec,
    type AdmittedCapability,
    type ConfigAtHead,
    type PermissionGrant,
    type ResolverAnswer,
    type ResolverSource,
} from "@hiero-hackers/automation-core";
import {
    CONFIRMED_RESOLVER_READS,
    createResolverSource,
} from "../../../src/adapter/reads/resolvers/index.ts";
import { VERDICT_GAP_MS } from "../../../src/adapter/reads/test-merge.ts";
import { httpHarness, installationToken, success, type ResponseStep } from "../harness.ts";

const REPOSITORY = { owner: "Hiero-Hackers", repo: "SDK-Automations" } as const;
const PULL = { kind: "pullRequest", number: 34 } as const;
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const BASE = "ba5e".repeat(10);
const REPO_URL = "https://api.github.com/repos/Hiero-Hackers/SDK-Automations";
const GRAPHQL_URL = "https://api.github.com/graphql";

/**
 * The declarations a proposed document is judged against.
 *
 * Written here rather than imported: `packages/runtime/test/adapter/` may not
 * reach into the capabilities package (`.dependency-cruiser.cjs`), and this arm
 * should be tested against a list it controls anyway — what it must do with a
 * declaration is the same whichever capability supplied it.
 */
const KNOWN: readonly AdmittedCapability[] = [
    {
        name: "triageQueue",
        settings: spec({ announce: flag({ default: false, doc: "Say so in a comment." }) }),
        requiredMappings: { labels: ["awaitingTriage"] },
    },
];

/** What the documented workflow grants that these reads need. */
const GRANTS: readonly PermissionGrant[] = ["contents:read", "pull_requests:read"];

/** A resolver source over scripted responses; `sleep` records each pause and ends it at once. */
function source(
    steps: readonly ResponseStep[],
    grants = GRANTS,
    sleep: (milliseconds: number) => Promise<void> = () => Promise.resolve(),
) {
    const harness = httpHarness(steps, {
        outcomes: [{ ok: true, token: { ...installationToken("resolver-token"), grants } }],
    });
    const waits: number[] = [];
    return {
        resolve: createResolverSource({
            http: harness.client,
            repository: REPOSITORY,
            config: NO_CONFIG,
            knownCapabilities: KNOWN,
            sleep: async (milliseconds) => {
                waits.push(milliseconds);
                await sleep(milliseconds);
            },
        }),
        urls: () => harness.scripted.calls.map((call) => call.url),
        bodies: () => harness.scripted.calls.map((call) => String(call.init.body)),
        waits,
    };
}

const ask = (resolve: ResolverSource): Promise<ResolverAnswer<ConfigAtHead>> =>
    resolve("configAtHead", { item: PULL });

const fileEntry = (over: Record<string, unknown> = {}) => ({
    filename: "hammock.yml",
    status: "modified",
    ...over,
});

/** A contents response, exactly as the config source's decoder reads one. */
const contents = (text: string) =>
    success(
        JSON.stringify({
            sha: "a".repeat(40),
            type: "file",
            encoding: "base64",
            content: Buffer.from(text, "utf8").toString("base64"),
        }),
    );

/** The file as the test merge's query answers it at one commit; `null` is a commit without it. */
const blob = (text: string | null, over: Record<string, unknown> = {}) =>
    text === null
        ? null
        : {
              object: {
                  oid: Buffer.from(text).toString("hex").padEnd(40, "0").slice(0, 40),
                  isTruncated: false,
                  isBinary: false,
                  text,
                  ...over,
              },
          };

/** GraphQL's own error for a `file` a commit does not hold, sent beside the data. */
const notFound = (...path: string[]) => ({ type: "NOT_FOUND", path: [...path, "file"] });

interface Merge {
    readonly before: string | null;
    readonly after: string | null;
    /** The file at the default branch's tip, where that is no longer `before`. */
    readonly tip?: string | null;
    readonly baseRefName?: string;
}

/**
 * One test-merge answer; `null` is a pull request GitHub holds no merge for. A step is BUILT
 * per test, since a `Response` body is a stream that reads once.
 */
function testMerge(merge: Merge | null, pull: Record<string, unknown> = {}) {
    const tip = merge?.tip === undefined ? (merge?.before ?? null) : merge.tip;
    const missing = [
        ...(tip === null ? [notFound("repository", "defaultBranchRef", "target")] : []),
        ...(merge !== null && merge.after === null ? [notFound("potentialMergeCommit")] : []),
        ...(merge !== null && merge.before === null ? [notFound("parents", "nodes", "0")] : []),
    ];
    return success(
        JSON.stringify({
            data: {
                rateLimit: { cost: 1 },
                repository: {
                    defaultBranchRef: { name: "main", target: { file: blob(tip) } },
                    pullRequest: {
                        number: 34,
                        baseRefName: merge?.baseRefName ?? "main",
                        headRefOid: HEAD,
                        mergeable: merge === null ? "CONFLICTING" : "MERGEABLE",
                        potentialMergeCommit:
                            merge === null
                                ? null
                                : {
                                      file: blob(merge.after),
                                      parents: {
                                          nodes: [{ oid: BASE, file: blob(merge.before) }],
                                      },
                                  },
                        ...pull,
                    },
                },
            },
            ...(missing.length === 0 ? {} : { errors: missing }),
        }),
    );
}

/** The test merge asked about a path it holds on neither side. */
const nowhere = () => testMerge({ before: null, after: null });
const LEGACY = "sdk-automations.yml";

const BEFORE = `schemaVersion: 2
mode: dry-run
`;

const PROPOSED = `schemaVersion: 2
mode: active
capabilities:
  triageQueue:
    enabled: true
    announce: true
mappings:
  labels:
    awaitingTriage: "status: triage"
`;

describe("configAtHead", () => {
    it("is a read the endpoint matrix has confirmed", () => {
        expect(CONFIRMED_RESOLVER_READS).toContain("configAtHead");
    });

    it("refuses an input that does not name a pull request", async () => {
        const { resolve, urls } = source([success("[]")]);

        expect(await resolve("configAtHead", { item: { kind: "issue", number: 3 } })).toMatchObject(
            { ok: false, reason: "unavailable" },
        );
        expect(urls()).toEqual([]);
    });

    it("answers an untouched file from the file list alone, and reads nothing else", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([{ filename: "src/a.ts", status: "added" }])),
        ]);

        expect(await ask(resolve)).toEqual({ ok: true, value: { touched: false } });
        expect(urls()).toEqual([`${REPO_URL}/pulls/34/files?per_page=100&page=1`]);
    });

    it("walks the file list to the page the configuration sits on", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([{ filename: "src/a.ts", status: "added" }]), {
                link: `<${REPO_URL}/pulls/34/files?per_page=100&page=2>; rel="last"`,
            }),
            success(JSON.stringify([fileEntry()])),
            testMerge({ before: BEFORE, after: PROPOSED }),
        ]);

        const answer = await ask(resolve);

        expect(answer.ok && answer.value.touched).toBe(true);
        expect(urls()).toHaveLength(3);
    });

    it("walks on through next-only headers, the shape cursor pagination sends", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([{ filename: "src/a.ts", status: "added" }]), {
                link: `<${REPO_URL}/pulls/34/files?after=c1>; rel="next"`,
            }),
            success(JSON.stringify([{ filename: "src/b.ts", status: "added" }]), {
                link: `<${REPO_URL}/pulls/34/files?after=c2>; rel="next"`,
            }),
            success(JSON.stringify([fileEntry()]), {
                link: `<${REPO_URL}/pulls/34/files?page=2>; rel="prev"`,
            }),
            testMerge({ before: BEFORE, after: PROPOSED }),
        ]);

        const answer = await ask(resolve);

        expect(answer.ok && answer.value.touched).toBe(true);
        expect(urls()).toHaveLength(4);
    });

    it("refuses a next-only list that runs past the walk", async () => {
        // A step that BUILDS its response: it is replayed for every page, and a
        // `Response` body reads once.
        const { resolve, urls } = source([
            () =>
                success(JSON.stringify([{ filename: "src/a.ts", status: "added" }]), {
                    link: `<${REPO_URL}/pulls/34/files?after=c>; rel="next"`,
                }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: false,
            reason: "unavailable",
            detail: expect.stringContaining("exceeded 10 pages"),
        });
        expect(urls()).toHaveLength(10);
    });

    it("refuses a list longer than the walk rather than calling the file untouched", async () => {
        // A step that BUILDS its response, because this one is replayed for
        // every page after the first and a `Response` body reads once.
        const { resolve, urls } = source([
            () =>
                success(JSON.stringify([{ filename: "src/a.ts", status: "added" }]), {
                    link: `<${REPO_URL}/pulls/34/files?per_page=100&page=11>; rel="last"`,
                }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: false,
            reason: "unavailable",
            detail: expect.stringContaining("exceeded 10 pages"),
        });
        expect(urls()).toHaveLength(10);
    });

    it.each([
        ["a body that is not a list", "{}"],
        ["an entry with no filename", JSON.stringify([{ status: "added" }])],
        ["an entry with no status", JSON.stringify([{ filename: "hammock.yml" }])],
    ])("refuses %s", async (_what, body) => {
        const { resolve } = source([success(body)]);

        expect(await ask(resolve)).toMatchObject({ ok: false, reason: "unavailable" });
    });

    it("carries a refused file-list call through as the resolver's own failure", async () => {
        const { resolve } = source([new Response("no", { status: 403 })]);

        expect(await ask(resolve)).toMatchObject({ ok: false });
    });
});

describe("configAtHead, where GitHub holds a test merge", () => {
    it("answers the file as merged and the file it was merged onto, in one read more", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([fileEntry()])),
            testMerge({ before: BEFORE, after: PROPOSED }),
        ]);

        const answer = await ask(resolve);

        expect(answer).toMatchObject({
            ok: true,
            value: {
                touched: true,
                result: { ok: true, config: { mode: "active" } },
                before: {
                    compared: true,
                    branch: "main",
                    commit: BASE.slice(0, 7),
                    stale: false,
                    result: { ok: true, config: { mode: "dry-run" } },
                },
            },
        });
        // The settings resolved against the spec that admitted them.
        expect(
            answer.ok && answer.value.touched && answer.value.result.ok
                ? answer.value.result.config.capabilities["triageQueue"]
                : null,
        ).toEqual({ enabled: true, settings: { announce: true } });
        expect(urls()).toEqual([`${REPO_URL}/pulls/34/files?per_page=100&page=1`, GRAPHQL_URL]);
    });

    it.each([
        ["the file as merged", { before: BEFORE, after: "mode: loud\n" }, "result"],
        ["the file it was merged onto", { before: "mode: loud\n", after: PROPOSED }, "before"],
    ] as const)(
        "carries a rejection of %s back as the parser's own errors",
        async (_what, merge, side) => {
            const { resolve } = source([success(JSON.stringify([fileEntry()])), testMerge(merge)]);

            const rejection = { ok: false, errors: [{ code: "modeInvalid" }] };
            expect(await ask(resolve)).toMatchObject({
                ok: true,
                value:
                    side === "result" ? { result: rejection } : { before: { result: rejection } },
            });
        },
    );

    it("marks the comparison stale once the default branch holds another file", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry()])),
            testMerge({ before: BEFORE, after: PROPOSED, tip: "mode: observe\n" }),
        ]);

        expect(await ask(resolve)).toMatchObject({ value: { before: { stale: true } } });
    });

    it.each([
        ["a file the pull request adds", "added"],
        ["a file renamed to the path", "renamed"],
    ])("reads %s against the parser's no-file result", async (_what, status) => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ status })])),
            testMerge({ before: null, after: PROPOSED }),
            nowhere(),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: {
                result: { ok: true, config: { mode: "active" } },
                before: {
                    compared: true,
                    stale: false,
                    result: { ok: true, config: { revision: ABSENT_CONFIG_REVISION } },
                },
            },
        });
    });

    it.each([
        ["a deletion", fileEntry({ status: "removed" })],
        [
            "a rename away from the path",
            {
                filename: "renamed.yml",
                status: "renamed",
                previous_filename: "hammock.yml",
            },
        ],
    ])("reads %s as the parser's no-file result against the file before", async (_what, entry) => {
        const { resolve, urls } = source([
            success(JSON.stringify([entry])),
            testMerge({ before: BEFORE, after: null }),
            nowhere(),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: {
                touched: true,
                revision: ABSENT_CONFIG_REVISION,
                result: { ok: true, config: { ...NO_CONFIG, revision: ABSENT_CONFIG_REVISION } },
                before: { compared: true, result: { ok: true, config: { mode: "dry-run" } } },
            },
        });
        expect(urls()).toHaveLength(3);
    });

    it("says so, and compares nothing, for a pull request into another branch", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry()])),
            testMerge({ before: BEFORE, after: PROPOSED, baseRefName: "release/1.x" }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: {
                result: { ok: true, config: { mode: "active" } },
                before: { compared: false, why: "notDefaultBranch", branch: "release/1.x" },
            },
        });
    });

    /** Absence is the one answer the file list must explain (D51, D122). */
    it.each([
        ["a file the list says is there, missing from the merge", "modified", BEFORE, null],
        ["a file the list says was there, missing before", "modified", null, PROPOSED],
        ["a file the list says was removed, still in the merge", "removed", BEFORE, PROPOSED],
    ])("refuses %s", async (_what, status, before, after) => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ status })])),
            testMerge({ before, after }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: false,
            reason: "unavailable",
            detail: expect.stringContaining("disagree"),
        });
    });
});

/** `hammock.yml` is the file wherever it is present; `sdk-automations.yml` is read only where it is not. */
describe("configAtHead, across the file's two names", () => {
    const pathsAsked = (bodies: readonly string[]): unknown[] =>
        bodies
            .slice(1)
            .map((body) => (JSON.parse(body) as { variables: { path: unknown } }).variables.path);

    it("compares a rename to hammock.yml with the file under its earlier name", async () => {
        const { resolve, bodies } = source([
            success(JSON.stringify([fileEntry({ status: "renamed", previous_filename: LEGACY })])),
            testMerge({ before: null, after: PROPOSED }),
            testMerge({ before: BEFORE, after: null }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: {
                touched: true,
                result: { ok: true, config: { mode: "active" } },
                before: {
                    compared: true,
                    commit: BASE.slice(0, 7),
                    stale: false,
                    result: { ok: true, config: { mode: "dry-run" } },
                },
            },
        });
        expect(pathsAsked(bodies())).toEqual(["hammock.yml", LEGACY]);
    });

    it("reports an edit to the earlier name where hammock.yml is on neither side", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ filename: LEGACY })])),
            nowhere(),
            testMerge({ before: BEFORE, after: PROPOSED }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: {
                result: { ok: true, config: { mode: "active" } },
                before: { compared: true, result: { ok: true, config: { mode: "dry-run" } } },
            },
        });
    });

    it("reads hammock.yml alone where it stands on both sides, whatever the earlier name holds", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([fileEntry({ filename: LEGACY })])),
            testMerge({ before: BEFORE, after: BEFORE }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: {
                touched: true,
                result: { ok: true, config: { mode: "dry-run" } },
                before: { compared: true, result: { ok: true, config: { mode: "dry-run" } } },
            },
        });
        expect(urls()).toHaveLength(2);
    });

    it("marks the comparison stale once the default branch holds another earlier-named file", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ status: "added" })])),
            testMerge({ before: null, after: PROPOSED }),
            testMerge({ before: BEFORE, after: BEFORE, tip: "mode: observe\n" }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            value: { before: { stale: true, result: { config: { mode: "dry-run" } } } },
        });
    });

    it.each([
        ["gone from the merge", BEFORE, null],
        ["new in the merge", null, BEFORE],
    ])(
        "refuses an earlier-named file the list never named and is %s",
        async (_what, before, after) => {
            const { resolve } = source([
                success(JSON.stringify([fileEntry({ status: "added" })])),
                testMerge({ before: null, after: PROPOSED }),
                testMerge({ before, after }),
            ]);

            expect(await ask(resolve)).toMatchObject({
                ok: false,
                reason: "unavailable",
                detail: expect.stringContaining("disagree"),
            });
        },
    );

    it.each([
        ["no merge", () => testMerge(null)],
        [
            "a merge made on another base",
            () =>
                testMerge(null, {
                    mergeable: "MERGEABLE",
                    potentialMergeCommit: {
                        file: null,
                        parents: { nodes: [{ oid: "f".repeat(40), file: null }] },
                    },
                }),
        ],
    ])("refuses where the second read holds %s", async (_what, second) => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ status: "added" })])),
            testMerge({ before: null, after: PROPOSED }),
            second(),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: false,
            reason: "unavailable",
            detail: expect.stringContaining("changed between"),
        });
    });

    it("carries a refused second read through as the resolver's own failure", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ status: "added" })])),
            testMerge({ before: null, after: PROPOSED }),
            success("[]"),
        ]);

        expect(await ask(resolve)).toMatchObject({ ok: false, reason: "unavailable" });
    });

    it("keeps walking the file list for the other name once it has found one", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([fileEntry({ filename: LEGACY, status: "removed" })]), {
                link: `<${REPO_URL}/pulls/34/files?per_page=100&page=2>; rel="last"`,
            }),
            success(JSON.stringify([fileEntry({ status: "added" })])),
            testMerge({ before: null, after: PROPOSED }),
            testMerge({ before: BEFORE, after: null }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { before: { compared: true, result: { config: { mode: "dry-run" } } } },
        });
        expect(urls()).toHaveLength(4);
    });
});

describe("configAtHead, where GitHub holds no test merge", () => {
    it.each([
        ["a conflict", "CONFLICTING", "conflicting"],
        ["a merge GitHub calls clean and does not hold", "MERGEABLE", "mergeUnknown"],
    ])(
        "reads the pull request's own copy at its head commit for %s, and says which",
        async (_what, mergeable, why) => {
            const { resolve, urls, waits } = source([
                success(JSON.stringify([fileEntry()])),
                testMerge(null, { mergeable }),
                contents(PROPOSED),
            ]);

            expect(await ask(resolve)).toMatchObject({
                ok: true,
                value: {
                    touched: true,
                    result: { ok: true, config: { mode: "active" } },
                    before: { compared: false, why },
                },
            });
            expect(urls()[2]).toBe(`${REPO_URL}/contents/hammock.yml?ref=${HEAD}`);
            expect(waits).toEqual([]);
        },
    );

    it("names the other branch first, where the pull request also targets one", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry()])),
            testMerge(null, { baseRefName: "release/1.x" }),
            contents(PROPOSED),
        ]);

        expect(await ask(resolve)).toMatchObject({
            value: { before: { compared: false, why: "notDefaultBranch", branch: "release/1.x" } },
        });
    });

    it("reads a deletion as the parser's no-file result, asking only for the earlier name", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([fileEntry({ status: "removed" })])),
            testMerge(null),
            new Response("{}", { status: 404 }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { revision: ABSENT_CONFIG_REVISION, before: { compared: false } },
        });
        expect(urls().slice(2)).toEqual([`${REPO_URL}/contents/${LEGACY}?ref=${HEAD}`]);
    });

    it("reads the earlier name's file where the deleted one leaves it in charge", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ status: "removed" })])),
            testMerge(null),
            contents(BEFORE),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { result: { ok: true, config: { mode: "dry-run" } } },
        });
    });

    it("reads the earlier name at the head commit where the file's own name is not there", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([fileEntry({ filename: LEGACY })])),
            testMerge(null),
            new Response("{}", { status: 404 }),
            contents(PROPOSED),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { result: { ok: true, config: { mode: "active" } } },
        });
        expect(urls().slice(2)).toEqual([
            `${REPO_URL}/contents/hammock.yml?ref=${HEAD}`,
            `${REPO_URL}/contents/${LEGACY}?ref=${HEAD}`,
        ]);
    });

    it("reads hammock.yml at the head commit over an edit to the earlier name", async () => {
        const { resolve, urls } = source([
            success(JSON.stringify([fileEntry({ filename: LEGACY })])),
            testMerge(null),
            contents(BEFORE),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { result: { ok: true, config: { mode: "dry-run" } } },
        });
        expect(urls()).toHaveLength(3);
    });

    it("refuses an earlier-named file the list said was there and the head commit lacks", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry({ filename: LEGACY })])),
            testMerge(null),
            new Response("{}", { status: 404 }),
            new Response("{}", { status: 404 }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: false,
            reason: "unavailable",
            detail: expect.stringContaining("head commit holds no config file"),
        });
    });

    it("refuses a file the list said was there and the contents read could not give", async () => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry()])),
            testMerge(null),
            new Response("{}", { status: 404 }),
        ]);

        expect(await ask(resolve)).toMatchObject({ ok: false });
    });

    it.each([
        ["a shape that is not GitHub's", () => success("{}")],
        [
            "content it will not serve inline",
            () => success(JSON.stringify({ sha: "a".repeat(40), type: "file", encoding: "none" })),
        ],
    ])("refuses %s", async (_what, step) => {
        const { resolve } = source([
            success(JSON.stringify([fileEntry()])),
            testMerge(null),
            step(),
        ]);

        expect(await ask(resolve)).toMatchObject({ ok: false, reason: "unavailable" });
    });
});

/** GitHub judges a merge when first asked, so the first answer after a push is `UNKNOWN` (protocol 6.19). */
describe("configAtHead, where GitHub has not judged the merge yet", () => {
    const listed = () => success(JSON.stringify([fileEntry()]));
    const unjudged = () => testMerge(null, { mergeable: "UNKNOWN" });

    it("asks once more after the gap, and compares with the merge GitHub then holds", async () => {
        const { resolve, urls, waits } = source([
            listed(),
            unjudged(),
            testMerge({ before: BEFORE, after: PROPOSED }),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { before: { compared: true, commit: BASE.slice(0, 7) } },
        });
        expect(waits).toEqual([VERDICT_GAP_MS]);
        expect(urls().slice(1)).toEqual([GRAPHQL_URL, GRAPHQL_URL]);
    });

    it("says it is a conflict where the second answer says so", async () => {
        const { resolve, urls } = source([
            listed(),
            unjudged(),
            testMerge(null),
            contents(PROPOSED),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { before: { compared: false, why: "conflicting" } },
        });
        expect(urls()).toHaveLength(4);
    });

    it("asks no third time: a verdict still unknown is said to be unknown", async () => {
        const { resolve, urls, waits } = source([
            listed(),
            unjudged(),
            unjudged(),
            contents(PROPOSED),
        ]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: {
                result: { ok: true, config: { mode: "active" } },
                before: { compared: false, why: "mergeUnknown" },
            },
        });
        expect(waits).toEqual([VERDICT_GAP_MS]);
        expect(urls()).toHaveLength(4);
    });

    it("does not wait where GitHub holds a merge it has not re-judged", async () => {
        const merge = testMerge({ before: BEFORE, after: PROPOSED }, { mergeable: "UNKNOWN" });
        const { resolve, urls, waits } = source([listed(), merge]);

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { before: { compared: true } },
        });
        expect(waits).toEqual([]);
        expect(urls()).toHaveLength(2);
    });

    it("keeps the first answer where the pause itself fails", async () => {
        const { resolve, urls } = source([listed(), unjudged(), contents(PROPOSED)], GRANTS, () =>
            Promise.reject(new Error("no timer")),
        );

        expect(await ask(resolve)).toMatchObject({
            ok: true,
            value: { before: { compared: false, why: "mergeUnknown" } },
        });
        expect(urls()).toHaveLength(3);
    });

    it("refuses where the second ask is refused, and reads no file", async () => {
        const denied = success(
            JSON.stringify({ errors: [{ type: "FORBIDDEN", path: ["repository"] }] }),
        );
        const { resolve, urls } = source([listed(), unjudged(), denied]);

        expect(await ask(resolve)).toMatchObject({ ok: false });
        expect(urls()).toHaveLength(3);
    });
});

describe("the test-merge read", () => {
    const refused = async (step: ResponseStep) => {
        const { resolve, urls } = source([success(JSON.stringify([fileEntry()])), step]);
        return { answer: await ask(resolve), calls: urls().length };
    };

    it("never leaves the process without both read grants", async () => {
        for (const grants of [["contents:read"], ["pull_requests:read"]] as const) {
            const { resolve, urls } = source(
                [success(JSON.stringify([fileEntry()])), testMerge(null)],
                grants,
            );

            expect(await ask(resolve)).toMatchObject({ ok: false, reason: "noPermission" });
            expect(urls()).not.toContain(GRAPHQL_URL);
        }
    });

    it("asks for one pull request and one path, by variables", async () => {
        const harness = source([
            success(JSON.stringify([fileEntry()])),
            testMerge({ before: BEFORE, after: PROPOSED }),
        ]);
        await ask(harness.resolve);

        expect(JSON.parse(harness.bodies()[1] ?? "{}")).toMatchObject({
            operationName: "TestMerge",
            variables: {
                owner: "Hiero-Hackers",
                repo: "SDK-Automations",
                number: 34,
                path: "hammock.yml",
            },
        });
    });

    it.each([
        ["a body that is not an object", () => success("[]")],
        ["an answer about a different pull request", () => testMerge(null, { number: 9 })],
        ["a head commit that is not one", () => testMerge(null, { headRefOid: "../../etc" })],
        ["no base branch", () => testMerge(null, { baseRefName: null })],
        ["errors that are not a list", () => success(JSON.stringify({ data: {}, errors: "no" }))],
        [
            "a verdict that is not one of GitHub's three",
            () => testMerge(null, { mergeable: "MAYBE" }),
        ],
        ["no verdict at all", () => testMerge(null, { mergeable: null })],
        [
            "a merge with no parent",
            () => testMerge(null, { potentialMergeCommit: { file: null, parents: { nodes: [] } } }),
        ],
    ])("refuses %s", async (_what, step) => {
        expect(await refused(step())).toMatchObject({
            answer: { ok: false, reason: "unavailable" },
            calls: 2,
        });
    });

    it.each([
        ["text GitHub cut short", { isTruncated: true }],
        ["a binary file", { isBinary: true, text: null }],
    ])("refuses %s, and says the file is not readable", async (_what, over) => {
        const step = testMerge(null, {
            potentialMergeCommit: {
                file: blob(PROPOSED, over),
                parents: { nodes: [{ oid: BASE, file: blob(BEFORE) }] },
            },
        });

        expect((await refused(step)).answer).toMatchObject({
            ok: false,
            reason: "unavailable",
            detail: expect.stringContaining("not text GitHub sends whole"),
        });
    });

    it.each([
        [
            "an error that is not a missing file",
            { type: "INTERNAL", path: ["repository"] },
            "unavailable",
        ],
        [
            "a missing pull request",
            { type: "NOT_FOUND", path: ["repository", "pullRequest"] },
            "unavailable",
        ],
        ["a denied query", { type: "FORBIDDEN", path: ["repository"] }, "noPermission"],
        ["a spent limit", { type: "RATE_LIMITED" }, "rateLimited"],
    ])("reads %s as no answer, whatever data came beside it", async (_what, error, reason) => {
        const step = success(JSON.stringify({ data: { repository: null }, errors: [error] }));

        expect((await refused(step)).answer).toMatchObject({ ok: false, reason });
    });
});
