/**
 * What a parsed `sdk-automations.yml` makes each capability do: its state once
 * merged, a sentence for everything switched on, and the values beside them.
 * No comparison and no markdown layout: those are `compare.ts` and `render.ts`.
 */

import {
    describeSpec,
    effectiveMode,
    inert,
    writeDuration,
    type FieldDescription,
    type RepositoryConfig,
} from "@hiero-hackers/automation-core/author";
import { ASSIGNMENT_SETTINGS } from "../assignment/settings.ts";
import { inactivityActs } from "../inactivity/acts.ts";
import type { InactivitySettings } from "../inactivity/context.ts";
import { INACTIVITY_SETTINGS } from "../inactivity/settings.ts";
import { PR_DASHBOARD_SETTINGS } from "../prDashboard/settings.ts";
import { TRIAGE_QUEUE_SETTINGS } from "../triageQueue/settings.ts";
import { CONFIG_REPORT_SETTINGS } from "./settings.ts";

type Fields = Readonly<Record<string, FieldDescription>>;
type Settings = Readonly<Record<string, unknown>>;

/** Each shipped capability's field descriptions: the sentences, and which values are clocks. */
export const DESCRIBED: Readonly<Record<string, Fields>> = {
    triageQueue: describeSpec(TRIAGE_QUEUE_SETTINGS),
    prDashboard: describeSpec(PR_DASHBOARD_SETTINGS),
    configReport: describeSpec(CONFIG_REPORT_SETTINGS),
    inactivity: describeSpec(INACTIVITY_SETTINGS),
    assignment: describeSpec(ASSIGNMENT_SETTINGS),
};

/** One thing a capability does, as a sentence and the key that switches it on. */
export interface Act {
    readonly key: string;
    readonly text: string;
    /** It closes a pull request or releases an assignment on a clock. */
    readonly destructive: boolean;
}

/** A number, list or clock beside the sentences; `worded` is prose, shown as changed and never quoted. */
export interface Parameter {
    readonly key: string;
    readonly value: string;
    readonly worded: boolean;
}

export type State = "writing" | "rehearsing" | "off";

/** One capability the file writes a block for: its state once merged, and what it does while on. */
export interface Standing {
    readonly name: string;
    readonly state: State;
    readonly why: string;
    readonly acts: readonly Act[];
    readonly parameters: readonly Parameter[];
    /** Blocks beneath it that hold keys and no `enabled`, so they are off (D285). */
    readonly lacking: readonly string[];
}

/**
 * The capabilities that word their own blocks. One that closes or releases on a clock must:
 * its sentence depends on the level and both clocks, which no setting's own sentence says.
 */
export const OWN_WORDS: Readonly<Record<string, (settings: Settings) => readonly Act[]>> = {
    // Sound for what the parser resolved against inactivity's spec, the only source of a block.
    inactivity: (settings) => inactivityActs(settings as unknown as InactivitySettings),
};

function isGroup(value: unknown): value is Settings {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A setting's sentence up to its first aside: the part that says what it does. */
const firstClause = (doc: string): string => doc.split(/ — |; /)[0] ?? doc;

/** One value as the file would write it; a written absence is `unset`. */
function written(field: FieldDescription, value: unknown): string {
    if (field.kind === "duration" && typeof value === "number") return writeDuration(value);
    if (Array.isArray(value)) {
        const entries = (value as readonly unknown[]).map((entry) => inert(String(entry)));
        return entries.length === 0 ? "none" : entries.join(", ");
    }
    return value === null || value === undefined ? "unset" : inert(String(value));
}

/** What one walk gathers, level by level. */
interface Gathered {
    readonly acts: Act[];
    readonly parameters: Parameter[];
    readonly lacking: string[];
}

/**
 * One level of a resolved block read against its descriptions. A flag that is on and a block
 * that is enabled are sentences; every other value is a parameter. `ownWords` leaves the
 * blocks' sentences and the clocks to the capability, whose own sentences carry them.
 */
function gather(
    settings: Settings,
    fields: Fields,
    path: string,
    ownWords: boolean,
    into: Gathered,
): void {
    for (const [name, field] of Object.entries(fields)) {
        const key = `${path}.${name}`;
        const value = settings[name];
        const sentence = { key, text: firstClause(field.doc ?? name), destructive: false };

        if (field.kind === "flag") {
            if (value === true) into.acts.push(sentence);
        } else if (field.kind === "block") {
            if (!isGroup(value)) continue;
            if (value["lacksEnabled"] === true) into.lacking.push(key);
            if (value["enabled"] !== true) continue;
            if (!ownWords) into.acts.push(sentence);
            gather(value, field.fields ?? {}, key, ownWords, into);
        } else if (field.kind === "section") {
            if (isGroup(value)) gather(value, field.fields ?? {}, key, ownWords, into);
        } else if (!(ownWords && field.kind === "duration")) {
            into.parameters.push({
                key,
                value: written(field, value),
                worded: field.kind === "text" || field.kind === "texts",
            });
        }
    }
}

/** Whether a capability writes, rehearses or is off once this file merges, and the reason. */
function stateOf(config: RepositoryConfig, name: string): Pick<Standing, "state" | "why"> {
    const block = config.capabilities[name];
    if (block?.enabled !== true) {
        return {
            state: "off",
            why: block?.lacksEnabled ? "written without `enabled: true`" : "`enabled: false`",
        };
    }
    const { mode, source } = effectiveMode(config, name);
    if (mode === "disabled") return { state: "off", why: "the file's mode is `disabled`" };
    return {
        state: mode === "active" ? "writing" : "rehearsing",
        why: `\`${mode}\`, ${source === "stated" ? "on its own block" : "from the file"}`,
    };
}

/** The values the file states outside any capability: `since`, each mapping, each principal. */
export function fileValues(config: RepositoryConfig): readonly Parameter[] {
    const mapped = Object.entries(config.mappings).flatMap(([family, spellings]) =>
        Object.entries(spellings as Readonly<Record<string, string>>).map(
            ([meaning, spelling]) => [`mappings.${family}.${meaning}`, spelling] as const,
        ),
    );
    const principals = Object.entries(config.principals).map(
        ([name, handle]) => [`principals.${name}`, handle] as const,
    );
    const stated = [
        ...(config.since === undefined ? [] : [["since", config.since] as const]),
        ...mapped,
        ...principals,
    ];
    return stated.map(([key, value]) => ({ key: inert(key), value: inert(value), worded: false }));
}

/** Every capability the file writes a block for, in the file's order. One that is off does nothing. */
export function standings(config: RepositoryConfig): readonly Standing[] {
    return Object.entries(config.capabilities).map(([name, block]) => {
        const stood = { name, ...stateOf(config, name) };
        const fields = DESCRIBED[name];
        if (!block.enabled || fields === undefined) {
            return { ...stood, acts: [], parameters: [], lacking: [] };
        }
        const own = OWN_WORDS[name];
        const gathered: Gathered = { acts: [], parameters: [], lacking: [] };
        gather(block.settings, fields, name, own !== undefined, gathered);
        const worded = (own?.(block.settings) ?? []).map((act) => ({
            ...act,
            key: `${name}.${act.key}`,
        }));
        return { ...stood, ...gathered, acts: [...worded, ...gathered.acts] };
    });
}
