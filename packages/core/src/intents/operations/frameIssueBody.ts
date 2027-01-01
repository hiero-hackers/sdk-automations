/** A skill tier's header and footer, written around the author's text in an issue body. */

import type { OperationModule } from "./module.ts";

export const frameIssueBody: OperationModule<"frameIssueBody"> = {
    facts: {
        idempotencyClass: "idempotent",
        actionClassFloor: "reversibleStateChange",
        permission: "issues:write",
    },
    describeChange(subject) {
        return `write issue header and footer: ${subject.desired.tier}`;
    },
};
