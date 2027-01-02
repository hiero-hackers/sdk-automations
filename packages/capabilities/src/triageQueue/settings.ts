import {
    block,
    flag,
    section,
    spec,
    texts,
    type Skill,
} from "@hiero-hackers/automation-core/author";

/** One tier's own words; a list left out keeps the built-in ones. */
const tierWords = (tier: Skill) =>
    section(
        {
            header: texts({
                needsMapped: ["skills", tier],
                doc: "Lines written above the author's text, replacing the built-in header; an @ in one notifies nobody",
            }),
            footer: texts({
                needsMapped: ["skills", tier],
                doc: "Lines written below the author's text, replacing the built-in footer; an @ in one notifies nobody",
            }),
        },
        {
            doc: `This repository's own words for the issues that mappings.skills.${tier} labels, whatever that label is called; refused where the file does not map it`,
        },
    );

export const TRIAGE_QUEUE_SETTINGS = spec({
    welcome: flag({
        default: false,
        doc: "Post a welcome comment on a new issue, saying it is waiting for triage; a requirement below posts it too",
    }),
    lockUntilTriaged: flag({
        default: false,
        doc: 'Lock a new issue\'s conversation until someone with triage access marks it ready or requests more information — use mappings.labels.ready and mappings.labels.needsInfo to override "status: ready" and "status: needs info". Locking always posts the welcome',
    }),
    confirmUnlock: flag({
        default: false,
        doc: "Mention the author when needsInfo unlocks the issue or the team marks it ready; does nothing unless lockUntilTriaged is on",
    }),
    requirements: section(
        {
            skill: flag({
                default: false,
                needs: "skills",
                doc: "Show in the welcome's checklist whether the issue carries exactly one mapped skill label, from mappings.skills; the repository creates those labels",
            }),
        },
        {
            doc: "What a triaged issue carries, one opt-in item each, shown as a checklist in the welcome; the checklist never moves the issue",
        },
    ),
    issueHeaderAndFooter: block(
        {
            goodFirstIssue: tierWords("goodFirstIssue"),
            beginner: tierWords("beginner"),
            intermediate: tierWords("intermediate"),
            advanced: tierWords("advanced"),
        },
        {
            needs: "skills",
            doc: "Write a header above and a footer below the author's text, in the body of an issue that carries exactly one skill label; each key below is a tier from mappings.skills; one someone edited or removed is left as they left it; leave prerequisite numbers to assignment's skillGate, whose reply states them",
        },
    ),
});
