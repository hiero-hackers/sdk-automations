/** The facts core cannot know, obtained for one item. */

import type { Externals, RepositoryConfig } from "@hiero-hackers/automation-core";

/**
 * One delivery's externals, built from its raw payload.
 * A rejection releases the delivery lane's claim, so the delivery retries later.
 */
export type ExternalsForDelivery = (delivery: {
    readonly payload: unknown;
    readonly deliveryId: string;
    /** The configuration this delivery was decided under, at the revision it was read at. */
    readonly config: RepositoryConfig;
}) => Externals | Promise<Externals>;
