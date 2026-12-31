/** What prDashboard is woken for, reads, asks and may do — the declaration alone, so `rows.ts` and `capability.ts` share it without a cycle. */

import { declareCapability, type PlatformHandle } from "@hiero-hackers/automation-core/author";
import { PR_DASHBOARD_SETTINGS } from "./settings.ts";
import { VERDICT_POSITIONS } from "./verdict.ts";

export const prDashboardDeclaration = declareCapability({
    name: "prDashboard",
    triggers: [
        { kind: "event", event: "pull_request" },
        { kind: "schedule", description: "hourly recheck of every open pull request" },
    ],
    needs: ["readiness"],
    settings: PR_DASHBOARD_SETTINGS,
    labels: VERDICT_POSITIONS,
    resolvers: [
        "isAutomationActor",
        "linkedIssues",
        "commitAttestations",
        "mergeability",
        "assigneesOf",
        "changesRequested",
        "reviewActivity",
        "completedAssignments",
        "contributionCounts",
    ],
    intents: ["postManagedComment", "applyMappedLabel"],
});

export type PrDashboardDeclaration = typeof prDashboardDeclaration;

export type Platform = PlatformHandle<PrDashboardDeclaration>;
