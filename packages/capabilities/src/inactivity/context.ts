/** What a ladder is handed: it closes over nothing the record does not carry. */

import type {
    CapabilityView,
    PlatformHandle,
    SettingsOf,
} from "@hiero-hackers/automation-core/author";
import type { InactivityDeclaration } from "./declaration.ts";
import type { INACTIVITY_SETTINGS } from "./settings.ts";

/** Everything this repository asked inactivity for, read and defaulted. */
export type InactivitySettings = SettingsOf<typeof INACTIVITY_SETTINGS>;

/** Everything a ladder judges with, so nothing is captured from `evaluate`. */
export interface LadderContext {
    readonly settings: InactivitySettings;
    /** When the record was read. Not always the occasion an intent is dated at. */
    readonly observedAt: Date;
    /** The file's `since`: no idle clock starts before it (D255). */
    readonly since: Date | null;
    /** Whether this repository maps the `working` command, so a reminder may offer it. */
    readonly offersWorking: boolean;
    readonly platform: PlatformHandle<InactivityDeclaration>;
}

export function ladderContext(
    view: CapabilityView<InactivityDeclaration>,
    facts: { readonly observedAt: Date },
    platform: PlatformHandle<InactivityDeclaration>,
): LadderContext {
    return {
        settings: view.settings,
        observedAt: facts.observedAt,
        since: view.since,
        offersWorking: view.mapped.commands.includes("working"),
        platform,
    };
}
