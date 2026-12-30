/** A configuration document parsed for a suite, so a rejected one fails where it was written. */

import {
    parseConfigDocument,
    type EngineCapability,
    type RepositoryConfig,
} from "@hiero-hackers/automation-core";

export function parsedConfig(
    text: string,
    capabilities: readonly EngineCapability[],
    revision: string,
): RepositoryConfig {
    const result = parseConfigDocument(text, {
        revision,
        knownCapabilities: capabilities.map(({ declaration }) => declaration),
    });
    if (!result.ok) {
        throw new Error(`the suite's configuration is rejected: ${JSON.stringify(result.errors)}`);
    }
    return result.config;
}
