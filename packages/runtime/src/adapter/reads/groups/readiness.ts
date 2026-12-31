/** Whether the pull request is a draft and when it was opened: the readiness facts a webhook also reads. */

import { readDraft, readOpenedAt } from "../items.ts";
import type { SweepGroup } from "./module.ts";

export const readiness = {
    reads: ["draft"],
    read: {
        pullRequest: async ({ listed, context, walk }) => {
            const draft = await readDraft(context, listed.item.number, walk);
            if (!draft.ok) return draft;
            const openedAt = await readOpenedAt(context, listed.item.number, walk);
            return openedAt.ok
                ? { ok: true, value: { draft: draft.value, openedAt: openedAt.value } }
                : openedAt;
        },
    },
} satisfies SweepGroup<"readiness">;
