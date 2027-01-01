/**
 * What inactivity does under its settings, one sentence a level that acts: the
 * words the configuration report prints. A level that releases names both clocks.
 */

import { lasting } from "@hiero-hackers/automation-core/author";
import type { InactivitySettings } from "./context.ts";
import { ladderOf, REAP_REASONS, reaps, type Ladder, type ReapReason } from "./ladder.ts";

/** One sentence and the key that consents to it; `destructive` is a close or a release. */
export interface InactivityAct {
    readonly key: string;
    readonly text: string;
    readonly destructive: boolean;
}

/** The pull request each reason holds, as the object of a sentence. */
const HELD: Readonly<Record<ReapReason, string>> = {
    changesRequested: "a pull request with changes requested",
    needsRevision: "a pull request labelled as needing revision",
    draft: "a draft pull request",
};

/** One level's two sentences: its reminder, and its release where the level consents to one. */
function levelActs(
    key: string,
    ladder: Ladder,
    remind: string,
    release: string,
): readonly InactivityAct[] {
    const reminder = {
        key,
        text: `Remind ${remind} idle for ${lasting(ladder.remindAfter)}`,
        destructive: false,
    };
    if (!reaps(ladder)) return [reminder];
    return [
        reminder,
        {
            key: `${key}.reap`,
            text: `${release} idle for ${lasting(ladder.reapAfter)}, after a reminder at ${lasting(ladder.remindAfter)}`,
            destructive: true,
        },
    ];
}

/** Every level that acts: issues, then each pull-request reason in the order it governs. */
export function inactivityActs(settings: InactivitySettings): readonly InactivityAct[] {
    const { issues, pullRequests } = settings;
    const onIssues = issues.enabled
        ? levelActs(
              "issues",
              ladderOf(issues),
              "the assignee of an issue with no open pull request,",
              "**Unassign** the assignee of an issue with no open pull request,",
          )
        : [];
    if (!pullRequests.enabled) return onIssues;

    const onPullRequests = REAP_REASONS.flatMap((reason) => {
        const level = pullRequests.reapWhen[reason];
        return level.enabled
            ? levelActs(
                  `pullRequests.reapWhen.${reason}`,
                  ladderOf(level),
                  `the author of ${HELD[reason]}`,
                  `**Close** ${HELD[reason]}`,
              )
            : [];
    });
    return [...onIssues, ...onPullRequests];
}
