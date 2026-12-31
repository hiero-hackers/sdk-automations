/**
 * The registry: every capability this package ships, in production order.
 * Registering one is an import below plus one entry in `CAPABILITIES`.
 */

import { toEngine, type EngineCapability } from "@hiero-hackers/automation-core";
import { triageQueue } from "./triageQueue/capability.ts";
import { prDashboard } from "./prDashboard/capability.ts";
import { inactivity } from "./inactivity/capability.ts";
import { configReport } from "./configReport/capability.ts";
import { assignment } from "./assignment/capability.ts";

export {
    triageQueue,
    triageQueueDeclaration,
    type TriageQueueDeclaration,
} from "./triageQueue/capability.ts";
export {
    prDashboard,
    prDashboardDeclaration,
    type PrDashboardDeclaration,
} from "./prDashboard/capability.ts";
export {
    inactivity,
    inactivityDeclaration,
    type InactivityDeclaration,
} from "./inactivity/capability.ts";
export {
    configReport,
    configReportDeclaration,
    type ConfigReportDeclaration,
} from "./configReport/capability.ts";
export {
    assignment,
    assignmentDeclaration,
    type AssignmentDeclaration,
} from "./assignment/capability.ts";

/** Order is the production composition: a reordering is a behaviour change. */
export const CAPABILITIES: readonly EngineCapability[] = [
    toEngine(triageQueue),
    toEngine(prDashboard),
    toEngine(inactivity),
    toEngine(configReport),
    toEngine(assignment),
];
