/**
 * Who the runner acts as: a person's token, or an App installation token minted from the
 * App's key the way `lab:probe` mints it. A token wins where both are set, unless GitHub refuses it.
 */

import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { field, Halt } from "../github.ts";

const API_ORIGIN = "https://api.github.com";

const API_VERSION = "2026-03-10";

const USER_AGENT = "hiero-hackers-sdk-automations-rehearsal";

/** GitHub rejects an assertion whose `iat` sits in its own future. */
const BACKDATE_SECONDS = 60;

const ASSERTION_SECONDS = 540;

/** GitHub names a token's expiry in this response header; a token that never expires sends none. */
const EXPIRY_HEADER = "github-authentication-token-expiration";

/** GitHub names a classic token's scopes in this response header. */
const SCOPES_HEADER = "x-oauth-scopes";

/** The classic scope that writes to every repository its owner can. */
const EVERY_REPOSITORY = "repo";

/** How long before its expiry a token is called out, in days. */
export const EXPIRY_NOTICE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface App {
    readonly kind: "app";
    readonly appId: string;
    readonly installationId: string;
    readonly keyPath: string;
}

export type Credentials = { readonly kind: "token"; readonly token: string } | App;

/** How GitHub answers a person's token: refused as bad credentials, or good until `expiresAt`. */
export type Standing =
    | { readonly refused: true }
    | {
          readonly refused: false;
          readonly expiresAt: Date | null;
          readonly scopes: readonly string[];
      };

const held = (env: NodeJS.ProcessEnv, name: string): string | undefined => {
    const value = env[name]?.trim();
    return value === "" ? undefined : value;
};

/** The App's three values, where the environment holds them all. */
export function appOf(env: NodeJS.ProcessEnv): App | null {
    const [appId, installationId, keyPath] = ["APP_ID", "INSTALLATION_ID", "PRIVATE_KEY_PATH"].map(
        (name) => held(env, name),
    );
    if (appId === undefined || installationId === undefined || keyPath === undefined) return null;
    return { kind: "app", appId, installationId, keyPath };
}

/** The credentials the environment holds, or the names that would complete one. */
export function credentialsOf(env: NodeJS.ProcessEnv): Credentials | string[] {
    const token = held(env, "GITHUB_TOKEN");
    if (token !== undefined) return { kind: "token", token };
    return appOf(env) ?? ["GITHUB_TOKEN, or APP_ID with INSTALLATION_ID and PRIVATE_KEY_PATH"];
}

const headersFor = (bearer: string): Record<string, string> => ({
    accept: "application/vnd.github+json",
    authorization: `Bearer ${bearer}`,
    "user-agent": USER_AGENT,
    "x-github-api-version": API_VERSION,
});

/** Asks GitHub who the token is. Only a 401 is a refusal; any other answer is the caller's to read. */
export async function standingOf(token: string, send: typeof fetch = fetch): Promise<Standing> {
    const response = await send(`${API_ORIGIN}/user`, {
        headers: headersFor(token),
        redirect: "manual",
    }).catch(() => null);
    if (response?.status === 401) return { refused: true };
    const expiry = Date.parse(response?.headers.get(EXPIRY_HEADER) ?? "");
    const scopes = (response?.headers.get(SCOPES_HEADER) ?? "")
        .split(",")
        .map((scope) => scope.trim())
        .filter((scope) => scope !== "");
    return { refused: false, expiresAt: Number.isNaN(expiry) ? null : new Date(expiry), scopes };
}

/** The line for a token that reaches past the sandbox: one a workflow's secret should never hold. */
export function reachNotice(scopes: readonly string[]): string | null {
    return scopes.includes(EVERY_REPOSITORY)
        ? `GITHUB_TOKEN is a classic token with the ${EVERY_REPOSITORY} scope: it writes to every repository its owner can, not the sandbox alone`
        : null;
}

/** The line that names a token's expiry, and whether it is close enough to call out. */
export function expiryNotice(
    expiresAt: Date | null,
    now: Date,
): { readonly text: string; readonly soon: boolean } | null {
    if (expiresAt === null) return null;
    const days = Math.floor((expiresAt.getTime() - now.getTime()) / DAY_MS);
    const day = expiresAt.toISOString().slice(0, 10);
    return {
        text: `GITHUB_TOKEN expires on ${day}, in ${String(days)} days`,
        soon: days <= EXPIRY_NOTICE_DAYS,
    };
}

const encode = (claims: object): string =>
    Buffer.from(JSON.stringify(claims)).toString("base64url");

function assertion(appId: string, keyPath: string): string {
    const issuedAt = Math.floor(Date.now() / 1000) - BACKDATE_SECONDS;
    const input = [
        encode({ alg: "RS256", typ: "JWT" }),
        encode({ iat: issuedAt, exp: issuedAt + ASSERTION_SECONDS, iss: appId }),
    ].join(".");
    try {
        const signature = createSign("RSA-SHA256")
            .update(input)
            .sign(readFileSync(keyPath, "utf8"));
        return `${input}.${signature.toString("base64url")}`;
    } catch {
        throw new Halt("PRIVATE_KEY_PATH did not sign an assertion");
    }
}

/** The token to call with: the person's own, or a fresh installation token. */
export async function tokenOf(credentials: Credentials): Promise<string> {
    if (credentials.kind === "token") return credentials.token;
    const url = `${API_ORIGIN}/app/installations/${credentials.installationId}/access_tokens`;
    const response = await fetch(url, {
        method: "POST",
        headers: headersFor(assertion(credentials.appId, credentials.keyPath)),
        redirect: "manual",
    }).catch(() => null);
    const minted = field(await response?.json().catch(() => null), "token");
    if (typeof minted !== "string" || minted.length === 0) {
        throw new Halt(`the mint answered ${String(response?.status ?? "nothing")} with no token`);
    }
    return minted;
}
