/** The command a delivery issued, by whom and when. An `issues` delivery issues none; the sweep cannot say. */

import type { GroupModule } from "./module.ts";

const AT = new Date("2026-07-01T00:00:00.000Z");

export const command = {
    readBy: { issue: ["issue_comment", "issues"] },
    fromDelivery: (delivery) => delivery.command ?? null,
    fixture: { issue: { issued: null, by: "actor", at: AT } },
} satisfies GroupModule<"command">;
