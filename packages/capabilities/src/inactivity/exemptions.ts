/**
 * The exemptions a repository chose, recorded only where one held back a
 * reminder or a release, so the run counts the work they hide (D252).
 */

import type { PlatformHandle } from "@hiero-hackers/automation-core/author";
import type { InactivityDeclaration } from "./declaration.ts";
import { reaps, type Ladder } from "./ladder.ts";

type Platform = PlatformHandle<InactivityDeclaration>;

/** The author-side rules a pull request can be exempt under. */
export type AuthorExemption = "exemptMaintainers" | "exemptBots";

/** The configured consequence. Only the platform knows whether a warning has run its course. */
export function heldBack(ladder: Ladder, action: "release" | "closure"): string {
    return reaps(ladder) ? `reminder and possible ${action} after grace` : "reminder only";
}

export function exemptedAsBlocked(platform: Platform, ...detail: string[]): void {
    platform.exempt("Exempt under exemptBlocked: the item carries the blocked meaning.", ...detail);
}

export function exemptedAssignee(platform: Platform, login: string, ...detail: string[]): void {
    platform.exempt(`Exempt under exemptMaintainers: ${login} is listed.`, ...detail);
}

export function exemptedAuthor(
    platform: Platform,
    rule: AuthorExemption,
    author: string,
    ...detail: string[]
): void {
    const who = rule === "exemptBots" ? "a bot" : "a listed maintainer";
    platform.exempt(
        `Exempt under ${rule}: ${author}, ${who}, opened this pull request.`,
        ...detail,
    );
}
