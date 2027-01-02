/** The settings assignment reads beside its `enabled`: one block per command. */

import { block, count, flag, meanings, spec, texts } from "@hiero-hackers/automation-core/author";

export const ASSIGNMENT_SETTINGS = spec({
    autoAssign: block(
        {
            claimableOnlyWhen: meanings({
                doc: "An issue is claimable only while it carries one of these meanings; empty allows any open issue except needsInfo and configured exclusions",
            }),
            notClaimableWhen: meanings({
                doc: "An issue carrying any of these meanings is not claimable, whatever claimableOnlyWhen says",
            }),
            capIgnores: meanings({
                doc: "An open assignment carrying any of these meanings does not count toward maxOpen",
            }),
            maxOpen: count({
                default: 2,
                doc: "How many open assignments in this repository a person may hold before a claim is refused; 0 means uncapped",
            }),
            skillGate: block(
                {
                    beginner: count({
                        default: 0,
                        doc: "Completed issues of the mapped tier below that open a beginner issue; 0 leaves it open",
                    }),
                    intermediate: count({
                        default: 0,
                        doc: "Completed issues of the mapped tier below that open an intermediate issue; 0 leaves it open",
                    }),
                    advanced: count({
                        default: 0,
                        doc: "Completed issues of the mapped tier below that open an advanced issue; 0 leaves it open",
                    }),
                    linkOpenIssues: flag({
                        default: false,
                        doc: "Link the refusal to this repository's open, unassigned, claimable issues at the tier the commenter can claim",
                    }),
                    showProgress: flag({
                        default: false,
                        doc: "Say on the claim confirmation how many issues the claimer has completed of the number the next tier asks for",
                    }),
                },
                {
                    doc: "Open a skill tier only to someone who has completed enough issues of the tier below in this repository — needs mappings.skills",
                },
            ),
            newcomerWelcome: block(
                {
                    resources: texts({
                        doc: "Lines listed under the welcome, in the order written: pages to open first, where to ask; an @ in one notifies nobody",
                    }),
                },
                {
                    doc: "Welcome, on the claim confirmation, a claimer who has completed no issue in this repository",
                },
            ),
        },
        {
            doc: "Assign a commenter who uses this repository's assign command — needs mappings.commands.assign",
        },
    ),
    unassign: block(
        {},
        {
            doc: "Release the commenter's own assignment when they use this repository's unassign command — needs mappings.commands.unassign",
        },
    ),
});
