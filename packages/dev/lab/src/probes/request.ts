/**
 * The one request a shape record sends: its URL and, for a query, its POST body, with the
 * sandbox's and the fixture's values in place of each `{…}`. Nothing is sent here.
 */

import type { WireRead } from "./reads.ts";

/** The sandbox a probe reads. */
export interface Sandbox {
    readonly owner: string;
    readonly repo: string;
}

/** What the fixture check resolved: the values a request template may name. */
export interface Resolved {
    readonly number?: number;
    readonly login?: string;
    readonly ref?: string;
}

/** A template with every value in it, or `null` when the fixture holds none for a `{…}` it names. */
function filled(
    template: string,
    sandbox: Sandbox,
    held: Resolved,
    spelled: (value: string) => string,
): string | null {
    const text = template
        .replaceAll("{o}", spelled(sandbox.owner))
        .replaceAll("{r}", spelled(sandbox.repo))
        .replaceAll("{n}", held.number === undefined ? "{n}" : String(held.number))
        .replaceAll("{login}", held.login === undefined ? "{login}" : spelled(held.login))
        .replaceAll("{ref}", held.ref === undefined ? "{ref}" : spelled(held.ref));
    return /\{[a-z]+\}/.test(text) ? null : text;
}

/** The record's path under `origin`, or `null` when a value is missing. */
export function urlOf(
    read: WireRead,
    origin: string,
    sandbox: Sandbox,
    held: Resolved,
): string | null {
    const path = filled(read.request.path, sandbox, held, encodeURIComponent);
    return path === null ? null : `${origin}${path}`;
}

/** What a variable with no template of its own is filled with; an item number is the default. */
function variableValue(name: string, sandbox: Sandbox, held: Resolved): unknown {
    if (name === "owner") return sandbox.owner;
    if (name === "repo") return sandbox.repo;
    if (name === "after") return null;
    return held.number ?? 0;
}

/**
 * The POST body for a record whose request carries a query, or `null` when a value is missing.
 * The operation name and the variables are read OFF the query, so a second operation needs no arm here.
 */
export function graphqlBody(read: WireRead, sandbox: Sandbox, held: Resolved): string | null {
    const query = read.request.body ?? "";
    const templates = read.request.variables ?? {};
    const variables: Record<string, unknown> = {};
    for (const declared of query.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)\s*:/g)) {
        const name = declared[1]!;
        const template = templates[name];
        const value =
            template === undefined
                ? variableValue(name, sandbox, held)
                : filled(template, sandbox, held, (text) => text);
        if (value === null && template !== undefined) return null;
        variables[name] = value;
    }
    return JSON.stringify({
        operationName: /^\s*query\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(query)?.[1] ?? "",
        query,
        variables,
    });
}
