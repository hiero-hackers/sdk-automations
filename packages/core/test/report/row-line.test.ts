/** The row line: what the Action prints for one decision row, and what a reader of the log gets back. */

import { describe, expect, it } from "vitest";
import { parseRowLine, ROW_MARKER, rowLine, type RowLine } from "../../src/report/index.ts";

const ROW: RowLine = {
    item: { kind: "issue", number: 37 },
    capability: "triageQueue",
    verdict: "info",
    code: "wouldApply",
    detail: "dry-run: triageQueue would applyMappedLabel",
};

/** The JSON of `ROW` with one field replaced, behind the marker. */
const lineWith = (over: Record<string, unknown>): string =>
    `${ROW_MARKER} ${JSON.stringify({ ...ROW, ...over })}`;

describe("the row line", () => {
    it("prints the marker, then the row as compact JSON in a fixed key order", () => {
        expect(rowLine(ROW)).toBe(
            'sdk-automations.row {"item":{"kind":"issue","number":37},"capability":"triageQueue","verdict":"info","code":"wouldApply","detail":"dry-run: triageQueue would applyMappedLabel"}',
        );
    });

    it("prints only the kind and number of an item that carries more", () => {
        const item = { kind: "pullRequest", number: 7, title: "kept out" } as RowLine["item"];

        expect(rowLine({ ...ROW, item })).toContain('"item":{"kind":"pullRequest","number":7},');
    });

    it.each([
        ["a row", ROW],
        ["a row with no code and no detail", { ...ROW, code: null, detail: null }],
        ["a pull request", { ...ROW, item: { kind: "pullRequest", number: 7 } }],
        ["a detail holding a newline, a pipe and a quote", { ...ROW, detail: 'a\nb | "c"' }],
    ] as const)("reads back %s as it was printed, on one line", (_name, row) => {
        const line = rowLine(row);

        expect(line).not.toContain("\n");
        expect(parseRowLine(line)).toEqual(row);
    });

    it.each([
        ["an ordinary log line", "engine commit: 0123456789abcdef0123456789abcdef01234567"],
        ["the marker with nothing after it", ROW_MARKER],
        ["the marker inside a longer word", `${ROW_MARKER}s {}`],
        ["the marker later in the line", `x ${rowLine(ROW)}`],
    ])("reads %s as no row line", (_name, line) => {
        expect(parseRowLine(line)).toBeNull();
    });

    it.each([
        ["text that is not JSON", `${ROW_MARKER} not json`],
        ["a JSON value that is no object", `${ROW_MARKER} [1]`],
        ["null", `${ROW_MARKER} null`],
        ["a bare number", `${ROW_MARKER} 5`],
        ["a row with no item", lineWith({ item: undefined })],
        ["an item that is no object", lineWith({ item: "issue#37" })],
        ["an item that is a list", lineWith({ item: [] })],
        ["an item of an unknown kind", lineWith({ item: { kind: "discussion", number: 37 } })],
        ["an item with no number", lineWith({ item: { kind: "issue" } })],
        ["an item whose number is text", lineWith({ item: { kind: "issue", number: "37" } })],
        ["a capability that is no text", lineWith({ capability: 1 })],
        ["a verdict that is no text", lineWith({ verdict: null })],
        ["a code that is neither text nor null", lineWith({ code: 404 })],
        ["a missing code", lineWith({ code: undefined })],
        ["a detail that is neither text nor null", lineWith({ detail: {} })],
        ["a missing detail", lineWith({ detail: undefined })],
    ])("reads a line that claims to be a row and holds %s as malformed", (_name, line) => {
        expect(parseRowLine(line)).toBe("malformed");
    });

    it("drops what a row line carries beyond the row", () => {
        expect(parseRowLine(lineWith({ extra: true }))).toEqual(ROW);
    });
});
