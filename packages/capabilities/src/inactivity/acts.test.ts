/**
 * The sentences inactivity gives the configuration report: one a level that
 * acts, and a second where that level releases.
 */

import { describe, expect, it } from "vitest";
import { parseConfig } from "@hiero-hackers/automation-core";
import { inactivityActs } from "./acts.ts";
import { inactivityDeclaration } from "./capability.ts";
import type { InactivitySettings } from "./context.ts";

/** inactivity's block as the parser resolves it, so every clock is the one a run would read. */
function resolved(block: Readonly<Record<string, unknown>>): InactivitySettings {
    const result = parseConfig(
        { capabilities: { inactivity: { enabled: true, ...block } } },
        { revision: "rev-test", knownCapabilities: [inactivityDeclaration] },
    );
    if (!result.ok) throw new Error(result.errors.map((error) => error.message).join("; "));
    return result.config.capabilities["inactivity"]?.settings as unknown as InactivitySettings;
}

const reaping = { enabled: true, reap: { enabled: true } };

describe("inactivityActs", () => {
    it("says nothing where no level acts", () => {
        expect(inactivityActs(resolved({ remindAfter: "7d" }))).toEqual([]);
        // The ladder is on and no state is: a pull request outside every state is left alone.
        expect(inactivityActs(resolved({ pullRequests: { enabled: true } }))).toEqual([]);
    });

    it("words a level that only reminds as one sentence, and never as destructive", () => {
        expect(inactivityActs(resolved({ issues: { enabled: true, remindAfter: "3d" } }))).toEqual([
            {
                key: "issues",
                text: "Remind the assignee of an issue with no open pull request, idle for 3 days",
                destructive: false,
            },
        ]);
    });

    it("adds a release with both clocks, under the key that consents to it", () => {
        const [, release] = inactivityActs(resolved({ remindAfter: "14d", issues: reaping }));

        expect(release).toEqual({
            key: "issues.reap",
            text: "**Unassign** the assignee of an issue with no open pull request, idle for 60 days, after a reminder at 14 days",
            destructive: true,
        });
    });

    it("words each pull-request state it is on for, in the order the states govern", () => {
        const acts = inactivityActs(
            resolved({
                issues: { enabled: true },
                pullRequests: {
                    enabled: true,
                    reapWhen: {
                        draft: { ...reaping, remindAfter: "30d" },
                        changesRequested: reaping,
                        needsRevision: { enabled: true, remindAfter: "36h" },
                    },
                },
            }),
        );

        expect(acts.map(({ key, text }) => [key, text])).toEqual([
            ["issues", expect.stringMatching(/^Remind the assignee of an issue/)],
            [
                "pullRequests.reapWhen.changesRequested",
                "Remind the author of a pull request with changes requested idle for 30 days",
            ],
            [
                "pullRequests.reapWhen.changesRequested.reap",
                "**Close** a pull request with changes requested idle for 60 days, after a reminder at 30 days",
            ],
            [
                "pullRequests.reapWhen.needsRevision",
                "Remind the author of a pull request labelled as needing revision idle for 36 hours",
            ],
            [
                "pullRequests.reapWhen.draft",
                "Remind the author of a draft pull request idle for 30 days",
            ],
            [
                "pullRequests.reapWhen.draft.reap",
                "**Close** a draft pull request idle for 60 days, after a reminder at 30 days",
            ],
        ]);
        expect(acts.filter(({ destructive }) => destructive).map(({ key }) => key)).toEqual([
            "pullRequests.reapWhen.changesRequested.reap",
            "pullRequests.reapWhen.draft.reap",
        ]);
    });
});
