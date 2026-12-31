/** Whether the author has offered the pull request for review, and when they opened it: what a webhook reads whole. */

import { instantOf, recordOf } from "./decode.ts";
import type { GroupModule, GroupValue } from "./module.ts";

/** The group off a pull request as GitHub or the store spells it, or `null` for another shape. */
function readinessOf(
    draft: unknown,
    opened: unknown,
): GroupValue<"pullRequest", "readiness"> | null {
    const openedAt = instantOf(opened);
    return typeof draft !== "boolean" || openedAt === null ? null : { draft, openedAt };
}

export const readiness = {
    readBy: { pullRequest: ["pull_request", "sweep"] },
    kept: {
        pullRequest: (value) => {
            const read = recordOf(value);
            return read === null ? null : readinessOf(read["draft"], read["openedAt"]);
        },
    },
    fromDelivery: ({ item }) => readinessOf(item["draft"], item["created_at"]),
    missing: { code: "draftMissing", detail: "draft or created_at missing" },
    fixture: { pullRequest: { draft: true, openedAt: new Date("2026-07-01T00:00:00.000Z") } },
} satisfies GroupModule<"readiness">;
