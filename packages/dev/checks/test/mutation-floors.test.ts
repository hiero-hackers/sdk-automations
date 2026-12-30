/**
 * The mutation gate's arithmetic in `mutation-floors.ts`: each mutated file is scored under its
 * longest floor path, and a score below its floor, a file no floor names and a floor naming no file
 * each fail.
 */

import { describe, expect, it } from "vitest";
import { scored, shortfalls, type Report } from "./mutation-floors.ts";

const mutants = (...statuses: string[]) => ({ mutants: statuses.map((status) => ({ status })) });

const REPORT: Report = {
    files: {
        "src/store/ledger.ts": mutants("Killed", "Timeout", "RuntimeError", "Survived", "Ignored"),
        "src/shell/apply/apply.ts": mutants("Killed", "Killed", "Killed", "NoCoverage"),
        "src/shell/apply/operations/label.ts": mutants("Killed"),
        "src/shell/log.ts": mutants("Survived"),
        "src/index.ts": mutants("Ignored"),
    },
};

describe("a mutation report is held to its floors by path", () => {
    it("scores only measured mutants, each file under its longest path", () => {
        const floors = { "src/store/": 60, "src/shell/": 10, "src/shell/apply/": 80 };
        const { rows, unplaced } = scored(REPORT, floors);
        expect(rows.map(({ path, score }) => [path, score])).toEqual([
            ["src/store/", expect.closeTo(200 / 3)],
            ["src/shell/", 0],
            ["src/shell/apply/", 80],
        ]);
        expect(unplaced).toEqual([]);
        expect(shortfalls(REPORT, floors)).toEqual([
            "src/shell/ scores 0.00, below its floor of 10",
        ]);
    });

    it("reports a path without a floor and never fails on it", () => {
        const floors = { "src/store/": 60, "src/shell/apply/": 80, "src/shell/log.ts": null };
        expect(shortfalls(REPORT, floors)).toEqual([]);
    });

    it("fails below a floor and passes at it", () => {
        const others = { "src/shell/apply/": 80, "src/shell/log.ts": null };
        expect(shortfalls(REPORT, { "src/store/": 66, ...others })).toEqual([]);
        expect(shortfalls(REPORT, { "src/store/": 67, ...others })).toEqual([
            "src/store/ scores 66.67, below its floor of 67",
        ]);
    });

    it("fails on a mutated file no floor names", () => {
        expect(shortfalls(REPORT, { "src/store/": 60, "src/shell/apply/": 80 })).toEqual([
            "src/shell/log.ts has no floor: add a row to mutation-floors.json",
        ]);
    });

    it("fails on a floor that names no mutated file", () => {
        const floors = { "src/store/": 60, "src/shell/": null, "src/stroe/": 96 };
        expect(shortfalls(REPORT, floors)).toEqual([
            "src/stroe/ names no mutated file: fix or remove the row",
        ]);
    });

    it("reads a report keyed from another root", () => {
        const report = {
            files: { "/work/packages/runtime/src/store/ledger.ts": mutants("Killed") },
        };
        expect(scored(report, { "src/store/": 96 }).rows).toEqual([
            { path: "src/store/", floor: 96, score: 100 },
        ]);
    });
});
