/**
 * The configuration layer: what a repository asked for
 * (`docs/configuration.md`). Nothing here throws or does
 * I/O, and one error anywhere yields no configuration at all (D38).
 */
export {
    describeSpec,
    readSettings,
    type BlockOf,
    type DurationOptions,
    type Field,
    type FieldDescription,
    type SettingsOf,
    type SettingsProblem,
    type SettingsProblemCode,
    type SettingsResult,
    type SettingsView,
    type Spec,
} from "./spec.ts";
export * from "./schema.ts";
export {
    ABSENT_CONFIG_REVISION,
    CONFIG_PATH,
    CONFIG_PATHS,
    LEGACY_CONFIG_PATH,
    UNREADABLE_CONFIG_REVISION,
    revisionOf,
    type ConfigDocument,
    type ConfigLoadOutcome,
    type ConfigSource,
} from "./source.ts";
export type { ConfigError, ConfigErrorCode, ConfigResult } from "./results.ts";
export { parseConfig, NO_CONFIG } from "./parse.ts";
export { anyCapabilityActive, loweredTo, effectiveMode, type EffectiveMode } from "./mode.ts";
export { sinceStart } from "./sections.ts";
export { parseConfigDocument } from "./document.ts";
export { commandInComment } from "./commands.ts";
export { labelKey, meaningsOfLabels, skillsOfLabels } from "./labels.ts";
export { DEFAULT_LABEL_MAPPINGS, LABEL_DEFAULTS, type LabelDefault } from "./label-defaults.ts";
