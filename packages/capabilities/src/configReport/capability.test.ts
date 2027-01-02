/**
 * What configReport decides, and what the comment it asks for says.
 *
 * An unanswerable resolver is never read as an untouched file, and nothing
 * file-derived reaches a body without going through `inert()`. A body is read
 * back as structure; a sentence of it is spelled once, in a constant or under
 * "the wording".
 */

import { describe, expect, it } from "vitest";
import {
    decide,
    handleFor,
    INTENT_OPERATIONS,
    LABEL_DEFAULTS,
    parseConfig,
    parseConfigDocument,
    projectCapabilityView,
    revisionOf,
    toEngine,
    type AdmittedCapability,
    type ConfigBefore,
    type ConfigError,
    type ConfigResult,
    type Externals,
    type Facts,
    type PrMeaning,
    type Projection,
    type RepositoryConfig,
    type ResolverSource,
    type WorkItemState,
} from "@hiero-hackers/automation-core";
import { configReport, configReportDeclaration } from "./capability.ts";
import { DESCRIBED, OWN_WORDS, standings } from "./acts.ts";
import { renderConfiguration, renderRejection, renderReport } from "./render.ts";
import { CONFIG_REPORT_SETTINGS } from "./settings.ts";
import { triageQueueDeclaration } from "../triageQueue/capability.ts";
import { CAPABILITIES } from "../index.ts";
import { prDashboardDeclaration } from "../prDashboard/capability.ts";
import { inactivityDeclaration } from "../inactivity/capability.ts";
import { assignmentDeclaration } from "../assignment/capability.ts";
import {
    answering,
    configEnabling,
    factsFor,
    OBSERVED_AT,
    REPOSITORY,
    sweptPullRequest,
    webhookPullRequest,
} from "@hiero-hackers/automation-core/author/testing";

const ITEM = { kind: "pullRequest", number: 12 } as const;
const REVISION = "sha256:abcdef012345";
const OPENED = new Date("2026-07-01T08:00:00.000Z");
const COMMITTED = new Date("2026-07-03T08:00:00.000Z");

/** The declarations a proposed document is judged against: the real ones. */
const KNOWN: readonly AdmittedCapability[] = [
    triageQueueDeclaration,
    prDashboardDeclaration,
    inactivityDeclaration,
    configReportDeclaration,
    assignmentDeclaration,
];

const enabled = () => configEnabling(["configReport"], [configReportDeclaration]);

const view = () => projectCapabilityView(configReportDeclaration, enabled());

const pullRequest = (state: Partial<WorkItemState<PrMeaning>>) =>
    factsFor(
        configReportDeclaration,
        webhookPullRequest({
            item: ITEM,
            readiness: { draft: false, openedAt: OPENED },
            position: {
                kind: "position",
                state: { meaning: null, blocked: false, closedBy: null, ...state },
                ignored: [],
            } satisfies Projection<PrMeaning>,
        }),
    );

/** The engine's own handle over one source, and the record it is about. */
function probe(source: ResolverSource, state: Partial<WorkItemState<PrMeaning>> = {}) {
    const facts = pullRequest(state);
    const handle = handleFor(configReportDeclaration, facts, source);
    return { facts, handle, platform: handle };
}

/** The externals a decision runs against, over one resolver source. */
const externals = (resolve: ResolverSource): Externals => ({
    killSwitchActive: false,
    installationGrants: ["issues:write"],
    latestHumanChangeAt: () => null,
    resolve,
});

/** The parser, over text, exactly as the resolver would have run it. */
const parsed = (text: string): ConfigResult =>
    parseConfigDocument(text, { revision: revisionOf(text), knownCapabilities: KNOWN });

/** What the parser resolved a document to; expectations are read from it, not restated. */
function accepted(text: string): RepositoryConfig {
    const result = parsed(text);
    if (!result.ok) throw new Error("the document was rejected");
    return result.config;
}

const commit = (committedAt: Date) => ({
    sha: "a1b2c3d",
    summary: "chore: change the configuration",
    signedOff: true,
    verified: true,
    committedAt,
    merge: false,
});

const RATE_LIMITED = {
    ok: false,
    reason: "rateLimited",
    detail: "secondary rate limit on this installation",
} as const;

/** A conflict, so no test merge to compare with: the body that only describes the file. */
const UNCOMPARED: ConfigBefore = { compared: false, why: "conflicting" };

/** The file a test merge was made on, as the resolver answers it. */
const mergedOnto = (
    text: string,
    over: Partial<Extract<ConfigBefore, { compared: true }>> = {},
): ConfigBefore => ({
    compared: true,
    branch: "main",
    commit: "36af1f4",
    stale: false,
    result: parsed(text),
    ...over,
});

/** A resolver source answering with one proposed document, and with the commits that carry it. */
const proposing = (
    text: string,
    commits: unknown = { ok: true, value: [commit(COMMITTED)] },
    asked: string[] = [],
    before: ConfigBefore = UNCOMPARED,
): ResolverSource => {
    const proposed = {
        ok: true,
        value: { touched: true, revision: REVISION, result: parsed(text), before },
    };
    return (async (query: string) => {
        asked.push(query);
        return await Promise.resolve(query === "configAtHead" ? proposed : commits);
    }) as ResolverSource;
};

/** The intents this capability asked for over one proposed document. */
async function intentsFor(text: string, before: ConfigBefore = UNCOMPARED) {
    const { facts, platform } = probe(proposing(text, undefined, [], before));
    return await configReport.evaluate(facts, view(), platform);
}

/** The one comment body this capability asked for. */
async function bodyFor(text: string, before: ConfigBefore = UNCOMPARED): Promise<string> {
    const desired = (await intentsFor(text, before))[0]?.desired;
    if (desired === undefined || !("body" in desired)) throw new Error("no comment was asked for");
    return desired.body;
}

/** The body of `text` as a pull request that changes the file `from` would get it. */
const changing = (from: string, text: string): Promise<string> => bodyFor(text, mergedOnto(from));

/** The accepted body for a resolved configuration holding only what one test states. */
const rendered = (
    given: Partial<RepositoryConfig> = {},
    before: ConfigBefore = UNCOMPARED,
): string =>
    renderConfiguration(
        REVISION,
        {
            revision: REVISION,
            schemaVersion: 2,
            mode: "active",
            capabilities: {},
            mappings: { labels: {}, commands: {}, skills: {}, alerts: {} },
            principals: {},
            ...given,
        },
        before,
    );

/** A parser error as the report reads it; the code is never rendered. */
const failing = (message: string, path: string | null, line?: number): ConfigError => ({
    code: "settingInvalid",
    message,
    path,
    ...(line === undefined ? {} : { line }),
});

/** An unreadable clock, its message opening with the path it carries, as the parser writes one. */
const clock = (path: string, line: number): ConfigError =>
    failing(`${path}: must be a duration`, path, line);

const CLEAN = `schemaVersion: 2
mode: active

capabilities:
  triageQueue:
    enabled: true
    welcome: true
  prDashboard:
    enabled: true
  inactivity:
    enabled: false

mappings:
  labels:
    awaitingTriage: "status: triage"

principals:
  maintainerTeam: hiero-sdk-js-maintainers
`;

/** One capability on, its spec empty, and no neighbour written beside it. */
const SPARSE = `schemaVersion: 2
mode: dry-run

capabilities:
  configReport:
    enabled: true
`;

/** Two capabilities writing, one rehearsing, a release on a clock: the file a comparison starts from. */
const STANDING = `mode: active
since: 2026-11-04

capabilities:
  triageQueue:
    enabled: true
    welcome: true
  prDashboard:
    enabled: true
    mode: dry-run
    checks:
      dcoSignoff:
        enabled: true
        guide: the signing guide
  inactivity:
    enabled: true
    remindAfter: 14d
    issues:
      enabled: true
      reap:
        enabled: true
        after: 60d
  assignment:
    enabled: true
    autoAssign:
      enabled: true
      notClaimableWhen: [awaitingTriage]
  configReport:
    enabled: true

mappings:
  commands:
    assign: "/assign"
`;

/** `STANDING` with one passage rewritten; a passage it does not hold fails the test that asked. */
function edited(from: string, to: string, text = STANDING): string {
    if (!text.includes(from)) throw new Error(`the fixture holds no ${JSON.stringify(from)}`);
    return text.replace(from, to);
}

