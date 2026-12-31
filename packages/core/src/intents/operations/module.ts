/** The contract one operation's module fills. */

import type { IntentCatalogue, IntentOperation, OperationFacts } from "../../catalogue.ts";

export interface ChangeSubject<K extends IntentOperation> {
    readonly capability: string;
    readonly desired: IntentCatalogue[K];
}

export interface OperationModule<K extends IntentOperation> {
    /** Idempotency class, action-class floor, permission (D62). */
    readonly facts: OperationFacts;
    /** Pinned wording: the slice parity test compares it literally. */
    describeChange(subject: ChangeSubject<K>): string;
}
