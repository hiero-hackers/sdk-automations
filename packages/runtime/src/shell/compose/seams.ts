/** Everything one repository is read, decided and written through: types only (D169). */

import type { ConfigSource, ReadBack, WriteVerbs } from "@hiero-hackers/automation-core";
import type { EffectExternalsSource } from "../apply/apply.js";
import type { ExternalsForDelivery } from "../decide/externals.js";
import type { SweepFactsSource } from "../sweep/sweep.js";

/** The three seams `createApplier` cannot build for itself, per repository. */
export interface WritePath {
    readonly writer: WriteVerbs;
    readonly reader: ReadBack;
    readonly externals: EffectExternalsSource;
}

export interface RepositorySeams {
    readonly configSource: ConfigSource;
    readonly externals: ExternalsForDelivery;
    /** `null` when the run did not arm writes. */
    readonly writePath: WritePath | null;
    readonly facts: SweepFactsSource;
    /** The item as GitHub holds it now, read as the run's own identity. */
    readonly reader: ReadBack;
}
