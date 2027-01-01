/**
 * The author's door: everything a capability folder names, and nothing the
 * engine, the write rules or the report vocabulary know. Named exports only,
 * so the door stays the size of what an author needs (D61, D125).
 */

export {
    declareCapability,
    type CapabilityDeclaration,
    type DeclaredMappings,
    type DeclaredTrigger,
    type Declared,
    type DeclarationInput,
    type TypedDeclaration,
} from "../capability/declaration.ts";
export {
    type Capability,
    type CapabilityView,
    type FactsFor,
    type IntentFor,
    type PlatformHandle,
} from "../capability/boundary.ts";
export type { DesiredSpec, IntentRequest } from "../capability/factory.ts";
export {
    assigneeClock,
    CANCELLED_BY,
    changesOutstanding,
    highest,
    HOUR_MS,
    inert,
    isConflicted,
    isOpen,
    isPaused,
    lasting,
    lastTouched,
    latestOf,
    meaningsOf,
    mentions,
    modesOf,
    moveTo,
    on,
    people,
    pullRequestClock,
    quiet,
    REVERSES_WITH,
    reviewersClock,
    tallyCompletions,
    type ActorLookup,
    type Clock,
    type Completions,
    type PullRequestClockFacts,
    type ReviewTurn,
} from "../capability/facts.ts";
export {
    block,
    count,
    duration,
    flag,
    logins,
    MAX_CLOCK_HOURS,
    meanings,
    section,
    spec,
    text,
    texts,
    writeDuration,
} from "../capability/settings.ts";
export {
    describeSpec,
    type BlockOf,
    type FieldDescription,
    type SettingsOf,
    type Spec,
} from "../config/spec.ts";
export { LABEL_DEFAULTS } from "../config/label-defaults.ts";
export { frameTextUsable } from "../intents/framed.ts";
export { SKILL_TIERS } from "../config/schema.ts";
export type { Command, MappableMeaning, RepositoryConfig, Skill } from "../config/schema.ts";
export { effectiveMode, type EffectiveMode } from "../config/mode.ts";
export type { ConfigError, ConfigResult } from "../config/results.ts";
export { MIN_GRACE_HOURS, MIN_REAP_HOURS } from "../safety/destructive.ts";
export type { ClaimedFacts } from "../safety/world.ts";
export type { DestructiveGrace } from "../intents/intent.ts";
export { commandWord, openIssuesLink, skillWord, type IssueSearch } from "../intents/managed.ts";
export {
    UNREAD,
    type AssigneeClock,
    type CommitAttestation,
    type ConfigAtHead,
    type ConfigBefore,
    type ContributionCounts,
    type FactGroup,
    type FactKind,
    type Facts,
    type IssueFacts,
    type ItemRef,
    type PullRequestFacts,
    type RepositoryRef,
    type ResolverAnswer,
    type ResolverInput,
    type ResolverName,
    type ResolverOutput,
    type ReviewActivity,
    type StructuredExplanation,
    type Unread,
} from "../catalogue.ts";
