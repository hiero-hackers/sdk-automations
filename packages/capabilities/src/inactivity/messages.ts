/** Everything inactivity says, and the words it says it in. */

import { commandWord, lasting, mentions, on } from "@hiero-hackers/automation-core/author";
import { deadlineOf, graceHoursOf, reaps, type Ladder, type ReapReason } from "./ladder.ts";

/** The state in plain language, independent of the repository's label spelling. */
const REASON_PHRASE: Readonly<Record<ReapReason, string>> = {
    needsRevision: "been marked for revision",
    changesRequested: "had **changes requested**",
    draft: "been in **draft**",
};

/** What a reminder promises next, or nothing for a level that never acts. */
function consequence(act: string, ladder: Ladder, observedAt: Date): string {
    if (!reaps(ladder)) return "";
    return `, otherwise ${act} on ${on(deadlineOf(ladder, observedAt), graceHoursOf(ladder))}`;
}

/** How development is shown to be active: the `working` command where the repository maps it. */
const issueFix = (offersWorking: boolean): string =>
    offersWorking ? `Comment ${commandWord("working")}` : "Link an open pull request";
const pullRequestFix = (offersWorking: boolean): string =>
    offersWorking ? `Push a commit or comment ${commandWord("working")}` : "Push a commit";

export function issueReminder(
    logins: readonly string[],
    ladder: Ladder,
    observedAt: Date,
    offersWorking: boolean,
): string {
    const next = consequence("this assignment will be released", ladder, observedAt);
    return `Hi ${mentions(logins)}, we found no open pull request linked to your issue after ${lasting(ladder.remindAfter)}. Still working on it? ${issueFix(offersWorking)} to let us know development is active${next}.`;
}

export function pullRequestReminder(
    logins: readonly string[],
    reason: ReapReason,
    ladder: Ladder,
    observedAt: Date,
    offersWorking: boolean,
): string {
    // No author on the entry, so an unassigned pull request addresses nobody.
    const opening =
        logins.length === 0
            ? "This pull request has"
            : `Hi ${mentions(logins)}, this pull request has`;
    const next = consequence("the pull request will be closed", ladder, observedAt);
    return `${opening} ${REASON_PHRASE[reason]} without development activity for ${lasting(ladder.remindAfter)}. ${pullRequestFix(offersWorking)} to let us know you are working on it${next}.`;
}

/** The close's reason. The act's change carries it, so rewording it voids every pending warning. */
export function closeReason(reapAfter: number): string {
    return `This pull request was closed after ${lasting(reapAfter)} of inactivity.`;
}

/** What the platform posts once a close lands: the reason that fired, and the way back (architecture.md §5). */
export function closeNotice(reason: ReapReason, reapAfter: number): string {
    return `We closed this pull request because it has ${REASON_PHRASE[reason]} without development activity for ${lasting(reapAfter)}. Want to keep going? Push your changes and ask a maintainer to reopen it.`;
}

/** What the platform posts once a release lands — the design's release text. */
export function issueReleaseNotice(reapAfter: number): string {
    return `This assignment was released after ${lasting(reapAfter)} of inactivity. The sweep found no linked open pull request. To resume work, ask a maintainer about reassignment.`;
}
