/** Closing a pull request unmerged: the plan, and the state read that proves it. */

import { planWithNotice, type OperationHandler } from "./handler.js";

export const closePullRequest: OperationHandler<"closePullRequest"> = {
    verbs: ["closePullRequest"],
    traits: { recordsWarning: false, activityRead: true },

    /** The close, then the notice that says why: GitHub is told the state alone (6.10). */
    plan: (effect) =>
        planWithNotice(
            effect,
            { verb: "closePullRequest" },
            effect.intent.grace?.notice.body ?? null,
        ),

    send: async (_call, pass) => await pass.writer.closePullRequest(pass.item, pass.allowance),

    /**
     * The state on the pull request, and only that.
     * `closed_by` is absent from the pull object — the actor of a close is on the timeline (6.10) — so a read-back that wanted it would never confirm.
     */
    async confirm(_call, pass) {
        const seen = await pass.reader.item(pass.item);
        if (!seen.ok) return "unknown";
        return seen.value.closed ? "held" : "notHeld";
    },
};
