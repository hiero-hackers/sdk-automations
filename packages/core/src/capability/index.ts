/**
 * What a capability author writes against: declaration, settings, facts, the
 * handle it is called through. Closed (D61); comment identity is platform-owned
 * (D125). Not here: effects (`../intents/`), the shared vocabulary
 * (`../catalogue.ts`), config (`../config/`), safety (`../safety/`), workflow (`../workflow/`).
 */
export * from "./producers.ts";
export {
    GROUPS,
    PRODUCER_KINDS,
    carriesFactGroup,
    decodeKept,
    deliveredGroups,
    each,
    factGroupUnread,
    fixtureOf,
    itemOf,
    keptOn,
    readersOf,
    recordOf,
    type AnyGroupValue,
    type Delivered,
    type DeliveredGroups,
    type GroupDelivery,
    type GroupMissingCode,
    type GroupModule,
    type GroupValue,
    type KeptGroups,
    type KeptOn,
} from "./groups/index.ts";
export * from "./facts.ts";
export * from "./declaration.ts";
export * from "./factory.ts";
export * from "./boundary.ts";
export { skipped } from "./guards.ts";
export {
    block,
    count,
    duration,
    DURATION_PATTERN,
    flag,
    LINE_PATTERN,
    LOGIN_PATTERN,
    logins,
    MAX_CLOCK_HOURS,
    meanings,
    parseDuration,
    section,
    spec,
    text,
    texts,
    writeDuration,
} from "./settings.ts";
