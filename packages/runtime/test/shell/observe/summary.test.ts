/**
 * The job summary, its machine-readable rows and its workflow commands, rendered from a store
 * holding the rows a decided pass writes. The run that decides them is the composition's to test.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
    finding,
    ROW_MARKER,
    type Finding,
    type ItemRef,
    type Severity,
} from "@hiero-hackers/automation-core";
import type { RunOutcome } from "../../../src/shell/compose/action/run.ts";
import { decisionsOf } from "../../../src/shell/decide/decisions.ts";
import type { EffectOutcome } from "../../../src/shell/effects.ts";
import { standing } from "../../../src/shell/observe/standing.ts";
import {
    annotations,
    appendSummary,
    renderSummary,
    rowLines,
    type SummaryRun,
} from "../../../src/shell/observe/summary.ts";
import { Store } from "../../../src/store/index.ts";

const AT = "2026-09-15T10:00:00.000Z";
const REPOSITORY = { owner: "scrubbed-1", repo: "scrubbed-2" } as const;
const RUN: SummaryRun = { repository: REPOSITORY, eventName: "issues", runUrl: null };
const ISSUE = { kind: "issue", number: 37 } as const;
const pull = (number: number): ItemRef => ({ kind: "pullRequest", number });

/** The two opening notices, word for word: the Action's smoke check reads both. */
const LOWERED =
    "The configuration asked for `active`; it was decided as `dry-run` because the workflow did not arm writes.";
const ABSENT =
    "No `hammock.yml` at the default branch: nothing is enabled, so nothing was decided.";

const LEGACY_PATH =
    "The configuration was read from `sdk-automations.yml`. Rename it to `hammock.yml`: the old name is still read, and where both exist only `hammock.yml` is.";

const UNEVENTFUL: Omit<RunOutcome, "exitCode"> = {
    kind: "delivery",
    items: [],
    effects: [],
    modeLowered: false,
    configAbsent: false,
    configLegacyPath: false,
    pullRequestEvents: null,
    undecided: null,
    failure: null,
    swept: null,
};

/** An uneventful delivery with what one test changes; the exit code follows the failure. */
function outcomeOf(over: Partial<Omit<RunOutcome, "exitCode">> = {}): RunOutcome {
    const outcome = { ...UNEVENTFUL, ...over };
    return { ...outcome, exitCode: outcome.failure === null ? 0 : 1 };
}

const effect = (over: Partial<EffectOutcome> = {}): EffectOutcome => ({
    effectId: "effect-a",
    capability: "triageQueue",
    operation: "applyMappedLabel",
    item: ISSUE,
    outcome: "applied",
    code: null,
    detail: null,
    ...over,
});

/** A finding still to be filed on the item its pass decides. */
type Filing = (item: ItemRef) => Finding;

/** A verdict or an explanation about the item, for one capability. */
const filed =
    (capability: string, severity: Severity, code: string, summary: string): Filing =>
    (item) =>
        finding(severity, code, summary, { kind: "item", capability, item });

/** A skip, an exemption or a throw: filed on the capability, written on the item decided. */
const onCapability =
    (severity: Severity, code: string, summary: string, ...lines: string[]): Filing =>
    () =>
        finding(severity, code, summary, { kind: "capability", capability: "triageQueue" }, lines);

/** What a dry-run pass files for one effect it would have applied. */
const DRY_RUN = [
    filed("triageQueue", "info", "capabilityExplained", "Placed the new issue in triage."),
    filed("triageQueue", "notice", "modeRecordsOnly", "the mode is dry-run: recorded, not applied"),
    filed("triageQueue", "info", "wouldApply", "dry-run: triageQueue would applyMappedLabel"),
];

/** What a pass files when the file's `since` holds a capability back on the item. */
const heldBack = (capability: string): Filing[] => [
    filed(capability, "info", "capabilityExplained", "Welcomed the author."),
    filed(capability, "notice", "beforeSince", "the item predates since: recorded, not applied"),
];

