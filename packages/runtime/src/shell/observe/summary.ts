/**
 * The run's job summary: what one Action run decided, item by item, as markdown, with the
 * workflow commands that surface an effect, a failure or a lowered mode on the run page, and
 * one machine-readable line per decision row for a reader of the log.
 */

import { appendFileSync } from "node:fs";
import type { ItemRef, RepositoryRef } from "@hiero-hackers/automation-core";
import type { RunOutcome } from "../compose/action/run.js";
import { EXEMPTED } from "../decide/decisions.js";
import type { EffectOutcome, EffectOutcomeName } from "../effects.js";
import type { ShellEvent } from "../log.js";
import { standing } from "./explain.js";
import type { Store } from "../../store/index.js";

/** What names the run in its heading. */
export interface SummaryRun {
    readonly repository: RepositoryRef;
    readonly eventName: string;
    readonly runUrl: string | null;
}

const LOWERED =
    "The configuration asked for `active`; it was decided as `dry-run` because the workflow did not arm writes.";
const ABSENT =
    "No `sdk-automations.yml` at the default branch: nothing is enabled, so nothing was decided.";

/** One table cell: backslashes first, then the pipe, so no input can close the cell. */
const cell = (value: string | number | null): string =>
    value === null || value === ""
        ? "-"
        : String(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\s+/g, " ");

const row = (cells: readonly (string | number | null)[]): string =>
    `| ${cells.map(cell).join(" | ")} |`;

const table = (head: readonly string[], rows: readonly string[]): string[] => [
    row(head),
    row(head.map(() => "---")),
    ...rows,
    "",
];

const spelled = (item: ItemRef): string => `${item.kind}#${String(item.number)}`;

/** The items once each, in the order they were decided. */
function distinct(items: readonly ItemRef[]): ItemRef[] {
    const seen = new Set<string>();
    return items.filter((item) => !seen.has(spelled(item)) && seen.add(spelled(item)));
}

/** The events that made the run exit non-zero. */
function failures(events: readonly ShellEvent[]): ShellEvent[] {
    return events.filter(
        (event) =>
            event.event === "deliveryAttemptFailed" ||
            event.event === "deliveryDeadLettered" ||
            event.event === "sweepFailed" ||
            (event.event === "configurationUnavailable" && event.reason === "unreadable") ||
            (event.event === "deliveryCompleted" && event.kind === "repositoryMismatch"),
    );
}

/** Nothing was decided and the configuration, the mode, or an unreadable open-item list said why. */
function undecided(events: readonly ShellEvent[]): ShellEvent[] {
    return events.filter(
        (event) =>
            (event.event === "deliveryCompleted" &&
                event.kind !== "decision" &&
                event.kind !== "repositoryMismatch") ||
            (event.event === "configurationUnavailable" && event.reason === "rejected") ||
            event.event === "sweepUnreadable",
    );
}

/** The first line of a failure's detail: the log keeps the stack, the run page keeps the sentence. */
const detailOf = (event: ShellEvent): string =>
    "detail" in event && typeof event.detail === "string"
        ? (event.detail.split("\n")[0] ?? "")
        : "";

const named = (event: ShellEvent): string =>
    event.event === "deliveryCompleted" || event.event === "configurationUnavailable"
        ? `${event.event} (${event.event === "deliveryCompleted" ? event.kind : event.reason})`
        : event.event;

/** Every exemption the run's items recorded, in one table, so work a rule held back is counted (D252). */
function exemptionSection(
    store: Store,
    repository: RepositoryRef,
    items: readonly ItemRef[],
): string[] {
    const rows = items.flatMap((item) =>
        store.ledger
            .decisionsOn(repository, item)
            .filter(({ code }) => code === EXEMPTED)
            .map(({ capability, detail }) => row([spelled(item), capability, detail])),
    );
    if (rows.length === 0) return [];
    return ["### Left alone by an exemption", "", ...table(["item", "capability", "rule"], rows)];
}

/** One item's heading and tables, or nothing when no decision and no effect names it. */
function itemSection(store: Store, repository: RepositoryRef, item: ItemRef): string[] {
    const decisions = store.ledger.decisionsOn(repository, item);
    const effects = store.ledger.effectsOn(repository, item);
    if (decisions.length === 0 && effects.length === 0) return [];
    return [
        `### ${spelled(item)}`,
        "",
        ...table(
            ["capability", "verdict", "code", "detail"],
            decisions.map(({ capability, verdict, code, detail }) =>
                row([capability, verdict, code, detail]),
            ),
        ),
        ...table(
            ["effect", "stands"],
            effects.map((effectId) => row([effectId, standing(store, effectId)])),
        ),
    ];
}

