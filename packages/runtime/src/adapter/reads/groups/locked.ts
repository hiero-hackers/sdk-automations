/** GitHub's lock state, off the item's own list row; a row without it leaves only this group unread. */

import { field } from "../../client/untrusted.ts";
import { unreadable } from "../items.ts";
import type { SweepGroup } from "./module.ts";

export const locked = {
    reads: [],
    read: {
        issue: ({ listed }) => {
            const value = field(listed.entry, "locked");
            return Promise.resolve(
                typeof value === "boolean"
                    ? { ok: true, value }
                    : unreadable(`#${String(listed.item.number)}: locked missing`),
            );
        },
    },
} satisfies SweepGroup<"locked">;
