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
    LABEL_DEFAULTS,
    parseConfig,
    parseConfigDocument,
    projectCapabilityView,
    revisionOf,
    toEngine,
    type AdmittedCapability,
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
import { DESCRIBED, renderConfiguration, renderRejection, renderReport } from "./render.ts";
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

/** A resolver source answering with one proposed document, and with the commits that carry it. */
const proposing = (
    text: string,
    commits: unknown = { ok: true, value: [commit(COMMITTED)] },
    asked: string[] = [],
): ResolverSource => {
    const proposed = {
        ok: true,
        value: { touched: true, revision: REVISION, result: parsed(text) },
    };
    return (async (query: string) => {
        asked.push(query);
        return await Promise.resolve(query === "configAtHead" ? proposed : commits);
    }) as ResolverSource;
};

/** The intents this capability asked for over one proposed document. */
async function intentsFor(text: string) {
    const { facts, platform } = probe(proposing(text));
    return await configReport.evaluate(facts, view(), platform);
}

/** The one comment body this capability asked for. */
async function bodyFor(text: string): Promise<string> {
    const desired = (await intentsFor(text))[0]?.desired;
    if (desired === undefined || !("body" in desired)) throw new Error("no comment was asked for");
    return desired.body;
}

/** The accepted body for a resolved configuration holding only what one test states. */
const rendered = (given: Partial<RepositoryConfig> = {}): string =>
    renderConfiguration(REVISION, {
        revision: REVISION,
        schemaVersion: 2,
        mode: "active",
        capabilities: {},
        mappings: { labels: {}, commands: {}, skills: {}, alerts: {} },
        principals: {},
        ...given,
    });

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

/** Each section's bold name, by the key a test calls it: the one place the names are spelled. */
const SECTION = {
    mode: "Mode",
    since: "Since",
    capabilities: "Capabilities",
    note: "Worth checking",
    mappings: "Mappings",
    principals: "Principals",
} as const;
type Section = keyof typeof SECTION;

