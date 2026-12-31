/** A configuration file whose capability blocks state a mode of their own. */

import { CONFIGS } from "@hiero-hackers/automation-testkit";

/** Each named capability's block, stating the mode given, or inheriting the file's when null. */
export const configOf = (
    mode: string,
    blocks: Readonly<Record<string, string | null>>,
): string => `schemaVersion: 2
mode: ${mode}
capabilities:
${Object.entries(blocks)
    .map(([name, stated]) =>
        (CONFIGS[name] ?? "").replace(
            /^( {2}\w+:\n)/,
            stated === null ? "$1" : `$1    mode: ${stated}\n`,
        ),
    )
    .join("")}mappings:
  labels:
    awaitingTriage: "status: triage"
  commands:
    assign: /assign
    unassign: /unassign
    working: /working
`;