/** The five-error case D147 recorded, plus an unrelated misspelling. */
const CASCADE = `schemaVersion: 2
mode: active

capabilities:
  triageQueue:
    enabled: true
    annouce: true
  inactivity:
    enabled: true
    remindAfter: "two weeks"
    pullRequests:
      enabled: true
      reapWhen:
        draft:
          enabled: true
        changesRequested:
          enabled: true
`;

/** The heading and closing line both bodies carry, and the notice a cut body ends on. */
const TITLE = "### `sdk-automations.yml` — what this pull request would mean";
const FOOTER = "Read on the default branch, this changes nothing until it merges.";
const SHORTENED = "_Report shortened to fit in a GitHub comment._";
const UNCHANGED = "Nothing the Action does would change.";
const APPLIES = "Read it carefully: it applies as soon as this pull request merges.";
const REHEARSED = " _(rehearsed, nothing written)_";

/** The line above everything when a close or a release begins, or moves to another clock. */
const HEADS_UP = {
    begins: "**After this merges the Action closes pull requests or unassigns people where it does not today.**",
    moves: "**After this merges the Action closes pull requests or unassigns people on a different clock.**",
} as const;

/** Each section's bold name, by the key a test calls it: the one place the names are spelled. */
const SECTION = {
    does: "What it does",
    starts: "Starts",
    changes: "Changes",
    stops: "Stops",
    note: "Worth checking",
    merged: "Once merged",
    mode: "Mode",
    since: "Since",
    capabilities: "Capabilities",
    mappings: "Mappings",
    principals: "Principals",
} as const;
type Section = keyof typeof SECTION;

