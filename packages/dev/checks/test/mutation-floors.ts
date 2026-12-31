/**
 * The mutation gate: one Stryker JSON report held to its package's `mutation-floors.json`, a score
 * floor per source path. Stryker's own `break` is off, so this step alone fails the job.
 */

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

/** A source path prefix and the score it must keep; `null` is reported and never gated. */
export type Floors = Readonly<Record<string, number | null>>;

export interface Report {
    readonly files?: Readonly<
        Record<string, { readonly mutants?: readonly { readonly status?: string }[] }>
    >;
}

export interface Row {
    readonly path: string;
    readonly floor: number | null;
    /** `null` when no measured mutant sits under the path. */
    readonly score: number | null;
}

const DETECTED = new Set(["Killed", "Timeout"]);
const UNDETECTED = new Set(["Survived", "NoCoverage"]);

/** The file's path from `src/` on, whatever root the report names it under. */
function sourcePath(file: string): string {
    const normalized = file.replaceAll("\\", "/");
    const at = normalized.lastIndexOf("/src/");
    return at === -1 ? normalized : normalized.slice(at + 1);
}

/** The row a file is scored under: the longest prefix that holds it. */
function rowOf(file: string, floors: Floors): string | null {
    const holding = Object.keys(floors).filter((path) => file.startsWith(path));
    return holding.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Each floor's score, and the mutated files no floor names. */
export function scored(report: Report, floors: Floors): { rows: Row[]; unplaced: string[] } {
    const counts = new Map(Object.keys(floors).map((path) => [path, { detected: 0, measured: 0 }]));
    const unplaced: string[] = [];
    for (const [file, result] of Object.entries(report.files ?? {})) {
        const statuses = (result.mutants ?? []).map(({ status }) => status ?? "");
        const detected = statuses.filter((status) => DETECTED.has(status)).length;
        const measured = detected + statuses.filter((status) => UNDETECTED.has(status)).length;
        if (measured === 0) continue;
        const count = counts.get(rowOf(sourcePath(file), floors) ?? "");
        if (count === undefined) {
            unplaced.push(sourcePath(file));
            continue;
        }
        count.detected += detected;
        count.measured += measured;
    }
    const rows = [...counts].map(([path, { detected, measured }]) => ({
        path,
        floor: floors[path] ?? null,
        score: measured === 0 ? null : (detected / measured) * 100,
    }));
    return { rows, unplaced: unplaced.sort() };
}

/** What fails the gate, one line each; empty when every floor holds. */
export function shortfalls(report: Report, floors: Floors): string[] {
    const { rows, unplaced } = scored(report, floors);
    return [
        ...rows
            .filter(({ score }) => score === null)
            .map(({ path }) => `${path} names no mutated file: fix or remove the row`),
        ...rows
            .filter(({ floor, score }) => floor !== null && score !== null && score < floor)
            .map(
                ({ path, floor, score }) =>
                    `${path} scores ${(score ?? 0).toFixed(2)}, below its floor of ${String(floor)}`,
            ),
        ...unplaced.map((file) => `${file} has no floor: add a row to mutation-floors.json`),
    ];
}

function table(rows: readonly Row[]): string {
    return rows
        .map(({ path, floor, score }) =>
            [
                path.padEnd(28),
                (score?.toFixed(2) ?? "none").padStart(6),
                floor === null ? "reported only" : `floor ${String(floor)}`,
            ].join("  "),
        )
        .join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [reportPath, floorsPath] = process.argv.slice(2);
    if (!reportPath || !floorsPath) process.exit(2);
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as Report;
    const floors = JSON.parse(readFileSync(floorsPath, "utf8")) as Floors;
    console.log(table(scored(report, floors).rows));
    const failed = shortfalls(report, floors);
    for (const line of failed) console.error(line);
    process.exit(failed.length === 0 ? 0 : 1);
}
