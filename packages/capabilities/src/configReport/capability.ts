/**
 * configReport — the pull request's own report on `sdk-automations.yml`, built
 * against `design.md`. The rendering is `render.ts`.
 *
 * Content at a pull request's head sha is fork-authored: a report input only.
 */

import {
    declareCapability,
    lastTouched,
    type Capability,
    type PlatformHandle,
} from "@hiero-hackers/automation-core/author";
import { renderReport } from "./render.ts";
import { CONFIG_REPORT_SETTINGS } from "./settings.ts";

export const configReportDeclaration = declareCapability({
    name: "configReport",
    triggers: [
        { kind: "event", event: "pull_request" },
        { kind: "schedule", description: "hourly recheck of every open pull request" },
    ],
    needs: ["readiness"],
    settings: CONFIG_REPORT_SETTINGS,
    resolvers: ["configAtHead", "commitAttestations"],
    intents: ["postManagedComment"],
});

export type ConfigReportDeclaration = typeof configReportDeclaration;

type Facts = Parameters<Capability<ConfigReportDeclaration>["evaluate"]>[0];

/** Its opening or its newest commit (D255); unread commits leave the opening, which only dates it earlier. */
async function touchOf(
    facts: Facts,
    platform: PlatformHandle<ConfigReportDeclaration>,
): Promise<Date> {
    const { openedAt } = facts.readiness;
    const commits = await platform.resolve("commitAttestations", { item: facts.item });
    if (commits.ok) return lastTouched(openedAt, commits.value);
    platform.explain({
        capability: configReportDeclaration.name,
        summary: "Dated the pull request from its opening: its commits could not be read.",
        detail: [`resolver reason: ${commits.reason}`, commits.detail],
    });
    return openedAt;
}

export const configReport: Capability<ConfigReportDeclaration> = {
    declaration: configReportDeclaration,

    async evaluate(facts, _config, platform) {
        // The resolver answers "touched" as well, so it is asked above that guard (D51).
        const proposed = await platform.ask("configAtHead", { item: facts.item });
        if (!proposed.touched) return [];

        return [
            platform.intent({
                operation: "postManagedComment",
                desired: {
                    kind: "summary",
                    body: renderReport(proposed.revision, proposed.result, proposed.before),
                },
                cause: "pullRequestChangesConfiguration",
                touchedAt: await touchOf(facts, platform),
                explain: {
                    summary: "Reported what this pull request's sdk-automations.yml would mean.",
                    detail: [`proposed configuration read at revision ${proposed.revision}`],
                },
            }),
        ];
    },
};
