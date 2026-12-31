/** One decision row as the Action prints it for a machine: the marker, then the row as compact JSON. */

import type { ItemRef } from "../catalogue.ts";

/** What a reader of the log greps for. */
export const ROW_MARKER = "sdk-automations.row";

/** One decision row, as its line carries it. */
export interface RowLine {
    readonly item: ItemRef;
    readonly capability: string;
    readonly verdict: string;
    readonly code: string | null;
    readonly detail: string | null;
}

/** The line one row is printed as. */
export function rowLine({ item, capability, verdict, code, detail }: RowLine): string {
    const row = { item: { kind: item.kind, number: item.number }, capability, verdict };
    return `${ROW_MARKER} ${JSON.stringify({ ...row, code, detail })}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const isTextOrNull = (value: unknown): value is string | null =>
    value === null || typeof value === "string";

/** The row in the JSON after the marker, or `null` when it is not one. */
function rowOf(json: string): RowLine | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        return null;
    }
    if (!isRecord(parsed) || !isRecord(parsed["item"])) return null;
    const { kind, number } = parsed["item"];
    const { capability, verdict, code, detail } = parsed;
    const shaped =
        (kind === "issue" || kind === "pullRequest") &&
        typeof number === "number" &&
        typeof capability === "string" &&
        typeof verdict === "string" &&
        isTextOrNull(code) &&
        isTextOrNull(detail);
    return shaped ? { item: { kind, number }, capability, verdict, code, detail } : null;
}

/** The row a line carries: `null` for a line that is no row line, `"malformed"` for one that claims to be. */
export function parseRowLine(line: string): RowLine | "malformed" | null {
    const marked = `${ROW_MARKER} `;
    if (!line.startsWith(marked)) return null;
    return rowOf(line.slice(marked.length)) ?? "malformed";
}
