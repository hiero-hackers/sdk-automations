/**
 * The registry: every operation the platform knows, one module each.
 * A change wording is a PINNED STRING: the parity test compares
 * `describeChange`'s output literally, so rewording one is a behaviour change.
 */

import type { IntentOperation, OperationFacts } from "../../catalogue.ts";
import { applyMappedLabel } from "./applyMappedLabel.ts";
import { assign } from "./assign.ts";
import { closePullRequest } from "./closePullRequest.ts";
import { frameIssueBody } from "./frameIssueBody.ts";
import { lockIssue } from "./lockIssue.ts";
import type { OperationModule } from "./module.ts";
import { postManagedComment } from "./postManagedComment.ts";
import { releaseAssignment } from "./releaseAssignment.ts";
import { unassign } from "./unassign.ts";
import { unlockIssue } from "./unlockIssue.ts";

export type { ChangeSubject, OperationModule } from "./module.ts";

/** Every operation's module, keyed by operation. */
export const OPERATIONS: {
    readonly [K in IntentOperation]: OperationModule<K>;
} = {
    postManagedComment,
    applyMappedLabel,
    assign,
    unassign,
    releaseAssignment,
    closePullRequest,
    lockIssue,
    unlockIssue,
    frameIssueBody,
};

/** The platform's authoritative facts for every operation, read from each module. */
export const INTENT_OPERATIONS: {
    readonly [K in IntentOperation]: OperationFacts;
} = Object.fromEntries(
    Object.entries(OPERATIONS).map(([operation, module]) => [operation, module.facts]),
) as { readonly [K in IntentOperation]: OperationFacts };
