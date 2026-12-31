/** The safety layer: may this write happen? */
export * from "./types.ts";
export { evaluateWrite } from "./write.ts";
export { GENERAL_RULES } from "./rules.ts";
export * from "./destructive.ts";
/** Never export `DERIVED` or `assertedWorld`: a world may only be derived (D92). */
export {
    deriveWorld,
    expectedHolds,
    observedMeaningsOf,
    PULL_REQUEST_MODES,
    type ClaimedFacts,
    type DerivedWorld,
    type ObservedModes,
    type PullRequestMode,
} from "./world.ts";
