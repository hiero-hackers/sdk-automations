/**
 * What a pull request changes: the file its test merge was made on against the
 * file as merged, as what starts, what changes and what stops. Pure, and no
 * markdown layout: that is `render.ts`.
 */

import type { Act, Parameter, Standing, State } from "./acts.ts";

/** One parsed file as the comparison reads it; `values` are the ones outside any capability. */
export interface Described {
    readonly standings: readonly Standing[];
    readonly values: readonly Parameter[];
}

/** One line under Starts, Changes or Stops. `written` is false where it is only rehearsed. */
export type Line =
    | { readonly kind: "state"; readonly name: string; readonly from: State; readonly to: State }
    | { readonly kind: "act"; readonly act: Act; readonly written: boolean; readonly was?: string }
    | {
          readonly kind: "value";
          readonly key: string;
          readonly from: string;
          readonly to: string;
          readonly worded: boolean;
          readonly written: boolean;
      };

export interface Difference {
    readonly starts: readonly Line[];
    readonly changes: readonly Line[];
    readonly stops: readonly Line[];
    /** A close or a release begins, or only moves to another clock. */
    readonly graver: "begins" | "moves" | null;
    /** Something would be written that is not written today. */
    readonly startsWriting: boolean;
    /** How many things the merged file does that this pull request leaves as they are. */
    readonly unchanged: number;
}

const RANK: Readonly<Record<State, number>> = { off: 0, rehearsing: 1, writing: 2 };

/** An act, and whether its capability writes it or only rehearses it. */
interface Told {
    readonly act: Act;
    readonly written: boolean;
}

/** Every act of every capability that is on, by key. One that is off does nothing. */
function told(standings: readonly Standing[]): ReadonlyMap<string, Told> {
    return new Map(
        standings
            .filter((standing) => standing.state !== "off")
            .flatMap((standing) =>
                standing.acts.map((act) => [
                    act.key,
                    { act, written: standing.state === "writing" },
                ]),
            ),
    );
}

/** A close or a release that would be written. */
const grave = (line: Line): boolean => line.kind === "act" && line.written && line.act.destructive;

/** The heaviest first, each group otherwise in the order it was found. */
const heaviestFirst = (lines: readonly Line[]): readonly Line[] => [
    ...lines.filter((line) => line.kind === "state"),
    ...lines.filter(grave),
    ...lines.filter((line) => line.kind !== "state" && !grave(line)),
];

/** The capabilities whose state moves, each as a line on the side it moved to. */
function stateLines(
    before: readonly Standing[],
    after: readonly Standing[],
): { readonly starts: Line[]; readonly stops: Line[] } {
    const gone = before.filter((was) => !after.some((now) => now.name === was.name));
    const moved = [...after, ...gone.map((was) => ({ ...was, state: "off" as const }))].map(
        (now): Line => ({
            kind: "state",
            name: now.name,
            from: before.find((was) => was.name === now.name)?.state ?? "off",
            to: now.state,
        }),
    );
    const rose = (line: Line): boolean => line.kind === "state" && RANK[line.to] > RANK[line.from];
    const fell = (line: Line): boolean => line.kind === "state" && RANK[line.to] < RANK[line.from];
    return { starts: moved.filter(rose), stops: moved.filter(fell) };
}

const UNSET = "unset";

/** The keys both sides hold at different values; `added` also counts a key only one side holds. */
function moved(
    before: readonly Parameter[],
    after: readonly Parameter[],
    written: boolean,
    added: boolean,
): readonly Line[] {
    const keys = [...new Set([...after, ...before].map((parameter) => parameter.key))];
    return keys.flatMap((key): Line[] => {
        const was = before.find((parameter) => parameter.key === key);
        const now = after.find((parameter) => parameter.key === key);
        if ((was === undefined || now === undefined) && !added) return [];
        if (was?.value === now?.value) return [];
        return [
            {
                kind: "value",
                key,
                from: was?.value ?? UNSET,
                to: now?.value ?? UNSET,
                worded: (now ?? was)?.worded === true,
                written,
            },
        ];
    });
}

/** The values that differ under a capability that is on in both files. */
function settingLines(before: readonly Standing[], after: readonly Standing[]): readonly Line[] {
    return after.flatMap((now) => {
        const was = before.find((standing) => standing.name === now.name);
        if (was === undefined || was.state === "off" || now.state === "off") return [];
        return moved(was.parameters, now.parameters, now.state === "writing", false);
    });
}

/** What the merged file starts, changes and stops, against the file it was merged onto. */
export function compare(before: Described, after: Described): Difference {
    const states = stateLines(before.standings, after.standings);
    const starts: Line[] = [...states.starts];
    const changes: Line[] = [];
    const stops: Line[] = [...states.stops];
    const earlier = told(before.standings);
    const later = told(after.standings);
    let begins = false;
    let unchanged = 0;

    for (const [key, now] of later) {
        const was = earlier.get(key);
        const line: Line = { kind: "act", ...now };
        if (was === undefined || (now.written && !was.written)) {
            starts.push(line);
        } else if (was.written && !now.written) {
            stops.push({ kind: "act", ...was });
        } else if (was.act.text !== now.act.text) {
            changes.push({ ...line, was: was.act.text });
            begins ||= grave(line) && !was.act.destructive;
        } else unchanged += 1;
    }
    for (const [key, was] of earlier) {
        if (!later.has(key)) stops.push({ kind: "act", ...was });
    }
    changes.push(
        ...settingLines(before.standings, after.standings),
        ...moved(before.values, after.values, true, true),
    );

    begins ||= starts.some(grave);
    return {
        starts: heaviestFirst(starts),
        changes: heaviestFirst(changes),
        stops: heaviestFirst(stops),
        graver: begins ? "begins" : changes.some(grave) ? "moves" : null,
        startsWriting: starts.some(
            (line) =>
                (line.kind === "state" && line.to === "writing") ||
                (line.kind === "act" && line.written),
        ),
        unchanged,
    };
}