/** The body's sentences: every line that is not blank, the title, a section line or a list row. */
const prose = (body: string): string[] =>
    body.split("\n").filter((line) => line !== "" && !/^(#|\*\*| *- )/.test(line));

/** The sections a body carries, by key and in order; an unlisted name comes back as written. */
const sections = (body: string): string[] =>
    [...body.matchAll(/^\*\*(.+?)\*\*/gm)].map(
        ([, name = ""]) => Object.entries(SECTION).find(([, bold]) => bold === name)?.[0] ?? name,
    );

/** The first word a section states on its own line, or null where it states none. */
const stated = (body: string, section: Section): string | null =>
    new RegExp(`^\\*\\*${SECTION[section]}\\*\\* — ([^ ,.]+)`, "m").exec(body)?.[1] ?? null;

/** The list under a section heading: bullets dropped, nesting kept as two spaces a level. */
function listed(body: string, section: Section): string[] {
    const blocks = body.split("\n\n");
    const at = blocks.indexOf(`**${SECTION[section]}**`);
    return at === -1 ? [] : (blocks[at + 1] ?? "").split("\n").map((row) => row.replace("- ", ""));
}

/** A mapping family's entries as the rows the list carries them in, one level down. */
const pairs = (entries: Readonly<Record<string, string | undefined>>): string[] =>
    Object.entries(entries).map(([name, value]) => `  ${name}: ${String(value)}`);

/** One enabled capability as the report lists it; a label reads `[spelling, meaning, colour]`. */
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

/** The names a trailing sentence lists after its colon; none when no sentence opens that way. */
function named(body: string, opening: string): string[] {
    const sentence = prose(body).find((line) => line.startsWith(opening));
    return sentence === undefined ? [] : sentence.slice(sentence.indexOf(": ") + 2, -1).split(", ");
}

const goingLive = (body: string): string[] => named(body, "Inheriting active");
const switchedOff = (body: string): string[] => named(body, "Switched off");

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

    /** A capability the registry ships is one the report can describe. */
    it("describes every shipped capability", () => {
        for (const capability of CAPABILITIES) {
            expect(Object.keys(DESCRIBED)).toContain(capability.declaration.name);
        }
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

describe("the report on a file that parses", () => {
    /** Each block is read against what the parser resolved: no other capability's keys are restated. */
    it("renders a clean file as its mode, every enabled capability's settings, and the mappings", async () => {
        const body = await bodyFor(CLEAN);
        const config = accepted(CLEAN);

        expect(prose(body)[0]).toContain(`\`${REVISION}\``);
        expect(sections(body)).toEqual(["mode", "capabilities", "mappings", "principals"]);
        expect(stated(body, "mode")).toBe("active");
        expect(shown(body).map(({ name, mode, source }) => [name, mode, source])).toEqual([
            ["triageQueue", "active", "inherited"],
            ["prDashboard", "active", "inherited"],
        ]);
        for (const { name, rows, labels } of shown(body)) {
            const block = config.capabilities[name];
            const keys = rows.filter((row) => !row.startsWith(" ")).map((row) => row.split(":")[0]);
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
        expect(goingLive(body)).toEqual(["triageQueue", "prDashboard"]);
        expect(switchedOff(body)).toEqual(["inactivity"]);
        expect(listed(body, "mappings")).toEqual(["labels", ...pairs(config.mappings.labels)]);
        expect(listed(body, "principals")).toEqual(["maintainerTeam: hiero-sdk-js-maintainers"]);
    });

    /** A capability whose spec admits nothing has no row beneath its line. */
    it("renders a keyless capability as on with no settings, and skips the empty sections", async () => {
        const body = await bodyFor(SPARSE);

        expect(sections(body)).toEqual(["mode", "capabilities", "mappings"]);
        expect(stated(body, "mode")).toBe("dry-run");
        expect(shown(body)).toEqual([
            { name: "configReport", mode: "dry-run", source: "inherited", rows: [], labels: [] },
        ]);
        // The opening paragraph and the footer, with no sentence between them.
        expect(prose(body)).toHaveLength(2);
        expect(listed(body, "mappings")).toEqual([
            "labels",
            ...pairs(accepted(SPARSE).mappings.labels),
        ]);
    });

    /** Every capability the file switched off, in one sentence, in the file's own order. */
    it("names each switched-off capability, separated for a reader", async () => {
        const body = await bodyFor(`schemaVersion: 2
mode: active

capabilities:
  configReport:
    enabled: true
  prDashboard:
    enabled: false
  triageQueue:
    enabled: false
`);

        expect(switchedOff(body)).toEqual(["prDashboard", "triageQueue"]);
    });

    /**
     * The ceiling and each capability's own mode, so a reviewer never resolves the inheritance by
     * hand. A stated `active` is its block's decision; only an inherited one is listed as going live.
     */
    it("gives each capability its mode and its source, and names the ones going live by inheritance", async () => {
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
  inactivity:
    enabled: false
    mode: observe
`);

        expect(stated(body, "mode")).toBe("active");
        expect(shown(body).map(({ name, mode, source }) => [name, mode, source])).toEqual([
            ["triageQueue", "dry-run", "stated"],
            ["prDashboard", "active", "stated"],
            ["configReport", "active", "inherited"],
        ]);
        expect(goingLive(body)).toEqual(["configReport"]);
        expect(switchedOff(body)).toEqual(["inactivity"]);
    });

    it("lists nothing as going live when no capability inherits active", async () => {
        const body = await bodyFor(`mode: active

capabilities:
  configReport:
    enabled: true
    mode: observe
`);

        expect(shown(body)).toEqual([
            { name: "configReport", mode: "observe", source: "stated", rows: [], labels: [] },
        ]);
        expect(prose(body)).toHaveLength(2);
    });

    /** A reviewer of the file sees which older items the change leaves alone (D255). */
    it("names the file's since under the mode, and says nothing when the file states none", async () => {
        const body = await bodyFor(`mode: active
since: 2026-11-04

capabilities:
  configReport:
    enabled: true
`);

        expect(sections(body)).toEqual(["mode", "since", "capabilities", "mappings"]);
        expect(stated(body, "since")).toBe("2026-11-04");
        expect(sections(await bodyFor(CLEAN))).not.toContain("since");
    });

    it("renders a deleted file as the parser's own no-file result", () => {
        const empty = parseConfigDocument("", {
            revision: "sha256:absent",
            knownCapabilities: KNOWN,
        });
        if (!empty.ok) throw new Error("the parser rejected an absent file");
        const body = renderReport("sha256:absent", empty);

        expect(stated(body, "mode")).toBe(empty.config.mode);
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

        expect(shown(body).map(({ rows, labels }) => ({ rows, labels }))).toEqual([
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

    /** The renderer is total over whatever the resolver's answer carried. */
    it.each<[string, RepositoryConfig["capabilities"], unknown[][]]>([
        [
            "lists, written absences and values no spec produces yet",
            {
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
            [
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
            ],
        ],
        [
            // Held in hours, read by a maintainer: `720` never reaches the body.
            "a duration in the maintainer's spelling",
            {
                inactivity: {
                    enabled: true,
                    settings: {
                        remindAfter: 720,
                        reap: { after: 1440 },
                        issues: { enabled: true, remindAfter: 1, reap: { after: 2 } },
                    },
                },
            },
            [
                [
                    "remindAfter: 30d",
                    "reap",
                    "  after: 60d",
                    "issues",
                    "  enabled: true",
                    "  remindAfter: 1h",
                    "  reap",
                    "    after: 2h",
                ],
            ],
        ],
        [
            // The exemptions are part of what a maintainer is shown, an empty list as none.
            "inactivity's exempt logins and its bot switch",
            {
                inactivity: {
                    enabled: true,
                    settings: { exemptMaintainers: ["maya", "bob"], exemptBots: true },
                },
                assignment: { enabled: true, settings: { exemptMaintainers: [] } },
            },
            [["exemptMaintainers: maya, bob", "exemptBots: true"], ["exemptMaintainers: none"]],
        ],
    ])("prints %s", (_name, capabilities, rows) => {
        const body = rendered({ capabilities });

        expect(shown(body).map((capability) => capability.rows)).toEqual(rows);
    });

    it("bounds a large accepted configuration", () => {
        const alerts = Object.fromEntries(
            Array.from({ length: 200 }, (_, index) => [
                `alert${String(index)}`,
                `${"漢".repeat(100)}${String(index)}`,
            ]),
        );
        const body = rendered({ mappings: { labels: {}, commands: {}, skills: {}, alerts } });

        expect(body.length).toBeLessThanOrEqual(12_000);
        expect(new TextEncoder().encode(body).length).toBeLessThan(65_536);
        expect(body.endsWith(`\n\n${SHORTENED}\n\n${FOOTER}`)).toBe(true);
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

        it("is pointed out under the capabilities, with the key that holds claims", async () => {
            const body = await bodyFor(file(""));

            expect(sections(body)).toEqual(["mode", "capabilities", "note", "mappings"]);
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
});

describe("the report on a rejected file", () => {
    it("lists each error as line, path and message, in document order", async () => {
        const body = await bodyFor(CASCADE);
        const rows = errorRows(body);

        expect(sections(body)).toEqual([]);
        expect(prose(body)[0]).toContain(`\`${REVISION}\``);
        expect(rows.map(({ line, text }) => [line, text.split(": ")[0]])).toEqual([
            [7, "capabilities.triageQueue.annouce"],
            [10, "capabilities.inactivity.remindAfter"],
        ]);
        // A message that opens with the path it carries is printed without it (D77).
        for (const { text } of rows) expect(text).toMatch(/^([\w.]+): (?!\1)\S/);
    });

    /** D147's recorded limit, rendered: five errors, two mistakes. */
    it("collapses the cascade under the error it followed from, and counts what it collapsed", async () => {
        const result = parsed(CASCADE);
        expect(result.ok ? [] : result.errors).toHaveLength(5);

        const rows = errorRows(await bodyFor(CASCADE));
        expect(rows.map(({ inherited }) => inherited)).toEqual([undefined, 3]);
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
    ])("%s", (_name, errors, rows) => {
        expect(errorRows(renderRejection("sha256:order", errors))).toEqual(rows);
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
    it("renders every file-derived string inert", async () => {
        const body = await bodyFor(`schemaVersion: 2
mode: observe

mappings:
  labels:
    awaitingTriage: "@everyone <!-- hiero-automation:x --> *now*"
  alerts:
    p0: "[click](http://evil)"

principals:
  maintainerTeam: "@here"
`);

        // Every active character escaped, and no `@` left able to notify.
        expect(listed(body, "mappings")).toEqual(
            expect.arrayContaining([
                "  awaitingTriage: @\u200beveryone \\<\\!-- hiero-automation:x --\\> \\*now\\*",
                "  p0: \\[click\\]\\(http://evil\\)",
            ]),
        );
        expect(listed(body, "principals")).toEqual(["maintainerTeam: @\u200bhere"]);
        expectInert(body);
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
            ["guide: @\u200beveryone \\[click\\]\\(http://evil\\) \\<\\!-- marker --\\>"],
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
    it("pins the body of a file that parses, every section and notice in it", () => {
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
                `The file at \`${REVISION}\` parses. This is what the App would read from it.`,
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
                "Inheriting active, so writing once this merges: triageQueue, configReport.",
                "",
                "Switched off: inactivity.",
                "",
                "**Worth checking**",
                "",
                "- triageQueue puts a new issue in the triage queue, but assignment lets it be claimed there. " +
                    "Adding `awaitingTriage` to `capabilities.assignment.autoAssign.notClaimableWhen` holds claims until triage.",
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
                FOOTER,
            ].join("\n"),
        );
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
