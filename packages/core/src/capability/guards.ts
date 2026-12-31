/** The guard kit: three stops, guards in flowchart order — authoring.md §3.3, D143. */

import type { PlatformHandle } from "./boundary.ts";
import type { TypedDeclaration } from "./declaration.ts";

/** Stop and say why on the operator surface: one explanation, no intents. */
export function skipped<D extends TypedDeclaration>(
    platform: PlatformHandle<D>,
    capability: string,
    summary: string,
    ...detail: readonly string[]
): readonly never[] {
    platform.explain({ capability, summary, detail });
    return [];
}