/** The verdict code a decision carries when the file's `since` held an older item back. */
const HELD_BACK = "beforeSince";

/** Per capability, how many distinct items `since` left alone this run. Nothing when none. */
function leftAlone(store: Store, repository: RepositoryRef, items: readonly ItemRef[]): string[] {
    const held = new Map<string, Set<string>>();
    for (const item of items) {
        for (const { capability, code } of store.ledger.decisionsOn(repository, item)) {
            if (code !== HELD_BACK) continue;
            const seen = held.get(capability) ?? new Set<string>();
            held.set(capability, seen.add(spelled(item)));
        }
    }
    if (held.size === 0) return [];
    return [
        ...[...held]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([capability, seen]) => {
                const count = seen.size;
                return `- \`${capability}\`: ${String(count)} older ${count === 1 ? "item" : "items"} left alone (before \`since\`)`;
            }),
        "",
    ];
}

export function renderSummary(store: Store, run: SummaryRun, outcome: RunOutcome): string {
    const { owner, repo } = run.repository;
    const link = run.runUrl === null ? "" : ` ([run](${run.runUrl}))`;
    const lines = [`## ${owner}/${repo}: ${run.eventName} (${outcome.kind})${link}`, ""];
    if (outcome.modeLowered) lines.push(LOWERED, "");
    if (outcome.configAbsent) lines.push(ABSENT, "");
    const items = distinct(outcome.items);
    const sections = items.map((item) => itemSection(store, run.repository, item));
    const silent = sections.filter((section) => section.length === 0).length;
    lines.push(...leftAlone(store, run.repository, distinct(outcome.items)));
    lines.push(...sections.flat());
    lines.push(...exemptionSection(store, run.repository, items));
    if (silent > 0) lines.push(`Items decided with no rows: ${String(silent)}.`, "");
    for (const event of undecided(outcome.events)) {
        const detail = detailOf(event);
        lines.push(`No decision: \`${named(event)}\`${detail === "" ? "" : `, ${detail}`}.`, "");
    }
    const [cause] = failures(outcome.events);
    if (outcome.exitCode !== 0 && cause !== undefined) {
        const detail = detailOf(cause);
        lines.push(
            `The run exited non-zero: \`${named(cause)}\`${detail === "" ? "" : `, ${detail}`}.`,
        );
    }
    return `${lines.join("\n")}\n`;
}

/** A workflow command: `%`, CR and LF are the three characters the runner decodes in a message. */
const command = (level: "notice" | "warning", message: string): string =>
    `::${level}::${message.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`;

/** The outcomes worth a line in the log, and how loud each is. */
const LEVEL: Partial<Record<EffectOutcomeName, "notice" | "warning">> = {
    applied: "notice",
    refused: "warning",
};

const effectLine = (effect: EffectOutcome): string =>
    `${effect.capability} ${effect.operation} ${spelled(effect.item)} ${effect.outcome}` +
    (effect.code === null ? "" : ` ${effect.code}`);

/** One command per applied or refused effect, per failure and per reason nothing was decided; one for a lowered mode or an absent file. */
export function annotations(outcome: RunOutcome): string[] {
    const detail = (event: ShellEvent): string =>
        detailOf(event) === "" ? "" : ` ${detailOf(event)}`;
    return [
        ...(outcome.modeLowered ? [command("notice", LOWERED)] : []),
        ...(outcome.configAbsent ? [command("warning", ABSENT)] : []),
        ...outcome.effects.flatMap((effect) => {
            const level = LEVEL[effect.outcome];
            return level === undefined ? [] : [command(level, effectLine(effect))];
        }),
        ...[...undecided(outcome.events), ...failures(outcome.events)].map((event) =>
            command("warning", `${named(event)}${detail(event)}`),
        ),
    ];
}

/** What a reader of the log greps for; the compact JSON after it is one decision row. */
export const ROW_MARKER = "sdk-automations.row";

/** One line per decision row on every item the run decided, in the order the store holds them. */
export function rowLines(store: Store, repository: RepositoryRef, outcome: RunOutcome): string[] {
    return distinct(outcome.items).flatMap((item) =>
        store.ledger.decisionsOn(repository, item).map(({ capability, verdict, code, detail }) => {
            const row = { item: { kind: item.kind, number: item.number }, capability, verdict };
            return `${ROW_MARKER} ${JSON.stringify({ ...row, code, detail })}`;
        }),
    );
}

/** Appends to the step summary file when the runner names one. */
export function appendSummary(path: string | undefined, text: string): void {
    if (path === undefined || path === "") return;
    appendFileSync(path, text);
}