/** The body's sentences: every line that is not blank, a heading, a list or table row, or a tag. */
const prose = (body: string): string[] =>
    body.split("\n").filter((line) => line !== "" && !/^(#|\*\*|\||<| *- )/.test(line));

/** The sections a body carries, by key and in order. */
const sections = (body: string): string[] =>
    [...body.matchAll(/^\*\*(.+?)\*\*/gm)].flatMap(([, name = ""]) =>
        Object.entries(SECTION)
            .filter(([, bold]) => bold === name)
            .map(([key]) => key),
    );

/** Which heads-up line a body opens its changes with, or `null` where it carries neither. */
const headsUp = (body: string): string | null =>
    Object.entries(HEADS_UP).find(([, line]) => body.includes(`\n\n${line}\n\n`))?.[0] ?? null;

/** What a reader sees without opening the fold, and the label on the fold. */
const above = (body: string): string => body.slice(0, body.indexOf("<details>"));
const summary = (body: string): string | null =>
    /^<summary>(.*)<\/summary>$/m.exec(body)?.[1] ?? null;

/** The first word a section states on its own line, or null where it states none. */
const stated = (body: string, section: Section): string | null =>
    new RegExp(`^\\*\\*${SECTION[section]}\\*\\* — ([^ ,.]+)`, "m").exec(body)?.[1] ?? null;

/** The list under a section heading: bullets dropped, nesting kept as two spaces a level. */
function listed(body: string, section: Section): string[] {
    const blocks = body.split("\n\n");
    const at = blocks.indexOf(`**${SECTION[section]}**`);
    return at === -1 ? [] : (blocks[at + 1] ?? "").split("\n").map((row) => row.replace("- ", ""));
}

/** A section's rows as a test names them: a sentence by the key beside it, anything else as written. */
const rows = (body: string, section: Section): string[] =>
    listed(body, section)
        .filter((row) => !row.startsWith(" "))
        .map((row) => / — `([\w.]+)`/.exec(row)?.[1] ?? row);

/** The keys of the sentences a section marks as rehearsed. */
const rehearsed = (body: string, section: Section): string[] =>
    listed(body, section)
        .filter((row) => row.endsWith(REHEARSED))
        .map((row) => / — `([\w.]+)`/.exec(row)?.[1] ?? row);

/** The state table read back: each capability, its state, and the reason beside it. */
const standing = (body: string): string[][] =>
    (listed(body, "merged").slice(2) ?? []).map((row) =>
        row.replace(/^\| | \|$/g, "").split(" | "),
    );

/** A mapping family's entries as the rows the list carries them in, one level down. */
const pairs = (entries: Readonly<Record<string, string | undefined>>): string[] =>
    Object.entries(entries).map(([name, value]) => `  ${name}: ${String(value)}`);

/** One enabled capability as the fold lists it; a label reads `[spelling, meaning, colour]`. */
interface Shown {
    readonly name: string;
    readonly mode: string;
    readonly source: string;
    readonly rows: string[];
    readonly labels: string[][];
}

/** Each capability line read back, its settings rows apart from the labels it says it may set. */
function shown(body: string): Shown[] {
    const found: Shown[] = [];
    for (const row of listed(body, "capabilities")) {
        const heading = /^(\S+) — on, (\S+) \((\w+)/.exec(row);
        const label = /^ {4}(.+) — (\w+); .*#(\w{6})\b/.exec(row);
        const block = found.at(-1);
        if (heading !== null) {
            const [, name = "", mode = "", source = ""] = heading;
            found.push({ name, mode, source, rows: [], labels: [] });
        } else if (label !== null) {
            // The group's own heading is the row before its first label.
            if (block?.labels.length === 0) block.rows.pop();
            block?.labels.push(label.slice(1));
        } else block?.rows.push(row.slice(2));
    }
    return found;
}

/** One listed error: the line it names, its path and message, and how many places inherit it. */
interface Listed {
    line?: number;
    text: string;
    inherited?: number;
}

/** A rejection's list read back, each cascade's trailing row folded into the error above it. */
function errorRows(body: string): Listed[] {
    const found: Listed[] = [];
    for (const row of body.split("\n")) {
        const error = /^- (?:line (\d+) — )?(.*)$/.exec(row);
        const followers = /^ {2}- \D*(\d+)/.exec(row)?.[1];
        const last = found.at(-1);
        if (error !== null) {
            const [, line, text = ""] = error;
            found.push({ text, ...(line === undefined ? {} : { line: Number(line) }) });
        } else if (followers !== undefined && last !== undefined)
            last.inherited = Number(followers);
    }
    return found;
}

/** Nothing left able to notify anybody, and no HTML comment left able to open. */
function expectInert(body: string): void {
    expect(body).not.toMatch(/@[a-z]/);
    expect(body).not.toContain("<!--");
}

describe("configReport", () => {
    it("says nothing about a pull request that leaves sdk-automations.yml alone", async () => {
        const { facts, handle, platform } = probe(
            answering({ ok: true, value: { touched: false } }),
        );

        expect(await configReport.evaluate(facts, view(), platform)).toEqual([]);
        expect(handle.explanations).toEqual([]);
    });

    it("reads an unanswerable resolver as unknown, never as an untouched file", async () => {
        const { facts, handle, platform } = probe(answering(RATE_LIMITED));

        await expect(configReport.evaluate(facts, view(), platform)).rejects.toBeDefined();
        expect(handle.skipped).toBe(true);
        expect(handle.explanations).toEqual([
            {
                capability: "configReport",
                summary: "Skipped: the configAtHead resolver could not answer.",
                detail: [
                    "resolver reason: rateLimited",
                    "secondary rate limit on this installation",
                ],
            },
        ]);
    });

    /** The closed-item guard is the platform's: the capability is never woken (D59). */
    it("is never woken for a merged pull request, and never asks", async () => {
        const unreachable: ResolverSource = () => {
            throw new Error("closure is read before the resolver");
        };

        const decision = await decide(
            { kind: "facts", facts: pullRequest({ closedBy: "merged" }) as Facts },
            enabled(),
            [toEngine(configReport)],
            externals(unreachable),
        );

        expect(decision.approved).toEqual([]);
        expect(decision.report.findings).toEqual([]);
    });

    it("asks the configAtHead resolver, once, about the pull request it was given", async () => {
        const asked: { query: string; input: unknown }[] = [];
        const recording: ResolverSource = async (query, input) => {
            asked.push({ query, input });
            return { ok: true, value: { touched: false } } as never;
        };
        const { facts, platform } = probe(recording);

        await configReport.evaluate(facts, view(), platform);

        expect(asked).toEqual([{ query: "configAtHead", input: { item: ITEM } }]);
    });

    /** The claims are the record's own: an open item claims `closed: false`. */
    it("asks for one managed comment on the observed pull request, claiming it is open", async () => {
        expect(await intentsFor(CLEAN)).toEqual([
            {
                capability: "configReport",
                repository: REPOSITORY,
                item: ITEM,
                operation: "postManagedComment",
                desired: { kind: "summary", body: expect.any(String) },
                claims: { meaningsPresent: [], meaningsAbsent: [], closed: false },
                cause: { cause: "pullRequestChangesConfiguration", observedAt: OBSERVED_AT },
                touchedAt: COMMITTED,
                explanation: {
                    capability: "configReport",
                    summary: "Reported what this pull request's sdk-automations.yml would mean.",
                    detail: [`proposed configuration read at revision ${REVISION}`],
                },
                grace: null,
                idempotencyKey: expect.any(String),
            },
        ]);
    });

    /** The sweep is what reaches a pull request whose events never arrive. */
    it("reports on a swept pull request exactly as on a delivered one", async () => {
        const swept = factsFor(
            configReportDeclaration,
            sweptPullRequest({ item: ITEM, readiness: { draft: false, openedAt: OPENED } }),
        );

        const onSweep = await configReport.evaluate(
            swept,
            view(),
            handleFor(configReportDeclaration, swept, proposing(CLEAN)),
        );
        const onEvent = await intentsFor(CLEAN);

        expect(onSweep.map((intent) => intent.desired)).toEqual(
            onEvent.map((intent) => intent.desired),
        );
        expect(onSweep).toHaveLength(1);
    });

    /** The file's `since` judges the touch, so the intent states it and is not keyed by it (D255). */
    it("dates the comment at the newest commit, or at the opening when that is later", async () => {
        const asked: string[] = [];
        const stale = new Date("2026-06-01T00:00:00.000Z");
        const pushed = probe(proposing(CLEAN, undefined, asked));
        const opened = probe(proposing(CLEAN, { ok: true, value: [commit(stale)] }));

        const [late] = await configReport.evaluate(pushed.facts, view(), pushed.platform);
        const [early] = await configReport.evaluate(opened.facts, view(), opened.platform);

        expect(asked).toEqual(["configAtHead", "commitAttestations"]);
        expect(late?.touchedAt).toEqual(COMMITTED);
        expect(early?.touchedAt).toEqual(OPENED);
        expect(early?.idempotencyKey).toBe(late?.idempotencyKey);
    });

    it("dates the comment from the opening when the commits cannot be read, and says so", async () => {
        const { facts, handle, platform } = probe(proposing(CLEAN, RATE_LIMITED));

        const intents = await configReport.evaluate(facts, view(), platform);

        expect(intents.map((intent) => intent.touchedAt)).toEqual([OPENED]);
        expect(handle.explanations).toEqual([
            {
                capability: "configReport",
                summary: "Dated the pull request from its opening: its commits could not be read.",
                detail: [
                    "resolver reason: rateLimited",
                    "secondary rate limit on this installation",
                ],
            },
        ]);
    });

    /** The explanation names the revision read; what was wrong with it is the comment's to say. */
    it("explains a rejected file exactly as it explains a clean one", async () => {
        const rejected = await intentsFor(CASCADE);
        const clean = await intentsFor(CLEAN);

        expect(rejected).toHaveLength(1);
        expect(rejected.map((intent) => intent.explanation)).toEqual(
            clean.map((intent) => intent.explanation),
        );
    });

    /** The comment behind the mode ladder, with no exemption (`design.md`). */
    it("names the comment as wouldApply under dry-run, and approves nothing", async () => {
        const rehearsal = parseConfig(
            {
                schemaVersion: 2,
                mode: "dry-run",
                capabilities: { configReport: { enabled: true } },
            },
            { revision: "rev-rehearsal", knownCapabilities: [configReportDeclaration] },
        );
        if (!rehearsal.ok) throw new Error("the rehearsal configuration is invalid");

        const decision = await decide(
            { kind: "facts", facts: pullRequest({}) as Facts },
            rehearsal.config,
            [toEngine(configReport)],
            externals(proposing(CLEAN)),
        );

        expect(decision.approved).toEqual([]);
        expect(
            decision.report.findings
                .filter((finding) => finding.code === "wouldApply")
                .map((finding) => finding.subject),
        ).toEqual([
            {
                kind: "effect",
                capability: "configReport",
                item: ITEM,
                operation: "postManagedComment",
            },
        ]);
    });

    /** A sweep is dated when it runs, so the touch is what holds an older pull request back (D255). */
    it("leaves alone a pull request nobody touched since the file's since", async () => {
        const decided = async (since: string) => {
            const file = parseConfig(
                {
                    schemaVersion: 2,
                    mode: "active",
                    since,
                    capabilities: { configReport: { enabled: true } },
                },
                { revision: "rev-since", knownCapabilities: [configReportDeclaration] },
            );
            if (!file.ok) throw new Error("the configuration is invalid");
            return await decide(
                { kind: "facts", facts: pullRequest({}) as Facts },
                file.config,
                [toEngine(configReport)],
                externals(proposing(CLEAN)),
            );
        };

        const older = await decided("2026-07-04");
        const newer = await decided("2026-07-03");

        expect(older.approved).toEqual([]);
        expect(older.report.findings.map((finding) => finding.code)).toContain("beforeSince");
        expect(newer.approved).toHaveLength(1);
        expect(newer.report.findings.map((finding) => finding.code)).not.toContain("beforeSince");
    });

    /** The narrow shape again, with the lists the event trigger implies filled in. */
    it("declares the event and the sweep, the readiness group, two resolvers and one comment", () => {
        expect(configReport.declaration).toEqual({
            name: "configReport",
            triggers: [
                { kind: "event", event: "pull_request" },
                { kind: "schedule", description: "hourly recheck of every open pull request" },
            ],
            settings: CONFIG_REPORT_SETTINGS,
            requiredMappings: {},
            labels: [],
            facts: ["pullRequest"],
            needs: { issue: [], pullRequest: ["readiness"] },
            resolvers: ["configAtHead", "commitAttestations"],
            intents: ["postManagedComment"],
        });
    });

    /** The negative control: the declaration's spec admits nothing at all. */
    it("declares no settings keys for a repository to supply", () => {
        expect(Object.keys(configReport.declaration.settings)).toEqual([]);
    });
});

describe("the report on a file with nothing to compare it with", () => {
    /** The fold is read against what the parser resolved: no other capability's keys are restated. */
    it("says what a clean file does, each capability's state, and folds the file itself", async () => {
        const body = await bodyFor(CLEAN);
        const config = accepted(CLEAN);

        expect(prose(body)[0]).toContain(`\`${REVISION}\``);
        expect(sections(above(body))).toEqual(["does", "merged"]);
        expect(sections(body).slice(2)).toEqual(["mode", "capabilities", "mappings", "principals"]);
        expect(rows(body, "does")).toEqual(["triageQueue.welcome"]);
        expect(standing(body)).toEqual([
            ["triageQueue", "writing", "`active`, from the file"],
            ["prDashboard", "writing", "`active`, from the file"],
            ["inactivity", "off", "`enabled: false`"],
        ]);
        expect(summary(body)).toBe("Everything this file does");
        expect(stated(body, "mode")).toBe("active");
        for (const { name, rows: settings, labels } of shown(body)) {
            const block = config.capabilities[name];
            const keys = settings
                .filter((row) => !row.startsWith(" "))
                .map((row) => row.split(":")[0]);
            expect(keys).toEqual(Object.keys(block?.settings ?? {}));
            expect(labels).toEqual(
                (block?.labels ?? []).map((meaning) => [
                    config.mappings.labels[meaning],
                    meaning,
                    LABEL_DEFAULTS[meaning].color,
                ]),
            );
        }
        expect(shown(body)[0]?.rows).toContain("welcome: true");
        expect(listed(body, "mappings")).toEqual(["labels", ...pairs(config.mappings.labels)]);
        expect(listed(body, "principals")).toEqual(["maintainerTeam: hiero-sdk-js-maintainers"]);
    });

    /** A capability with nothing switched on has a row in the table and no sentence. */
    it("leaves out the list of sentences where nothing is switched on", async () => {
        const body = await bodyFor(SPARSE);

        expect(sections(body)).toEqual(["merged", "mode", "capabilities", "mappings"]);
        expect(standing(body)).toEqual([
            ["configReport", "rehearsing", "`dry-run`, from the file"],
        ]);
        expect(shown(body)).toEqual([
            { name: "configReport", mode: "dry-run", source: "inherited", rows: [], labels: [] },
        ]);
        // The opening paragraph, the warning and the footer, with no sentence between them.
        expect(prose(body)).toHaveLength(3);
    });

    /** Writing, rehearsing or off, with the mode and where it came from as the reason. */
    it("gives each capability one state word and its reason, in the file's order", async () => {
        const body = await bodyFor(`mode: active

capabilities:
  triageQueue:
    enabled: true
    mode: dry-run
  prDashboard:
    enabled: true
    mode: active
  configReport:
    enabled: true
    mode: observe
  assignment:
    enabled: true
  inactivity:
    enabled: false
    mode: observe
`);

        expect(standing(body)).toEqual([
            ["triageQueue", "rehearsing", "`dry-run`, on its own block"],
            ["prDashboard", "writing", "`active`, on its own block"],
            ["configReport", "rehearsing", "`observe`, on its own block"],
            ["assignment", "writing", "`active`, from the file"],
            ["inactivity", "off", "`enabled: false`"],
        ]);
    });

    it("reads every capability as off under a file whose mode is disabled", async () => {
        const body = await bodyFor(
            "mode: disabled\ncapabilities:\n  triageQueue:\n    enabled: true\n    welcome: true\n",
        );

        expect(standing(body)).toEqual([["triageQueue", "off", "the file's mode is `disabled`"]]);
        expect(sections(above(body))).toEqual(["merged"]);
    });

    /** A close or a release leads the list, and a capability that only rehearses says so. */
    it("lists a close or a release first, and marks what is only rehearsed", async () => {
        const body = await bodyFor(STANDING);

        expect(rows(body, "does")).toEqual([
            "inactivity.issues.reap",
            "triageQueue.welcome",
            "prDashboard.checks.dcoSignoff",
            "inactivity.issues",
            "inactivity.exemptBlocked",
            "assignment.autoAssign",
        ]);
        expect(rehearsed(body, "does")).toEqual(["prDashboard.checks.dcoSignoff"]);
        expect(listed(body, "does")[0]).toMatch(/^\*\*Unassign\*\* /);
        // Nothing is compared, so nothing is said to begin.
        expect(headsUp(body)).toBeNull();
    });

    it.each<[string, ConfigBefore, RegExp]>([
        [
            "a branch that conflicts",
            UNCOMPARED,
            /does not merge cleanly yet.*cannot say what would change/,
        ],
        [
            "a branch GitHub has not judged yet",
            { compared: false, why: "mergeUnknown" },
            /GitHub has not yet worked out whether this branch merges.*cannot yet say/,
        ],
        [
            "a pull request into another branch",
            { compared: false, why: "notDefaultBranch", branch: "release/*1" },
            /targets release\/\\\*1, and the file is read on the default branch/,
        ],
    ])("says why it compares nothing for %s", async (_what, before, saying) => {
        const body = await bodyFor(CLEAN, before);

        expect(prose(body)[0]).toMatch(saying);
        expect(sections(above(body))).toEqual(["does", "merged"]);
    });

    /** A reviewer of the file sees which older items the change leaves alone (D255). */
    it("names the file's since under the mode, and says nothing when the file states none", async () => {
        const body = await bodyFor(`mode: active
since: 2026-11-04

capabilities:
  configReport:
    enabled: true
`);

        expect(sections(body)).toEqual(["merged", "mode", "since", "capabilities", "mappings"]);
        expect(stated(body, "since")).toBe("2026-11-04");
        expect(sections(await bodyFor(CLEAN))).not.toContain("since");
    });

    it("renders a deleted file as the parser's own no-file result", () => {
        const empty = parseConfigDocument("", {
            revision: "sha256:absent",
            knownCapabilities: KNOWN,
        });
        if (!empty.ok) throw new Error("the parser rejected an absent file");
        const body = renderReport("sha256:absent", empty, UNCOMPARED);

        expect(stated(body, "mode")).toBe(empty.config.mode);
        expect(standing(body)).toEqual([]);
        expect(shown(body)).toEqual([]);
        expect(listed(body, "capabilities")).toHaveLength(1);
        expect(listed(body, "mappings")).toEqual([
            "labels",
            ...pairs(empty.config.mappings.labels),
        ]);
    });

    /** A hand-built block: a label reads at the mapping's spelling, or at its default (D204). */
    it("names the labels a capability may set, at the mapped spelling or the default", () => {
        const { awaitingTriage, ready } = LABEL_DEFAULTS;
        const body = rendered({
            capabilities: {
                triageQueue: { enabled: true, settings: {}, labels: ["awaitingTriage", "ready"] },
                configReport: { enabled: true, settings: {} },
            },
            mappings: { labels: { ready: "good to go" }, commands: {}, skills: {}, alerts: {} },
        });

        expect(
            shown(body).map(({ rows: settings, labels }) => ({ rows: settings, labels })),
        ).toEqual([
            {
                rows: [],
                labels: [
                    [awaitingTriage.name, "awaitingTriage", awaitingTriage.color],
                    ["good to go", "ready", ready.color],
                ],
            },
            { rows: [], labels: [] },
        ]);
    });

    /** The fold is total over a block no spec describes; such a block has no sentence. */
    it("prints lists, written absences and values no spec produces yet", () => {
        const body = rendered({
            capabilities: {
                sample: {
                    enabled: true,
                    settings: {
                        exemptWhen: ["blocked", "ready"],
                        capIgnores: [],
                        guide: null,
                        oddity: { toString: () => "*deep*" },
                        nested: [{ deep: true }],
                    },
                },
            },
        });

        expect(shown(body).map((capability) => capability.rows)).toEqual([
            [
                "exemptWhen: blocked, ready",
                "capIgnores: none",
                "guide: unset",
                // An object is a level whatever it holds, so `oddity` heads one.
                "oddity",
                expect.stringMatching(/^ {2}toString: /),
                // A list entry is the one place a non-scalar reaches the scalar arm.
                "nested: \\[object Object\\]",
            ],
        ]);
        expect(standing(body)).toEqual([["sample", "writing", "`active`, from the file"]]);
        expect(sections(above(body))).toEqual(["merged"]);
    });

    /** Held in hours, read by a maintainer: `336` never reaches the body. */
    it("prints a duration in the maintainer's spelling, and the exemptions beside it", async () => {
        const body = await bodyFor(
            edited(
                "remindAfter: 14d",
                "remindAfter: 14d\n    exemptMaintainers: [Maya, bob]\n    exemptBots: true",
            ),
        );
        const inactivity = shown(body).find(({ name }) => name === "inactivity")?.rows ?? [];

        expect(inactivity).toEqual(
            expect.arrayContaining([
                "exemptMaintainers: maya, bob",
                "exemptBots: true",
                "remindAfter: 14d",
                "reap",
                "  after: 60d",
                "issues",
                "  enabled: true",
                "  remindAfter: 14d",
                "  reap",
                "    enabled: true",
                "    after: 60d",
            ]),
        );
        expect(inactivity.join("\n")).not.toMatch(/\b(336|1440)\b/);
    });

    it("cuts the fold first on a large file, and closes it", () => {
        const alerts = Object.fromEntries(
            Array.from({ length: 200 }, (_, index) => [
                `alert${String(index)}`,
                `${"漢".repeat(100)}${String(index)}`,
            ]),
        );
        const body = rendered({
            capabilities: { configReport: { enabled: true, settings: {} } },
            mappings: { labels: {}, commands: {}, skills: {}, alerts },
        });

        expect(body.length).toBeLessThanOrEqual(12_000);
        expect(new TextEncoder().encode(body).length).toBeLessThan(65_536);
        expect(body.endsWith(`\n\n</details>\n\n${SHORTENED}\n\n${FOOTER}`)).toBe(true);
        expect(standing(body)).toEqual([["configReport", "writing", "`active`, from the file"]]);
    });

    /** Analytics shipped a triage queue whose issues anyone could claim; the report points it out. */
    describe("a triage queue whose issues can still be claimed", () => {
        const file = (autoAssign: string) => `schemaVersion: 2
mode: active

capabilities:
  triageQueue:
    enabled: true
  assignment:
    enabled: true
    autoAssign:
      enabled: true
${autoAssign}
mappings:
  commands:
    assign: "/assign"
`;

        it("is pointed out above the state table, with the key that holds claims", async () => {
            const body = await bodyFor(file(""));

            expect(sections(above(body))).toEqual(["does", "note", "merged"]);
            expect(listed(body, "note")).toEqual([
                expect.stringMatching(
                    /`awaitingTriage`.*`capabilities\.assignment\.autoAssign\.notClaimableWhen`/,
                ),
            ]);
        });

        it.each([
            [
                "raised when the required list names awaitingTriage itself",
                file("      claimableOnlyWhen: [ready, awaitingTriage]\n"),
                true,
            ],
            [
                "not raised when the deny list holds awaitingTriage",
                file("      notClaimableWhen: [awaitingTriage]\n"),
                false,
            ],
            [
                "not raised when the required list leaves it out",
                file("      claimableOnlyWhen: [ready]\n"),
                false,
            ],
            [
                "not raised when triageQueue is off",
                file("").replace(
                    "triageQueue:\n    enabled: true",
                    "triageQueue:\n    enabled: false",
                ),
                false,
            ],
            [
                "not raised when autoAssign is off",
                file("").replace(
                    "autoAssign:\n      enabled: true",
                    "autoAssign:\n      enabled: false",
                ),
                false,
            ],
            ["not raised when neither capability is written", CLEAN, false],
        ])("is %s", async (_name, text, raised) => {
            expect(sections(await bodyFor(text)).includes("note")).toBe(raised);
        });
    });

    /** Off either way, and the report is where a maintainer learns which key is missing (D285). */
    describe("a block written without enabled", () => {
        const body = () =>
            bodyFor(`mode: active

capabilities:
  prDashboard:
    checks:
      dcoSignoff:
        enabled: true
  assignment:
    enabled: true
    autoAssign:
      maxOpen: 3
`);

        it("gives a capability's own block its reason in the state table", async () => {
            expect(standing(await body())).toEqual([
                ["prDashboard", "off", "written without `enabled: true`"],
                ["assignment", "writing", "`active`, from the file"],
            ]);
        });

        it("names a block beneath an enabled capability under Worth checking, and in the fold", async () => {
            expect(listed(await body(), "note")).toEqual([
                "`assignment.autoAssign` is written without `enabled: true`, so it is off.",
            ]);
            expect(shown(await body())[0]?.rows).toContain(
                "autoAssign: off, written without `enabled: true`",
            );
        });
    });
});

describe("the report on what a pull request changes", () => {
    it("opens with the branch and commit the file was compared with", async () => {
        const body = await changing(STANDING, STANDING);

        expect(prose(body)[0]).toBe(
            `The file at \`${REVISION}\` parses. Compared with the file on main at \`36af1f4\`.`,
        );
    });

    /** A merged file is the configuration from that moment: nothing else has to be switched on. */
    describe("the warning to read it before merging", () => {
        const second = (body: string) => prose(body)[1];

        it.each<[string, ConfigBefore]>([
            ["a file that differs from the one before", mergedOnto(CLEAN)],
            ["a branch that conflicts", UNCOMPARED],
            ["a branch GitHub has not judged yet", { compared: false, why: "mergeUnknown" }],
            ["a file compared with a rejected one", mergedOnto("mode: loud\n")],
        ])("stands under the opening for %s", async (_what, before) => {
            expect(second(await bodyFor(STANDING, before))).toBe(APPLIES);
        });

        it.each<[string, string, ConfigBefore]>([
            ["a file that changes nothing the Action does", STANDING, mergedOnto(STANDING)],
            [
                "a pull request into another branch, which merging does not apply",
                STANDING,
                { compared: false, why: "notDefaultBranch", branch: "release/1.x" },
            ],
            ["a rejected file, which applies nothing", CASCADE, mergedOnto(STANDING)],
        ])("is left out for %s", async (_what, text, before) => {
            expect(await bodyFor(text, before)).not.toContain(APPLIES);
        });
    });

    /** A comment, a reordering, a default written out: the parsed files are the same. */
    it("says so where nothing the Action does would change", async () => {
        const body = await changing(
            STANDING,
            edited("since: 2026-11-04", "# a note\nsince: 2026-11-04"),
        );

        expect(prose(body)).toEqual([expect.any(String), UNCHANGED, FOOTER]);
        expect(sections(above(body))).toEqual(["merged"]);
        expect(summary(body)).toBe("Everything this file does — 6 unchanged");
        expect(rows(body, "does")).toHaveLength(6);
    });

    it("lists a sentence only the merged file has under Starts, and says the rest is nothing", async () => {
        const body = await changing(
            STANDING,
            edited("welcome: true", "welcome: true\n    lockUntilTriaged: true"),
        );

        expect(sections(above(body))).toEqual(["starts", "changes", "stops", "merged"]);
        expect(rows(body, "starts")).toEqual(["triageQueue.lockUntilTriaged"]);
        expect(stated(body, "changes")).toBe("nothing");
        expect(stated(body, "stops")).toBe("nothing");
        expect(summary(body)).toBe("Everything this file does — 6 unchanged");
    });

    it("lists a sentence only the file before has under Stops", async () => {
        const body = await changing(STANDING, edited("    welcome: true\n", ""));

        expect(rows(body, "stops")).toEqual(["triageQueue.welcome"]);
        expect(stated(body, "starts")).toBe("nothing");
    });

    it("lists a sentence whose words differ under Changes, with the one it replaces", async () => {
        const body = await changing(STANDING, edited("after: 60d", "after: 30d"));

        expect(listed(body, "changes")).toEqual([
            expect.stringMatching(
                /idle for 30 days, after a reminder at 14 days — `inactivity\.issues\.reap`$/,
            ),
            expect.stringMatching(/^ {2}was: .*idle for 60 days, after a reminder at 14 days$/),
        ]);
        expect(stated(body, "starts")).toBe("nothing");
    });

    it.each([
        [
            "a number",
            edited("notClaimableWhen", "maxOpen: 3\n      notClaimableWhen"),
            "`assignment.autoAssign.maxOpen`: 2 → 3",
        ],
        [
            "a list",
            edited("[awaitingTriage]", "[awaitingTriage, blocked]"),
            "`assignment.autoAssign.notClaimableWhen`: awaitingTriage → awaitingTriage, blocked",
        ],
        [
            "prose, which is named and never quoted, under a capability that only rehearses",
            edited("the signing guide", "how to sign a commit"),
            `\`prDashboard.checks.dcoSignoff.guide\`: reworded${REHEARSED}`,
        ],
        [
            "the file's since",
            edited("2026-11-04", "2026-12-01"),
            "`since`: 2026-11-04 → 2026-12-01",
        ],
        [
            "a since the file drops",
            edited("since: 2026-11-04\n", ""),
            "`since`: 2026-11-04 → unset",
        ],
        [
            "a mapping the file adds",
            edited('assign: "/assign"', 'assign: "/assign"\n    unassign: "/drop *now*"'),
            "`mappings.commands.unassign`: unset → /drop \\*now\\*",
        ],
    ])("lists %s that differs under Changes, old then new", async (_what, text, row) => {
        const body = await changing(STANDING, text);

        expect(listed(body, "changes")).toEqual([row]);
        expect(stated(body, "starts")).toBe("nothing");
        expect(stated(body, "stops")).toBe("nothing");
    });

    /** A clock a capability words itself is told in its sentence, and not a second time as a value. */
    it("tells an inherited clock once, in each sentence it moves", async () => {
        const body = await changing(STANDING, edited("remindAfter: 14d", "remindAfter: 7d"));

        expect(rows(body, "changes")).toEqual(["inactivity.issues.reap", "inactivity.issues"]);
    });

    /** No setting changes, and everything the capability does begins to be written. */
    it("lists everything a capability does under Starts when it moves to writing", async () => {
        const body = await changing(STANDING, edited("    mode: dry-run\n", ""));

        expect(rows(body, "starts")).toEqual([
            "prDashboard starts writing. It was rehearsing.",
            "prDashboard.checks.dcoSignoff",
        ]);
        expect(rehearsed(body, "starts")).toEqual([]);
        expect(stated(body, "changes")).toBe("nothing");
    });

    it.each([
        [
            "a block that takes a lower mode",
            edited("welcome: true", "welcome: true\n    mode: dry-run"),
            "triageQueue stops writing. It rehearses instead.",
        ],
        [
            "a block switched off",
            edited("triageQueue:\n    enabled: true", "triageQueue:\n    enabled: false"),
            "triageQueue stops writing. It will be off.",
        ],
        [
            "a block deleted",
            edited("  triageQueue:\n    enabled: true\n    welcome: true\n", ""),
            "triageQueue stops writing. It will be off.",
        ],
    ])("lists everything a capability did under Stops for %s", async (_what, text, moved) => {
        const body = await changing(STANDING, text);

        expect(rows(body, "stops")).toEqual([moved, "triageQueue.welcome"]);
        expect(stated(body, "starts")).toBe("nothing");
    });

    it("marks what starts under a capability that only rehearses, and says where it came from", async () => {
        const off = edited("prDashboard:\n    enabled: true", "prDashboard:\n    enabled: false");
        const body = await changing(off, STANDING);

        expect(rows(body, "starts")).toEqual([
            "prDashboard starts rehearsing. It was off.",
            "prDashboard.checks.dcoSignoff",
        ]);
        expect(rehearsed(body, "starts")).toEqual(["prDashboard.checks.dcoSignoff"]);
    });

    describe("a close or a release", () => {
        const reminding = edited("      reap:\n        enabled: true\n        after: 60d\n", "");
        const rehearsing = (text: string) =>
            edited("remindAfter: 14d", "mode: dry-run\n    remindAfter: 14d", text);

        it("is announced above everything, and listed first, where one begins", async () => {
            const body = await changing(
                reminding,
                edited("welcome: true", "welcome: true\n    confirmUnlock: true"),
            );

            expect(headsUp(body)).toBe("begins");
            expect(rows(body, "starts")).toEqual([
                "inactivity.issues.reap",
                "triageQueue.confirmUnlock",
            ]);
        });

        it("is announced where a capability that holds one moves to writing", async () => {
            const body = await changing(rehearsing(STANDING), STANDING);

            expect(headsUp(body)).toBe("begins");
            expect(rows(body, "starts").slice(0, 2)).toEqual([
                "inactivity starts writing. It was rehearsing.",
                "inactivity.issues.reap",
            ]);
        });

        it("is announced as a different clock where one only moves", async () => {
            expect(headsUp(await changing(STANDING, edited("after: 60d", "after: 90d")))).toBe(
                "moves",
            );
        });

        it.each([
            ["one that is only rehearsed", rehearsing(reminding), rehearsing(STANDING)],
            ["one that stops", STANDING, reminding],
            ["one left as it is", STANDING, edited("welcome: true", "welcome: false")],
        ])("is not announced for %s", async (_what, from, to) => {
            expect(headsUp(await changing(from, to))).toBeNull();
        });
    });

    describe("a backlog", () => {
        const dated = edited("    mode: dry-run\n", "");
        const undated = edited("since: 2026-11-04\n", "", dated);

        it("is pointed out where something starts writing and the file states no since", async () => {
            const body = await changing(edited("since: 2026-11-04\n", ""), undated);

            expect(listed(body, "note")).toEqual([expect.stringMatching(/states no `since`/)]);
        });

        it.each([
            ["the file states one", STANDING, dated],
            [
                "nothing starts writing",
                edited("since: 2026-11-04\n", ""),
                edited("since: 2026-11-04\n", ""),
            ],
        ])("is not pointed out where %s", async (_what, from, to) => {
            expect(sections(await changing(from, to))).not.toContain("note");
        });
    });

    it("lists everything under Starts for a file the pull request adds", async () => {
        const body = await changing("", STANDING);

        expect(headsUp(body)).toBe("begins");
        expect(rows(body, "starts")).toEqual([
            "triageQueue starts writing. It was off.",
            "prDashboard starts rehearsing. It was off.",
            "inactivity starts writing. It was off.",
            "assignment starts writing. It was off.",
            "configReport starts writing. It was off.",
            "inactivity.issues.reap",
            "triageQueue.welcome",
            "prDashboard.checks.dcoSignoff",
            "inactivity.issues",
            "inactivity.exemptBlocked",
            "assignment.autoAssign",
        ]);
        expect(stated(body, "stops")).toBe("nothing");
        expect(summary(body)).toBe("Everything this file does");
    });

    it("lists everything under Stops for a file the pull request deletes", async () => {
        const body = await changing(STANDING, "");

        expect(headsUp(body)).toBeNull();
        expect(rows(body, "stops")).toHaveLength(11);
        expect(rows(body, "stops")[0]).toBe("triageQueue stops writing. It will be off.");
        expect(stated(body, "starts")).toBe("nothing");
        expect(standing(body)).toEqual([]);
    });

    /** Nothing runs on a rejected file, so everything the merged one does would begin. */
    it("says the file before is rejected, and lists everything under Starts", async () => {
        const body = await changing("mode: loud\n", STANDING);

        expect(prose(body)[0]).toMatch(
            /The file on main at `36af1f4` is rejected, so nothing runs today/,
        );
        expect(rows(body, "starts")).toHaveLength(11);
        // No value reads as added: there is no file before to have lacked it.
        expect(stated(body, "changes")).toBe("nothing");
    });

    it("says so where the default branch has since moved to another file", async () => {
        const body = await bodyFor(STANDING, mergedOnto(STANDING, { stale: true }));

        expect(prose(body)[0]).toMatch(
            /main has changed the file since.*until this branch gets a new commit/,
        );
    });

    it("cuts everything above the fold only when that alone is too long, and opens no fold", () => {
        const alerts = (suffix: string) =>
            Object.fromEntries(
                Array.from({ length: 300 }, (_, index) => [
                    `alert${String(index)}`,
                    `P${String(index)}${suffix}`,
                ]),
            );
        const file = (suffix: string): RepositoryConfig => ({
            ...accepted(STANDING),
            mappings: { labels: {}, commands: {}, skills: {}, alerts: alerts(suffix) },
        });
        const body = renderConfiguration(REVISION, file(" now"), {
            compared: true,
            branch: "main",
            commit: "36af1f4",
            stale: false,
            result: { ok: true, config: file(" before") },
        });

        expect(body.length).toBeLessThanOrEqual(12_000);
        expect(body).not.toContain("<details>");
        expect(body.endsWith(`\n\n${SHORTENED}\n\n${FOOTER}`)).toBe(true);
    });
});

describe("the sentences", () => {
    /** Its sentence depends on the level and both clocks, which no setting's own sentence says. */
    it("come from the capability itself wherever a clock closes or releases", () => {
        const grave = CAPABILITIES.filter(({ declaration }) =>
            declaration.intents.some(
                (operation) =>
                    INTENT_OPERATIONS[operation].actionClassFloor === "clockTriggeredDestructive",
            ),
        ).map(({ declaration }) => declaration.name);

        expect(grave).toEqual(["inactivity"]);
        expect(Object.keys(OWN_WORDS)).toEqual(expect.arrayContaining(grave));
    });

    it("are keyed under the capability and the setting that switches each on", () => {
        const config = accepted(
            edited(
                "issues:",
                "pullRequests:\n      enabled: true\n      reapWhen:\n        draft:\n          enabled: true\n    issues:",
            ),
        );

        for (const { name, acts } of standings(config)) {
            for (const { key, text } of acts) {
                expect(key.startsWith(`${name}.`)).toBe(true);
                expect(text).not.toMatch(/ — |; /);
            }
        }
    });

    /** A capability the registry ships is one the report can describe. */
    it("cover every shipped capability", () => {
        for (const capability of CAPABILITIES) {
            expect(Object.keys(DESCRIBED)).toContain(capability.declaration.name);
        }
    });
});

describe("the report on a rejected file", () => {
    it("lists each error as line, path and message, in document order", async () => {
        const body = await bodyFor(CASCADE);
        const errors = errorRows(body);

        expect(sections(body)).toEqual([]);
        expect(body).not.toContain("<details>");
        expect(prose(body)[0]).toContain(`\`${REVISION}\``);
        expect(errors.map(({ line, text }) => [line, text.split(": ")[0]])).toEqual([
            [7, "capabilities.triageQueue.annouce"],
            [10, "capabilities.inactivity.remindAfter"],
        ]);
        // A message that opens with the path it carries is printed without it (D77).
        for (const { text } of errors) expect(text).toMatch(/^([\w.]+): (?!\1)\S/);
    });

    it("reads the same whatever it would have been compared with", async () => {
        expect(await changing(STANDING, CASCADE)).toBe(await bodyFor(CASCADE));
    });

    /** D147's recorded limit, rendered: five errors, two mistakes. */
    it("collapses the cascade under the error it followed from, and counts what it collapsed", async () => {
        const result = parsed(CASCADE);
        expect(result.ok ? [] : result.errors).toHaveLength(5);

        const errors = errorRows(await bodyFor(CASCADE));
        expect(errors.map(({ inherited }) => inherited)).toEqual([undefined, 3]);
    });

    it.each<[string, ConfigError[], Listed[]]>([
        [
            // The three ranks of `ConfigError`; equal rank keeps the parser's own order.
            "orders whole-document problems first and unplaceable paths last",
            [
                failing("fourth", "capabilities.x.y"),
                failing("fifth", "mappings.labels.ready"),
                failing("third", "mode", 4),
                failing("first", null),
                failing("second", null),
            ],
            [
                { text: "first" },
                { text: "second" },
                { line: 4, text: "mode: third" },
                { text: "capabilities.x.y: fourth" },
                { text: "mappings.labels.ready: fifth" },
            ],
        ],
        [
            // Placed errors read in line order, whatever order the parser reported them.
            "sorts the placed errors by their own line numbers",
            [failing("later", "capabilities.b.x", 9), failing("earlier", "capabilities.a.y", 4)],
            [
                { line: 4, text: "capabilities.a.y: earlier" },
                { line: 9, text: "capabilities.b.x: later" },
            ],
        ],
        [
            // The path is stripped because the error carries it, not because the text opens so.
            "prints a pathless message whole, even where it opens like a path",
            [failing("null: duplicate key in this document", null)],
            [{ text: "null: duplicate key in this document" }],
        ],
        [
            // The cascade is the inheritance the settings walk, not a shared prefix.
            "keeps two capabilities whose names share a prefix as two mistakes",
            [clock("capabilities.ab.remindAfter", 4), clock("capabilities.abc.remindAfter", 8)],
            [
                { line: 4, text: "capabilities.ab.remindAfter: must be a duration" },
                { line: 8, text: "capabilities.abc.remindAfter: must be a duration" },
            ],
        ],
        [
            // A cascade three levels deep is one mistake, and folds into its outermost error.
            "folds a three-level cascade into the error every level inherits from",
            [
                clock("capabilities.x.remindAfter", 3),
                clock("capabilities.x.a.remindAfter", 5),
                clock("capabilities.x.a.b.remindAfter", 7),
            ],
            [{ line: 3, text: "capabilities.x.remindAfter: must be a duration", inherited: 2 }],
        ],
    ])("%s", (_name, errors, listedRows) => {
        expect(errorRows(renderRejection("sha256:order", errors))).toEqual(listedRows);
    });

    it("bounds a large rejection and reports how many errors it left out", () => {
        const rejecting = (message: string): string =>
            renderRejection(
                "sha256:many",
                Array.from({ length: 250 }, (_, index) =>
                    failing(message, `capabilities.sample.value${String(index)}`, index + 1),
                ),
            );
        const [, , omitted = "", kept = ""] = rejecting("unreadable").split("\n\n");
        const body = rejecting(`${"x".repeat(1_000)} @everyone <!-- marker -->`);

        expect(errorRows(omitted)).toEqual([{ text: expect.stringMatching(/^150\b/) }]);
        expect(errorRows(kept)).toHaveLength(100);
        expect(body.length).toBeLessThanOrEqual(12_000);
        expect(new TextEncoder().encode(body).length).toBeLessThan(65_536);
        expect(body.endsWith(`\n\n${SHORTENED}\n\n${FOOTER}`)).toBe(true);
        expectInert(body);
    });
});

describe("the report on a hostile file", () => {
    const HOSTILE = `schemaVersion: 2
mode: observe

mappings:
  labels:
    awaitingTriage: "@everyone <!-- hiero-automation:x --> *now*"
  alerts:
    p0: "[click](http://evil)"
    p1: "</details> | x |"

principals:
  maintainerTeam: "@here"
`;

    it("renders every file-derived string inert", async () => {
        const body = await bodyFor(HOSTILE);

        // Every active character escaped, and no `@` left able to notify.
        expect(listed(body, "mappings")).toEqual(
            expect.arrayContaining([
                "  awaitingTriage: @\u200beveryone \\<\\!-- hiero-automation:x --\\> \\*now\\*",
                "  p0: \\[click\\]\\(http:\u200b//evil\\)",
            ]),
        );
        expect(listed(body, "principals")).toEqual(["maintainerTeam: @\u200bhere"]);
        expectInert(body);
    });

    /** File text cannot close the fold it sits in, or open a cell of its own. */
    it("leaves the fold and the table to the report, compared or not", async () => {
        for (const body of [await bodyFor(HOSTILE), await changing("", HOSTILE)]) {
            expect(body.match(/<\/?details>/g)).toEqual(["<details>", "</details>"]);
            expect(body).toContain("\\</details\\> \\| x \\|");
            expectInert(body);
        }
        const named = rendered({
            capabilities: { "a|b<details>@c": { enabled: true, settings: {} } },
        });
        expect(standing(named)).toEqual([
            ["a\\|b\\<details\\>@\u200bc", "writing", "`active`, from the file"],
        ]);
    });

    it("renders a hostile capability setting inert", () => {
        const body = rendered({
            capabilities: {
                sample: {
                    enabled: true,
                    settings: { guide: "@everyone [click](http://evil) <!-- marker -->" },
                },
            },
        });

        expect(shown(body).map((capability) => capability.rows)).toEqual([
            ["guide: @\u200beveryone \\[click\\]\\(http:\u200b//evil\\) \\<\\!-- marker --\\>"],
        ]);
        expectInert(body);
    });

    /** A refused key reaches only the error that quotes it back. */
    it("renders a hostile key inert inside the message that quotes it", async () => {
        const body = await bodyFor(`schemaVersion: 2
mappings:
  alerts:
    "@everyone *now*": "P0"
`);

        expect(errorRows(body).map(({ text }) => text)).toEqual([
            expect.stringContaining('"@\u200beveryone \\*now\\*"'),
        ]);
        expectInert(body);
    });
});

/** The one place a sentence of the report is spelled out; a change of wording is a change here. */
describe("the wording", () => {
    const AFTER = `mode: active

capabilities:
  triageQueue:
    enabled: true
    lockUntilTriaged: true
  inactivity:
    enabled: true
    remindAfter: 14d
    issues:
      enabled: true
      reap:
        enabled: true
        after: 30d
    pullRequests:
      enabled: true
      reapWhen:
        draft:
          enabled: true
          remindAfter: 30d
          reap:
            enabled: true
  assignment:
    enabled: true
    mode: dry-run
    autoAssign:
      enabled: true
      maxOpen: 3
      newcomerWelcome:
        resources: [a first read]

mappings:
  labels:
    awaitingTriage: needs triage
  commands:
    assign: "/assign"

principals:
  maintainerTeam: hiero-sdk-js-maintainers
`;
    const BEFORE = `mode: active
since: 2026-11-04

capabilities:
  triageQueue:
    enabled: true
    welcome: true
  inactivity:
    enabled: true
    remindAfter: 14d
    issues:
      enabled: true
      reap:
        enabled: true
        after: 60d
  assignment:
    enabled: true
    autoAssign:
      enabled: true

mappings:
  labels:
    awaitingTriage: needs triage
  commands:
    assign: "/assign"
`;
    const UNASSIGN = "**Unassign** the assignee of an issue with no open pull request, idle for";
    const TRIAGE_NOTE =
        "- triageQueue puts a new issue in the triage queue, but assignment lets it be claimed there. " +
        "Adding `awaitingTriage` to `capabilities.assignment.autoAssign.notClaimableWhen` holds claims until triage.";

    it("pins the body of a file that is compared: every section and notice above the fold", async () => {
        const body = await changing(BEFORE, AFTER);

        expect(above(body)).toBe(
            [
                TITLE,
                "",
                `The file at \`${REVISION}\` parses. Compared with the file on main at \`36af1f4\`.`,
                "",
                APPLIES,
                "",
                HEADS_UP.begins,
                "",
                "**Starts**",
                "",
                "- **Close** a draft pull request idle for 60 days, after a reminder at 30 days — `inactivity.pullRequests.reapWhen.draft.reap`",
                "- Lock a new issue's conversation until someone with triage access marks it ready or requests more information — `triageQueue.lockUntilTriaged`",
                "- Remind the author of a draft pull request idle for 30 days — `inactivity.pullRequests.reapWhen.draft`",
                "",
                "**Changes**",
                "",
                `- ${UNASSIGN} 30 days, after a reminder at 14 days — \`inactivity.issues.reap\``,
                `  - was: ${UNASSIGN} 60 days, after a reminder at 14 days`,
                `- \`assignment.autoAssign.maxOpen\`: 2 → 3${REHEARSED}`,
                "- `principals.maintainerTeam`: unset → hiero-sdk-js-maintainers",
                "- `since`: 2026-11-04 → unset",
                "",
                "**Stops**",
                "",
                "- assignment stops writing. It rehearses instead.",
                "- Assign a commenter who uses this repository's assign command — `assignment.autoAssign`",
                "- Post a welcome comment on a new issue, saying it is waiting for triage — `triageQueue.welcome`",
                "",
                "**Worth checking**",
                "",
                "- `assignment.autoAssign.newcomerWelcome` is written without `enabled: true`, so it is off.",
                "- Something starts writing and the file states no `since`, so the first sweep acts on everything " +
                    "already open. A `since` date leaves older pull requests alone and starts every idle clock that day.",
                TRIAGE_NOTE,
                "",
                "**Once merged**",
                "",
                "| Capability | State | Why |",
                "|---|---|---|",
                "| triageQueue | writing | `active`, from the file |",
                "| inactivity | writing | `active`, from the file |",
                "| assignment | rehearsing | `dry-run`, on its own block |",
                "",
                "",
            ].join("\n"),
        );
    });

    it("pins the fold of a file that is compared: its label, every sentence, then the file", async () => {
        const body = await changing(BEFORE, AFTER);
        const [, opened = ""] = body.split("<details>\n");

        expect(opened.split("\n**Mode**")[0]).toBe(
            [
                "<summary>Everything this file does — 2 unchanged</summary>",
                "",
                "**What it does**",
                "",
                `- ${UNASSIGN} 30 days, after a reminder at 14 days — \`inactivity.issues.reap\``,
                "- **Close** a draft pull request idle for 60 days, after a reminder at 30 days — `inactivity.pullRequests.reapWhen.draft.reap`",
                "- Lock a new issue's conversation until someone with triage access marks it ready or requests more information — `triageQueue.lockUntilTriaged`",
                "- Remind the assignee of an issue with no open pull request, idle for 14 days — `inactivity.issues`",
                "- Remind the author of a draft pull request idle for 30 days — `inactivity.pullRequests.reapWhen.draft`",
                "- Leave anything carrying the blocked meaning alone — `inactivity.exemptBlocked`",
                `- Assign a commenter who uses this repository's assign command — \`assignment.autoAssign\`${REHEARSED}`,
                "",
            ].join("\n"),
        );
        expect(body.endsWith(`\n\n</details>\n\n${FOOTER}`)).toBe(true);
    });

    it("pins the body of a file that is not compared, the fold and its file with it", () => {
        const body = rendered({
            since: "2026-11-04",
            capabilities: {
                triageQueue: {
                    enabled: true,
                    settings: { welcome: true },
                    labels: ["awaitingTriage"],
                },
                assignment: {
                    enabled: true,
                    mode: "dry-run",
                    settings: { autoAssign: { enabled: true } },
                },
                configReport: { enabled: true, settings: {} },
                inactivity: { enabled: false, settings: {} },
            },
            mappings: {
                labels: { awaitingTriage: "needs triage" },
                commands: {},
                skills: {},
                alerts: {},
            },
            principals: { maintainerTeam: "hiero-sdk-js-maintainers" },
        });

        expect(body).toBe(
            [
                TITLE,
                "",
                `The file at \`${REVISION}\` parses. This branch does not merge cleanly yet, so this describes ` +
                    "its own copy of the file and cannot say what would change.",
                "",
                APPLIES,
                "",
                "**What it does**",
                "",
                "- Post a welcome comment on a new issue, saying it is waiting for triage — `triageQueue.welcome`",
                `- Assign a commenter who uses this repository's assign command — \`assignment.autoAssign\`${REHEARSED}`,
                "",
                "**Worth checking**",
                "",
                TRIAGE_NOTE,
                "",
                "**Once merged**",
                "",
                "| Capability | State | Why |",
                "|---|---|---|",
                "| triageQueue | writing | `active`, from the file |",
                "| assignment | rehearsing | `dry-run`, on its own block |",
                "| configReport | writing | `active`, from the file |",
                "| inactivity | off | `enabled: false` |",
                "",
                "<details>",
                "<summary>Everything this file does</summary>",
                "",
                "**Mode** — active, the most any capability may do",
                "",
                "**Since** — 2026-11-04 (UTC); idle clocks start that day, and a pull request untouched since before it is left alone",
                "",
                "**Capabilities**",
                "",
                "- triageQueue — on, active (inherited from the file)",
                "  - welcome: true",
                "  - labels it may set",
                "    - needs triage — awaitingTriage; defined #fbca04 if the repository lacks it",
                "- assignment — on, dry-run (stated on its block)",
                "  - autoAssign",
                "    - enabled: true",
                "- configReport — on, active (inherited from the file), no settings",
                "",
                "**Mappings**",
                "",
                "- labels",
                "  - awaitingTriage: needs triage",
                "",
                "**Principals**",
                "",
                "- maintainerTeam: hiero-sdk-js-maintainers",
                "",
                "</details>",
                "",
                FOOTER,
            ].join("\n"),
        );
    });

    /** The seconds after a push: a clean branch is never told it conflicts. */
    it("pins the opening for a branch GitHub has not judged yet", () => {
        const body = rendered({}, { compared: false, why: "mergeUnknown" });

        expect(prose(body)[0]).toBe(
            `The file at \`${REVISION}\` parses. GitHub has not yet worked out whether this branch merges, ` +
                "so this describes its own copy of the file and cannot yet say what would change.",
        );
        expect(body).not.toContain("does not merge cleanly");
    });

    it("pins the opening for a pull request into another branch", () => {
        const body = rendered(
            {},
            { compared: false, why: "notDefaultBranch", branch: "release/1.x" },
        );

        expect(prose(body)[0]).toBe(
            `The file at \`${REVISION}\` parses. This pull request targets release/1.x, and the file is read ` +
                "on the default branch, so merging it changes nothing the Action does. This describes its own " +
                "copy of the file.",
        );
    });

    it("pins the two openings a comparison can carry beside its branch and commit", () => {
        const rejected = mergedOnto("mode: loud\n", { stale: true });

        expect(prose(rendered({}, rejected))[0]).toBe(
            `The file at \`${REVISION}\` parses. The file on main at \`36af1f4\` is rejected, so nothing runs today ` +
                "and everything here would start. main has changed the file since, and this compares with the " +
                "older one until this branch gets a new commit.",
        );
    });

    it("pins the line for a close or a release that only moves", async () => {
        const body = await changing(BEFORE, edited("60d", "45d", BEFORE));

        expect(body.split("\n\n").slice(2, 4)).toEqual([APPLIES, HEADS_UP.moves]);
    });

    it("pins what an empty configuration says in place of its two lists", () => {
        const body = rendered();

        expect(listed(body, "capabilities")).toEqual(["none — this file enables no capability"]);
        expect(body.split("\n\n")).toContain("**Mappings** — none.");
    });

    it("pins the row counting the errors a long rejection left out", () => {
        const errors = Array.from({ length: 102 }, () => failing("unreadable", null));

        expect(renderRejection("sha256:long", errors).split("\n\n")[2]).toBe(
            "- 2 more errors not shown",
        );
    });

    it("pins the body of a rejected file: the paragraph, an error, a folded cascade", () => {
        const body = renderRejection("sha256:one", [
            failing('mode: must be "observe", "dry-run" or "active"', "mode", 2),
            clock("capabilities.x.remindAfter", 4),
            clock("capabilities.x.a.remindAfter", 6),
            clock("capabilities.x.a.b.remindAfter", 8),
        ]);

        expect(body).toBe(
            [
                TITLE,
                "",
                "The file at `sha256:one` is rejected, so the App would read no configuration " +
                    "from it at all — one error anywhere rejects the whole document.",
                "",
                '- line 2 — mode: must be "observe", "dry-run" or "active"',
                "- line 4 — capabilities.x.remindAfter: must be a duration",
                "  - and 2 places that inherit it",
                "",
                FOOTER,
            ].join("\n"),
        );
    });
});
