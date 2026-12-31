/** A clock-triggered release: the plan, and the assignee read that proves it. */

import { planWithNotice, type OperationHandler } from "./handler.js";

export const releaseAssignment: OperationHandler<"releaseAssignment"> = {
    verbs: ["releaseAssignment"],
    traits: { recordsWarning: false, activityRead: true },

    /** Two calls, because a release is graced: the release, then its notice (architecture.md §5). */
    plan: (effect) =>
        planWithNotice(
            effect,
            { verb: "releaseAssignment", login: effect.intent.desired.login },
            effect.intent.grace?.notice.body ?? null,
        ),

    /** One named login, so the other assignees are left where they are (D63). */
    send: async (call, pass) =>
        await pass.writer.releaseAssignment(pass.item, call.login, pass.allowance),

    /** This login gone from the item's list, in one read: a stale list answers `notHeld`, which confirms nothing (D46). */
    async confirm(call, pass) {
        const seen = await pass.reader.assignees(pass.item);
        if (!seen.ok) return "unknown";
        return seen.value.includes(call.login) ? "notHeld" : "held";
    },
};
