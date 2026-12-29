/**
 * The token a run calls with: one someone else minted, held until GitHub rejects it.
 */

import type { FailureClass, PermissionGrant } from "@hiero-hackers/automation-core";

// ─── What an ask for a token produces ────────────────────────────────

export interface InstallationToken {
    readonly value: string;
    readonly expiresAt: Date;
    readonly grants: readonly PermissionGrant[];
}

/** A token, or the classified reason there is none. */
export type TokenOutcome =
    | { readonly ok: true; readonly token: InstallationToken }
    | { readonly ok: false; readonly failure: FailureClass };

/** Whether an injected source's outcome is safe to build a live request from. */
export function isWellFormedTokenOutcome(outcome: TokenOutcome): boolean {
    if (typeof outcome !== "object" || outcome === null || typeof outcome.ok !== "boolean") {
        return false;
    }
    if (!outcome.ok) {
        return (
            typeof outcome.failure === "object" &&
            outcome.failure !== null &&
            typeof outcome.failure.kind === "string"
        );
    }
    const token = outcome.token;
    return (
        typeof token === "object" &&
        token !== null &&
        typeof token.value === "string" &&
        token.expiresAt instanceof Date &&
        Number.isFinite(token.expiresAt.getTime()) &&
        Array.isArray(token.grants)
    );
}

// ─── Reading a token's age ───────────────────────────────────────────

/**
 * `classifyFailure`'s one local input: an expired token and a wrong key return
 * byte-identical 401 bodies.
 */
export function isPastExpiry(token: InstallationToken, now: Date): boolean {
    return now.getTime() >= token.expiresAt.getTime();
}

// ─── The source ──────────────────────────────────────────────────────

/** The token every operation asks for. */
export interface TokenSource {
    current(): Promise<TokenOutcome>;
    /** Drop a token GitHub rejected. */
    invalidate(token: InstallationToken): void;
}

export interface StaticTokenOptions {
    readonly value: string;
    readonly grants: readonly PermissionGrant[];
    readonly expiresAt: Date;
}

/** A token someone else minted; once GitHub rejects it nothing can replace it. */
export function staticTokenSource({ value, grants, expiresAt }: StaticTokenOptions): TokenSource {
    let closed = false;
    return {
        current(): Promise<TokenOutcome> {
            if (closed) return Promise.resolve({ ok: false, failure: { kind: "badCredentials" } });
            return Promise.resolve({ ok: true, token: { value, expiresAt, grants } });
        },
        invalidate(token: InstallationToken): void {
            if (token.value === value) closed = true;
        },
    };
}
