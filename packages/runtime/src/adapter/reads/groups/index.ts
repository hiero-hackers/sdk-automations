/** Every fact group's sweep read, one module each; the read table is read off it (D216). */

import type { FactGroup } from "@hiero-hackers/automation-core";
import type { SweepRead } from "../items.ts";
import { assignees } from "./assignees.ts";
import { command } from "./command.ts";
import { links } from "./links.ts";
import { locked } from "./locked.ts";
import type { SweepGroup } from "./module.ts";
import { readiness } from "./readiness.ts";
import { review } from "./review.ts";
import { skills } from "./skills.ts";

export type { GroupScope, SweepGroup } from "./module.ts";

/** The only place the groups are listed here; one with no module fails to compile. */
export const SWEEP_GROUPS: { readonly [G in FactGroup]: SweepGroup<G> } = {
    locked,
    skills,
    assignees,
    links,
    review,
    readiness,
    command,
};

/** The reads each group is built from; a group is read only when every one is confirmed. */
export const GROUP_READS = Object.fromEntries(
    Object.entries(SWEEP_GROUPS).map(([group, module]) => [group, module.reads]),
) as { readonly [G in FactGroup]: readonly SweepRead[] };