/** Appends the rows one decided pass writes for its findings and effects (`decisionsOf`). */
function decide(
    store: Store,
    item: ItemRef,
    filings: readonly Filing[],
    effects: readonly EffectOutcome[] = [],
): void {
    const findings = filings.map((file) => file(item));
    const rows = decisionsOf({
        passId: "pass-1",
        source: "webhook",
        sourceId: "pass-1",
        repository: REPOSITORY,
        item,
        at: AT,
        report: { revision: "rev", mode: "dry-run", repository: REPOSITORY, findings },
        effects,
    });
    for (const row of rows) store.ledger.decide(row);
}

/** The summary's sentences: every line that is not blank, a heading, a table row or a list item. */
const prose = (text: string): string[] =>
    text.split("\n").filter((line) => line !== "" && !/^(#|\||- )/.test(line));

/** The summary's section headings, below the run's own. */
const sections = (text: string): string[] => text.match(/^### .*$/gm) ?? [];

describe("the job summary", () => {
    it("names the repository, event and item, and lists the decision rows and nothing else", () => {
        const store = new Store();
        decide(store, ISSUE, [...DRY_RUN, ...DRY_RUN]);
        const outcome = outcomeOf({ items: [ISSUE] });
        const runUrl = "https://github.com/scrubbed-1/scrubbed-2/actions/runs/42";
        const text = renderSummary(store, RUN, outcome);

        expect(text.split("\n")[0]).toBe("## scrubbed-1/scrubbed-2: issues (delivery)");
        expect(renderSummary(store, { ...RUN, runUrl }, outcome)).toContain(`](${runUrl})`);
        expect(sections(text)).toEqual(["### issue#37"]);
        expect(text.match(/modeRecordsOnly/g)).toHaveLength(2);
        expect(prose(text)).toEqual([]);
        expect(text).not.toContain("\n\n\n");
        expect(text).not.toContain("Left alone by an exemption");
        expect(annotations(outcome)).toEqual([]);
    });

    it("counts the items since left alone, per capability, and says nothing without since", () => {
        const held = new Store();
        decide(held, ISSUE, heldBack("triageQueue"));
        const outcome = outcomeOf({ items: [ISSUE] });
        const text = renderSummary(held, RUN, outcome);

        expect(text).toContain("- `triageQueue`: 1 older item left alone (before `since`)");
        expect(text).not.toContain("beforeSince");
        expect(sections(text)).toEqual([]);
        expect(prose(text)).toEqual([]);
        expect(rowLines(held, REPOSITORY, outcome).join("\n")).toContain('"code":"beforeSince"');

        const open = new Store();
        decide(open, ISSUE, DRY_RUN);
        expect(renderSummary(open, RUN, outcome)).not.toContain("left alone");
    });

    it("lists an item since held back only in part, and counts the rest by capability", () => {
        const store = new Store();
        const blocked = filed("inactivity", "notice", "itemBlocked", "a label blocks the item");
        decide(store, pull(1), heldBack("prDashboard"));
        decide(store, pull(2), [...heldBack("prDashboard"), ...heldBack("inactivity")]);
        decide(store, pull(3), [...heldBack("inactivity"), blocked]);
        const outcome = outcomeOf({ kind: "sweep", items: [1, 2, 3, 4].map(pull) });
        const text = renderSummary(store, RUN, outcome);

        expect(text).toContain(
            [
                "- `inactivity`: 1 older item left alone (before `since`)",
                "- `prDashboard`: 2 older items left alone (before `since`)",
            ].join("\n"),
        );
        expect(sections(text)).toEqual(["### pullRequest#3"]);
        expect(text.match(/beforeSince/g)).toHaveLength(1);
        expect(prose(text)).toEqual([expect.stringMatching(/\b1\b/)]);
    });

    it("lists a capability's skip as one info row carrying its reason and lines", () => {
        const store = new Store();
        decide(store, ISSUE, [
            onCapability("info", "capabilityExplained", "Skipped: scripted.", "line a", "line b"),
        ]);
        const text = renderSummary(store, RUN, outcomeOf({ items: [ISSUE] }));

        expect(text).toContain(
            "| triageQueue | info | capabilitySkipped | Skipped: scripted. (line a; line b) |",
        );
        expect(text.match(/\| triageQueue \|/g)).toHaveLength(1);
    });

    it("gathers every exemption into one table naming the item and the rule", () => {
        const store = new Store();
        decide(store, ISSUE, [
            onCapability("notice", "capabilityExempted", "Exempt under a rule.", "line a"),
        ]);
        const text = renderSummary(store, RUN, outcomeOf({ items: [ISSUE] }));

        expect(text).toContain("| triageQueue | notice | capabilityExempted |");
        expect(text).toContain(
            [
                "### Left alone by an exemption",
                "",
                "| item | capability | rule |",
                "| --- | --- | --- |",
                "| issue#37 | triageQueue | Exempt under a rule. (line a) |",
            ].join("\n"),
        );
    });

    it("lists a capability that threw as one problem row on its item", () => {
        const store = new Store();
        const threw = '"triageQueue" failed during evaluation: boom';
        decide(store, ISSUE, [onCapability("problem", "capabilityFailed", threw)]);
        const text = renderSummary(store, RUN, outcomeOf({ items: [ISSUE] }));

        expect(text).toContain(`| triageQueue | problem | capabilityFailed | ${threw} |`);
    });

    it("lists an effect that stands on the item, and carries a failure's detail", () => {
        const store = new Store();
        const item = { kind: "issue", number: 12 } as const;
        store.ledger.record({
            effectId: "effect-a",
            seq: 1,
            kind: "sent",
            at: AT,
            capability: "inactivity",
            repository: REPOSITORY,
            item,
            verb: "postComment",
            login: null,
            code: null,
            detail: null,
            payload: null,
        });
        const failure = { kind: "deliveryAttemptFailed", detail: "GitHub answered 502" } as const;
        const outcome = outcomeOf({ items: [item, item], failure });
        const text = renderSummary(store, RUN, outcome);

        expect(sections(text)).toEqual(["### issue#12"]);
        expect(text).toContain(`| effect-a | ${standing(store, "effect-a")} |`);
        expect(prose(text)).toEqual([expect.stringContaining("GitHub answered 502")]);
        expect(text).toContain("The run exited non-zero: `deliveryAttemptFailed`");
        expect(annotations(outcome)).toEqual([
            "::warning::deliveryAttemptFailed GitHub answered 502",
        ]);
    });

    it("renders only the items with a row, then counts the rest once", () => {
        const store = new Store();
        const decided = { kind: "issue", number: 5 } as const;
        decide(store, decided, [filed("inactivity", "info", "wouldApply", "would remind")]);
        const items = [{ kind: "issue", number: 6 }, decided, pull(7)] as const;
        const text = renderSummary(store, RUN, outcomeOf({ kind: "sweep", items }));

        expect(sections(text)).toEqual(["### issue#5"]);
        expect(text).toContain("| inactivity | info | wouldApply | would remind |");
        expect(prose(text)).toEqual([expect.stringMatching(/\b2\b/)]);
    });

    it("escapes a cell so no value can close it, and spells an empty one as a dash", () => {
        const store = new Store();
        const escaped = filed("escaped", "info", "wouldApply", "a|b\\c\n d");
        const empty = filed("empty", "info", "wouldApply", "");
        decide(store, ISSUE, [escaped, empty], [effect()]);
        const text = renderSummary(store, RUN, outcomeOf({ items: [ISSUE] }));

        expect(text).toContain("| escaped | info | wouldApply | a\\|b\\\\c d |");
        expect(text).toContain("| empty | info | wouldApply | - |");
        expect(text).toContain("| triageQueue | applied | - | - |");
    });
});

describe("the opening notices", () => {
    it("says active was decided as dry-run when writes were not armed", () => {
        const outcome = outcomeOf({ modeLowered: true });

        expect(prose(renderSummary(new Store(), RUN, outcome))).toEqual([LOWERED]);
        expect(annotations(outcome)).toEqual([`::notice::${LOWERED}`]);
    });

    it("says when no configuration file was found, in a line and a warning", () => {
        const outcome = outcomeOf({ configAbsent: true });

        expect(prose(renderSummary(new Store(), RUN, outcome))).toEqual([ABSENT]);
        expect(annotations(outcome)).toEqual([`::warning::${ABSENT}`]);
    });

    it("says when the file was read under its earlier name, in a line and a notice", () => {
        const outcome = outcomeOf({ configLegacyPath: true });

        expect(prose(renderSummary(new Store(), RUN, outcome))).toEqual([LEGACY_PATH]);
        expect(annotations(outcome)).toEqual([`::notice::${LEGACY_PATH}`]);
    });

    it("says pull-request runs are refused, as a warning, and only notes them where unconfirmed", () => {
        const swept = (pullRequestEvents: RunOutcome["pullRequestEvents"]): RunOutcome =>
            outcomeOf({ kind: "sweep", pullRequestEvents });
        const said = (outcome: RunOutcome): string[] =>
            prose(renderSummary(new Store(), RUN, outcome));
        const [refused, ...more] = said(swept("refused"));
        const [unconfirmed] = said(swept("unconfirmed"));

        expect(more).toEqual([]);
        for (const notice of [refused, unconfirmed]) {
            expect(notice).toContain("pull_request_target");
            expect(notice).toContain("sweep");
        }
        expect(unconfirmed).not.toBe(refused);
        expect(said(swept(null))).toEqual([]);
        expect(annotations(swept("refused"))).toEqual([`::warning::${refused}`]);
        expect(annotations(swept("unconfirmed"))).toEqual([]);
    });
});

describe("a sweep that stopped short of its list", () => {
    const swept = (over: Partial<NonNullable<RunOutcome["swept"]>>): RunOutcome["swept"] => ({
        items: 900,
        decided: 488,
        unread: 0,
        writes: 3,
        heldBack: 0,
        remaining: 412,
        stoppedBy: "time",
        resumeAfter: 1204,
        reused: 0,
        spent: { core: 1900, graphql: 3, mutations: 3 },
        deferred: false,
        ...over,
    });
    const rendered = (over: Partial<NonNullable<RunOutcome["swept"]>>): string =>
        renderSummary(new Store(), RUN, outcomeOf({ kind: "sweep", swept: swept(over) }));

    it("says the time budget stopped it, how much is left, and where the next run continues", () => {
        expect(prose(rendered({}))).toEqual([
            "The sweep stopped at its time budget (`sweep-minutes`) with 412 of 900 open items still to decide. " +
                "A workflow that carries `sweep-cursor` continues after #1204 on its next scheduled run.",
        ]);
    });

    it("names the request allowance when that is what stopped it", () => {
        expect(rendered({ stoppedBy: "allowance" })).toContain(
            "The sweep stopped at GitHub's request allowance with 412 of 900 open items still to decide.",
        );
    });

    it("says the next run starts again where the sweep kept no place", () => {
        expect(rendered({ resumeAfter: null })).toContain(
            "A workflow that carries `sweep-cursor` starts again at the first open item on its next scheduled run.",
        );
    });

    it("says nothing of a sweep that finished, or of a run that swept nothing", () => {
        const finished = rendered({ remaining: 0, stoppedBy: null, resumeAfter: null });
        const delivery = renderSummary(new Store(), RUN, outcomeOf());

        expect(finished).not.toContain("The sweep stopped");
        expect(delivery).not.toContain("The sweep stopped");
    });
});

describe("the stop a run ended on", () => {
    /** Every stop is named as the log line that says it, with the record or the read it was. */
    it.each([
        [
            { kind: "configRejected", detail: "documentUnparseable: not found" },
            "deliveryCompleted (configRejected)",
        ],
        [
            { kind: "modeUnsupported", detail: "active needs a write path" },
            "deliveryCompleted (modeUnsupported)",
        ],
        [
            { kind: "repositoryMismatch", detail: "expected other/place, observed o/r" },
            "deliveryCompleted (repositoryMismatch)",
        ],
        [{ kind: "deliveryAttemptFailed", detail: "GitHub answered 502" }, "deliveryAttemptFailed"],
        [{ kind: "sweepFailed", detail: "boom" }, "sweepFailed"],
        [{ kind: "sweepUnreadable", detail: "502" }, "sweepUnreadable"],
        [
            { kind: "configurationUnavailable", reason: "rejected", detail: "unknownKey: x" },
            "configurationUnavailable (rejected)",
        ],
        [
            { kind: "configurationUnavailable", reason: "unreadable", detail: "502" },
            "configurationUnavailable (unreadable)",
        ],
    ] as const)("names %j as %s, whether it left the run undecided or failed it", (stop, name) => {
        const store = new Store();
        const undecided = outcomeOf({ undecided: stop });
        const failed = outcomeOf({ failure: stop });
        const completed = prose(renderSummary(store, RUN, undecided));
        const exited = prose(renderSummary(store, RUN, failed));

        expect(completed).toHaveLength(1);
        expect(completed[0]).toContain(name);
        expect(completed[0]).toContain(stop.detail);
        expect(completed[0]).not.toContain("The run exited non-zero");
        expect(exited).toHaveLength(1);
        expect(exited[0]).toContain(`The run exited non-zero: \`${name}\``);
        expect(exited[0]).toContain(stop.detail);
        expect(annotations(undecided)).toEqual([`::warning::${name} ${stop.detail}`]);
        expect(annotations(failed)).toEqual([`::warning::${name} ${stop.detail}`]);
    });

    it("names a stop that carries no detail, in the line and the warning", () => {
        const store = new Store();
        const failed = outcomeOf({ failure: { kind: "repositoryMismatch", detail: null } });
        const undecided = outcomeOf({ undecided: { kind: "configRejected", detail: null } });

        expect(prose(renderSummary(store, RUN, failed))).toEqual([
            "The run exited non-zero: `deliveryCompleted (repositoryMismatch)`.",
        ]);
        expect(annotations(failed)).toEqual(["::warning::deliveryCompleted (repositoryMismatch)"]);
        expect(prose(renderSummary(store, RUN, undecided))).toEqual([
            expect.stringMatching(/`deliveryCompleted \(configRejected\)`\.$/),
        ]);
        expect(annotations(undecided)).toEqual(["::warning::deliveryCompleted (configRejected)"]);
    });

    it("keeps the first line of a failure's detail, leaving the stack to the log", () => {
        const detail = "Error: configuration unavailable\n    at loadConfig (action.js:1:1)";
        const outcome = outcomeOf({ failure: { kind: "deliveryAttemptFailed", detail } });
        const text = renderSummary(new Store(), RUN, outcome);

        expect(text).toContain("The run exited non-zero: `deliveryAttemptFailed`");
        expect(text).toContain("Error: configuration unavailable");
        expect(text).not.toContain("at loadConfig");
        expect(annotations(outcome)).toEqual([
            "::warning::deliveryAttemptFailed Error: configuration unavailable",
        ]);
    });
});

describe("the effect annotations", () => {
    it("logs one notice per applied effect and one warning per refused, in run order", () => {
        const effects = [
            effect({ outcome: "refused", operation: "postManagedComment", code: "writeForbidden" }),
            effect({ outcome: "already" }),
            effect(),
            effect({ outcome: "unknown", code: "postconditionUnconfirmed" }),
        ];

        expect(annotations(outcomeOf({ items: [ISSUE], effects }))).toEqual([
            "::warning::triageQueue postManagedComment issue#37 refused writeForbidden",
            "::notice::triageQueue applyMappedLabel issue#37 applied",
        ]);
    });

    it("warns of an effect cut after it changed GitHub, whatever answer stopped it", () => {
        const cut = effect({
            capability: "inactivity",
            operation: "releaseAssignment",
            outcome: "retryLater",
            detail: "releaseAssignment landed; postComment did not (writeRetryLater: weather)",
        });
        const effects = [
            { ...cut, code: "partlyApplied" },
            { ...cut, code: "writeRetryLater" },
            { ...cut, outcome: "applied", code: null, detail: null },
        ] as const;

        expect(annotations(outcomeOf({ kind: "sweep", effects }))).toEqual([
            "::warning::inactivity releaseAssignment issue#37 retryLater partlyApplied",
            "::notice::inactivity releaseAssignment issue#37 applied",
        ]);
    });

    it("escapes a message so a percent sign or a carriage return cannot end the command", () => {
        const detail = "GitHub answered 502\r100% of the time";
        const failure = { kind: "deliveryAttemptFailed", detail } as const;

        expect(annotations(outcomeOf({ modeLowered: true, failure }))).toEqual([
            `::notice::${LOWERED}`,
            "::warning::deliveryAttemptFailed GitHub answered 502%0D100%25 of the time",
        ]);
    });
});

describe("the machine-readable rows", () => {
    it("prints one line per decision row on each decided item, in the store's order", () => {
        const store = new Store();
        decide(store, ISSUE, DRY_RUN, [effect()]);

        expect(rowLines(store, REPOSITORY, outcomeOf({ items: [ISSUE] }))).toEqual([
            'sdk-automations.row {"item":{"kind":"issue","number":37},"capability":"triageQueue","verdict":"info","code":"capabilityExplained","detail":"Placed the new issue in triage."}',
            'sdk-automations.row {"item":{"kind":"issue","number":37},"capability":"triageQueue","verdict":"notice","code":"modeRecordsOnly","detail":"the mode is dry-run: recorded, not applied"}',
            'sdk-automations.row {"item":{"kind":"issue","number":37},"capability":"triageQueue","verdict":"info","code":"wouldApply","detail":"dry-run: triageQueue would applyMappedLabel"}',
            'sdk-automations.row {"item":{"kind":"issue","number":37},"capability":"triageQueue","verdict":"applied","code":null,"detail":null}',
        ]);
    });

    it("keeps a detail carrying a newline and a pipe on one line, and round-trips it", () => {
        const store = new Store();
        decide(store, ISSUE, [
            onCapability("info", "capabilityExplained", "Skipped: a | b.", "c\nd"),
        ]);
        const lines = rowLines(store, REPOSITORY, outcomeOf({ items: [ISSUE] }));

        expect(lines).toHaveLength(1);
        expect(lines[0]).not.toContain("\n");
        expect(lines[0]).toContain("|");
        expect(JSON.parse(lines[0]!.slice(`${ROW_MARKER} `.length))).toMatchObject({
            code: "capabilitySkipped",
            detail: "Skipped: a | b. (c\nd)",
        });
    });

    it("prints nothing for a run that decided no item, and an item once however often decided", () => {
        const store = new Store();
        const item = pull(7);

        expect(rowLines(store, REPOSITORY, outcomeOf({ kind: "idle" }))).toEqual([]);
        decide(store, item, [filed("prDashboard", "info", "wouldApply", "would post")]);
        expect(rowLines(store, REPOSITORY, outcomeOf({ items: [item, item] }))).toEqual([
            `${ROW_MARKER} {"item":{"kind":"pullRequest","number":7},"capability":"prDashboard","verdict":"info","code":"wouldApply","detail":"would post"}`,
        ]);
    });
});

describe("appendSummary", () => {
    it("writes nothing without a path and appends with one", () => {
        const dir = mkdtempSync(join(tmpdir(), "summary-"));
        try {
            const file = join(dir, "step-summary.md");
            writeFileSync(file, "first\n");
            appendSummary(undefined, "ignored\n");
            appendSummary("", "ignored\n");
            expect(readFileSync(file, "utf8")).toBe("first\n");
            appendSummary(file, "second\n");
            expect(readFileSync(file, "utf8")).toBe("first\nsecond\n");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
