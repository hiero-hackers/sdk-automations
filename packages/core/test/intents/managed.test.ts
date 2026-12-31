/**
 * Managed-comment identity (D125, amended by D145): what the platform mints,
 * what it refuses to read back, and the one judgement that decides whether a
 * comment stands under a given identity.
 *
 * The marker's exact bytes are pinned. They are a wire format — comments
 * already posted by an earlier deployment must still be recognised — so a
 * change to the spelling is a schema change, and this is where it stops being
 * an accident.
 */

import { describe, expect, it } from "vitest";
import {
    MANAGED_COMMENT_KINDS,
    MANAGED_COMMENT_MISMATCHES,
    MANAGED_MARKER_PREFIX,
    MANAGED_MARKER_REJECTIONS,
    MANAGED_MARKER_SCHEMA_VERSION,
    MANAGED_MARKER_SUFFIX,
    MANAGED_PAYLOAD_BYTE_LIMIT,
    MANAGED_SUBJECT_DIGEST_LENGTH,
    addressManagedComment,
    commandWord,
    inert,
    deriveManagedMarker,
    linkIssues,
    managedCommentOf,
    managedMarkerPayload,
    matchesManagedComment,
    openIssuesLink,
    parseManagedMarker,
    skillWord,
    spellCommands,
    spellSkills,
    type ManagedIdentity,
} from "../../src/index.ts";

const identity: ManagedIdentity = {
    capability: "prDashboard",
    item: { kind: "pullRequest", number: 12 },
    kind: "summary",
    topic: "",
};

/** The identity as the matcher takes it — what a mint publishes. */
const published = managedMarkerPayload(identity);

/** A marker built from parts, so a test can vary one field without retyping the rest. */
const markerOf = (payload: unknown): string =>
    `${MANAGED_MARKER_PREFIX}${JSON.stringify(payload)}${MANAGED_MARKER_SUFFIX}`;

describe("what the platform mints", () => {
    /**
     * The whole marker, byte for byte: prefix, field order, and the digest
     * length. Nothing else in the suite would notice a reordered payload, and a
     * reordered payload is a different string for every comment already posted.
     */
    it("is an HTML comment carrying version, capability, kind and subject digest", () => {
        expect(deriveManagedMarker(identity)).toBe(
            '<!-- hiero-automation:{"schemaVersion":2,"capability":"prDashboard","kind":"summary","subject":"e30e55c3e5260515"} -->',
        );
    });

    it("pairs the identity with its marker", () => {
        expect(managedCommentOf(identity)).toEqual({
            identity,
            marker: deriveManagedMarker(identity),
        });
    });

    /**
     * The digest is of the whole subject — capability, item, kind, topic — and
     * of nothing else. Two identities differing in any one of them must not
     * share a marker, or one purpose's comment would be edited under another's
     * name; two identities differing in none of them must share one, which is
     * the whole of D145.
     */
    it.each([
        ["capability", { capability: "triageQueue" }],
        ["item kind", { item: { kind: "issue", number: 12 } as const }],
        ["item number", { item: { kind: "pullRequest", number: 13 } as const }],
        ["kind", { kind: "warning" as const }],
        ["topic", { topic: "alice" }],
    ])("gives an identity differing in its %s a different digest", (_field, differing) => {
        expect(managedMarkerPayload({ ...identity, ...differing }).subject).not.toBe(
            published.subject,
        );
    });

    it("gives the same subject the same digest, at the pinned length", () => {
        expect(managedMarkerPayload({ ...identity }).subject).toBe(published.subject);
        expect(published.subject).toHaveLength(MANAGED_SUBJECT_DIGEST_LENGTH);
    });

    /**
     * A topic is free text, so the digest encodes its boundaries. Without that
     * the topics "a" and "b" on one identity would collide with "a b" and ""
     * on another — silently one comment (D65, D74).
     */
    it("keeps two topics apart that a delimiter join would run together", () => {
        expect(managedMarkerPayload({ ...identity, capability: "a", topic: "b" }).subject).not.toBe(
            managedMarkerPayload({ ...identity, capability: "a b", topic: "" }).subject,
        );
    });

    /** Every kind is its own purpose, and every capability its own comment. */
    it("gives every kind and every capability its own marker", () => {
        const markers = MANAGED_COMMENT_KINDS.map((kind) =>
            deriveManagedMarker({ ...identity, kind }),
        );
        expect(new Set(markers).size).toBe(MANAGED_COMMENT_KINDS.length);
        expect(deriveManagedMarker({ ...identity, capability: "triageQueue" })).not.toBe(
            deriveManagedMarker(identity),
        );
    });

    /**
     * Neither wording nor occasion is identity. A capability that recomputes a
     * slightly different body must address the same comment, the marker must
     * not change under an UPDATE, and a new event about the same item is that
     * comment again rather than a second one (D145).
     */
    it("takes nothing from a comment's wording or its occasion", () => {
        expect(Object.keys(published)).toEqual(["schemaVersion", "capability", "kind", "subject"]);
    });

    it("round-trips everything it mints", () => {
        for (const kind of MANAGED_COMMENT_KINDS) {
            const mine = { ...identity, kind };
            expect(parseManagedMarker(deriveManagedMarker(mine))).toEqual({
                recognized: managedMarkerPayload(mine),
            });
        }
    });

    /** The applier writes the body after the marker; identity survives it. */
    it("round-trips with a rendered body following the marker", () => {
        const body = `${deriveManagedMarker(identity)}\nThis pull request does not reference an issue.`;
        expect(parseManagedMarker(body)).toEqual({ recognized: published });
    });
});

describe("what the parser refuses, and why", () => {
    const rejection = (body: string): string | null => {
        const reading = parseManagedMarker(body);
        return "unrecognized" in reading ? reading.unrecognized : null;
    };

    /** Every documented reason is reachable — a vocabulary with a dead entry is a lie. */
    it("reaches every rejection reason exactly once", () => {
        const reached = [
            rejection("Thanks for opening this."),
            rejection(
                markerOf({ schemaVersion: 2, capability: "x".repeat(MANAGED_PAYLOAD_BYTE_LIMIT) }),
            ),
            rejection(markerOf({ schemaVersion: 2, capability: "prDashboard" })),
            rejection(markerOf({ ...published, schemaVersion: 1, effect: published.subject })),
            rejection(markerOf({ ...published, schemaVersion: 3 })),
        ];
        expect(reached).toEqual([...MANAGED_MARKER_REJECTIONS]);
    });

    it("refuses a body with no marker, and one whose marker never closes", () => {
        expect(rejection("")).toBe("noMarker");
        expect(rejection("Thanks for opening this.")).toBe("noMarker");
        // The marker must be the body's FIRST bytes: quoted inside prose it is
        // not a claim, which is why a leading space is enough to lose it.
        expect(rejection(` ${deriveManagedMarker(identity)}`)).toBe("noMarker");
        expect(rejection(`${MANAGED_MARKER_PREFIX}{"schemaVersion":2}`)).toBe("noMarker");
    });

    /**
     * The cap is on the PAYLOAD, not the comment: a long human comment that
     * happens to open with the prefix is refused for what it says, not its size.
     */
    it("refuses a payload over the byte limit, and accepts one at it", () => {
        const padded = (bytes: number) => {
            const skeleton = JSON.stringify({ ...published, pad: "" });
            return markerOf({ ...published, pad: "x".repeat(bytes - skeleton.length) });
        };
        expect(rejection(padded(MANAGED_PAYLOAD_BYTE_LIMIT))).toBe(null);
        expect(rejection(padded(MANAGED_PAYLOAD_BYTE_LIMIT + 1))).toBe("oversized");
    });

    /** Bytes, not characters: one emoji is four of them. */
    it("counts the limit in UTF-8 bytes", () => {
        const skeleton = JSON.stringify({ ...published, pad: "" });
        const room = MANAGED_PAYLOAD_BYTE_LIMIT - skeleton.length;
        const emoji = "\u{1F600}".repeat(Math.floor(room / 4));
        expect(rejection(markerOf({ ...published, pad: emoji }))).toBe(null);
        expect(rejection(markerOf({ ...published, pad: `${emoji}\u{1F600}` }))).toBe("oversized");
    });

    it("refuses anything that is not a JSON object of the fields v2 declares", () => {
        expect(rejection(`${MANAGED_MARKER_PREFIX}not json${MANAGED_MARKER_SUFFIX}`)).toBe(
            "malformed",
        );
        expect(rejection(markerOf([published]))).toBe("malformed");
        expect(rejection(markerOf("a string"))).toBe("malformed");
        expect(rejection(markerOf(null))).toBe("malformed");
        expect(rejection(markerOf({ ...published, capability: 7 }))).toBe("malformed");
        expect(rejection(markerOf({ ...published, capability: "" }))).toBe("malformed");
        expect(rejection(markerOf({ ...published, kind: "gossip" }))).toBe("malformed");
        expect(rejection(markerOf({ ...published, subject: "not-hex-at-all!" }))).toBe("malformed");
        expect(rejection(markerOf({ ...published, subject: published.subject.slice(1) }))).toBe(
            "malformed",
        );
        expect(rejection(markerOf({ ...published, subject: `${published.subject}0` }))).toBe(
            "malformed",
        );
        expect(
            rejection(markerOf({ ...published, subject: published.subject.toUpperCase() })),
        ).toBe("malformed");
    });

    /**
     * Three wrong versions, three different answers. A v1 marker published a
     * digest of the EFFECT id under a field this reader does not read, so it is
     * refused outright rather than compared against a digest of another thing
     * (D145) — nothing armed ever posted one outside the sandbox. A version
     * above waits for a newer reader. A version below one was never written by
     * anything, so it is a defect and reads as malformed with the rest.
     */
    it("separates a prior version from a future one and from a malformed one", () => {
        expect(
            rejection(markerOf({ ...published, schemaVersion: MANAGED_MARKER_SCHEMA_VERSION })),
        ).toBe(null);
        expect(
            rejection(markerOf({ ...published, schemaVersion: MANAGED_MARKER_SCHEMA_VERSION - 1 })),
        ).toBe("priorVersion");
        expect(
            rejection(markerOf({ ...published, schemaVersion: MANAGED_MARKER_SCHEMA_VERSION + 1 })),
        ).toBe("futureVersion");
        expect(rejection(markerOf({ ...published, schemaVersion: 99 }))).toBe("futureVersion");
        expect(rejection(markerOf({ ...published, schemaVersion: 0 }))).toBe("malformed");
        expect(rejection(markerOf({ ...published, schemaVersion: -1 }))).toBe("malformed");
        expect(rejection(markerOf({ ...published, schemaVersion: 1.5 }))).toBe("malformed");
        expect(rejection(markerOf({ ...published, schemaVersion: "2" }))).toBe("malformed");
        expect(rejection(markerOf({ capability: "prDashboard", kind: "summary" }))).toBe(
            "malformed",
        );
    });

    /**
     * A version this reader does not read is refused before its other fields
     * are judged: it has no grounds to call another schema's field malformed,
     * and the answers need different responses.
     */
    it("calls a wrong version wrong even when the rest of it makes no sense", () => {
        expect(rejection(markerOf({ schemaVersion: 3, whatever: true }))).toBe("futureVersion");
        expect(rejection(markerOf({ schemaVersion: 1, whatever: true }))).toBe("priorVersion");
    });
});

describe("what a warning's marker carries", () => {
    const warning: ManagedIdentity = { ...identity, kind: "warning", topic: "alice" };
    const record = {
        effectId: "reaper:issue#12:release:alice",
        actionClass: "clockTriggeredDestructive",
        capability: "reaper",
        causeObservedAt: "2026-09-01T00:00:00.000Z",
        cause: "assignmentWentStale",
        item: "issue#12",
        change: "unassign alice",
        gracePeriodHours: 168,
        cancelledBy: "a comment or a commit by alice",
        reversesWith: "assigning alice again",
    };

    it("round-trips the record, and a body after the marker leaves it whole", () => {
        const marker = deriveManagedMarker(warning, record);
        expect(parseManagedMarker(marker)).toEqual({
            recognized: managedMarkerPayload(warning, record),
        });
        expect(parseManagedMarker(`${marker}\n\nalice, this issue has been idle.`)).toEqual({
            recognized: { ...managedMarkerPayload(warning), record },
        });
        expect(managedCommentOf(warning, record).marker).toBe(marker);
    });

    it("still stands under its identity: the record is carried, never compared", () => {
        const body = deriveManagedMarker(warning, record);
        expect(
            matchesManagedComment({ body, authoredByApp: true }, managedMarkerPayload(warning)),
        ).toEqual({ matches: true });
    });

    it("refuses a record on any kind but a warning, and a record missing a field", () => {
        const payloadOf = (kind: string, fields: Record<string, unknown>) =>
            `${MANAGED_MARKER_PREFIX}${JSON.stringify({ ...managedMarkerPayload(warning), kind, record: fields })}${MANAGED_MARKER_SUFFIX}`;
        const unrecognized = (body: string) => {
            const reading = parseManagedMarker(body);
            return "unrecognized" in reading ? reading.unrecognized : null;
        };
        expect(unrecognized(payloadOf("summary", record))).toBe("malformed");
        const { cause: _cause, ...missing } = record;
        expect(unrecognized(payloadOf("warning", missing))).toBe("malformed");
        expect(unrecognized(payloadOf("warning", { ...record, gracePeriodHours: 0 }))).toBe(
            "malformed",
        );
        expect(unrecognized(payloadOf("warning", { ...record, effectId: "" }))).toBe("malformed");
        expect(unrecognized(payloadOf("warning", record))).toBeNull();
    });
});

describe("does this comment stand under this identity?", () => {
    const marker = deriveManagedMarker(identity);

    it("recognises the App's own comment", () => {
        expect(matchesManagedComment({ body: marker, authoredByApp: true }, published)).toEqual({
            matches: true,
        });
        expect(
            matchesManagedComment(
                { body: `${marker}\nrendered content`, authoredByApp: true },
                published,
            ),
        ).toEqual({ matches: true });
    });

    /**
     * The attack the catalogue names: a repository user copies the App's
     * marker into their own comment. Byte-identical, and never a match — which
     * is why authorship is a parameter of the judgement rather than a check the
     * caller is trusted to have already done.
     */
    it("refuses a byte-identical marker under another author", () => {
        expect(matchesManagedComment({ body: marker, authoredByApp: false }, published)).toEqual({
            matches: false,
            why: "notAppAuthored",
        });
    });

    /** Authorship is answered first: an unauthored body is never even parsed. */
    it("puts authorship ahead of the bytes, whatever the bytes are", () => {
        for (const body of ["", marker, "nothing like a marker", `${marker}extra`]) {
            expect(matchesManagedComment({ body, authoredByApp: false }, published)).toEqual({
                matches: false,
                why: "notAppAuthored",
            });
        }
    });

    /** Every documented mismatch is reachable, and they stay three distinct answers. */
    it("reaches every mismatch reason exactly once", () => {
        const why = (candidate: { body: string; authoredByApp: boolean }): string | null => {
            const verdict = matchesManagedComment(candidate, published);
            return verdict.matches ? null : verdict.why;
        };
        expect([
            why({ body: marker, authoredByApp: false }),
            why({ body: "a human wrote this", authoredByApp: true }),
            why({
                body: deriveManagedMarker({ ...identity, capability: "triageQueue" }),
                authoredByApp: true,
            }),
        ]).toEqual([...MANAGED_COMMENT_MISMATCHES]);
    });

    /** A marker of another schema is an unrecognised one, not another purpose's. */
    it("reads an unreadable marker as no marker at all", () => {
        expect(
            matchesManagedComment(
                { body: markerOf({ schemaVersion: 3 }), authoredByApp: true },
                published,
            ),
        ).toEqual({ matches: false, why: "noManagedMarker" });
    });

    /** Each field of the identity is load-bearing, one at a time. */
    it.each([
        ["capability", { capability: "triageQueue" }],
        ["kind", { kind: "warning" as const }],
        ["topic", { topic: "alice" }],
        ["item", { item: { kind: "issue", number: 12 } as const }],
    ])("does not match the App's own comment for a different %s", (_field, differing) => {
        expect(
            matchesManagedComment(
                { body: deriveManagedMarker({ ...identity, ...differing }), authoredByApp: true },
                published,
            ),
        ).toEqual({ matches: false, why: "otherSubject" });
    });
});

/**
 * The one place a principal NAME becomes a handle. The subject is the
 * substitution and the boundary it protects: a capability says a name, the
 * repository's file says what the name is, and neither the capability nor its
 * intent ever holds the team string.
 */
describe("addressManagedComment", () => {
    const principals = { maintainerTeam: "hiero-ledger/solo-maintainers" };

    it("leaves a comment that names nobody exactly as it was", () => {
        expect(addressManagedComment("plain body", undefined, principals)).toBe("plain body");
    });

    it("resolves a declared principal to its handle, ahead of the body", () => {
        expect(addressManagedComment("this issue is on fire.", "maintainerTeam", principals)).toBe(
            "@hiero-ledger/solo-maintainers — this issue is on fire.",
        );
    });

    /**
     * Never silently dropped: a comment that cc'd nobody and said nothing about
     * it is the failure `principal()` exists to prevent, so the name survives
     * as text without becoming a mention.
     */
    it("renders an undeclared principal as its name, pinging nobody", () => {
        expect(addressManagedComment("body.", "releaseTeam", principals)).toBe(
            "`releaseTeam` — body.",
        );
    });

    it("resolves against the file's own record, never a guess", () => {
        expect(addressManagedComment("body.", "maintainerTeam", {})).toBe(
            "`maintainerTeam` — body.",
        );
    });
});

/**
 * The one place a command NAME becomes the word a contributor types. The boundary is the same
 * one: a capability places a name, and the repository's file says how it is spelt.
 */
describe("spellCommands", () => {
    const commands = { assign: "/assign", unassign: "/release" };
    const sentence = `Comment ${commandWord("unassign")} to step away.`;

    it("leaves a body that names no command exactly as it was", () => {
        expect(spellCommands("plain body", commands)).toBe("plain body");
    });

    it("spells every command a body names, where the sentence placed it", () => {
        const both = `${commandWord("assign")} claims and ${commandWord("unassign")} releases.`;

        expect(spellCommands(both, commands)).toBe("`/assign` claims and `/release` releases.");
    });

    it("names an unmapped command in words", () => {
        expect(spellCommands(sentence, {})).toBe(
            "Comment this repository's unassign command to step away.",
        );
    });

    /** A spelling nobody can type as a line's first word would be an instruction that never works. */
    it.each(["/step away", "/rel`ease", "/a\nb"])(
        "names a command mapped to the untypeable %j in words",
        (spelling) => {
            expect(spellCommands(sentence, { unassign: spelling })).toBe(
                "Comment this repository's unassign command to step away.",
            );
        },
    );

    it("spells a padded mapping without its padding", () => {
        expect(spellCommands(sentence, { unassign: " /release " })).toBe(
            "Comment `/release` to step away.",
        );
    });

    it("cannot be forged by quoted text, which `inert()` has escaped", () => {
        const quoted = inert(commandWord("unassign"));

        expect(spellCommands(quoted, commands)).toBe(quoted);
        expect(quoted).not.toContain(commandWord("unassign"));
    });
});

/** The one place a tier NAME becomes the label a contributor sees: the same boundary (D273). */
describe("spellSkills", () => {
    const skills = { goodFirstIssue: "good first issue", beginner: "skill: beginner" };
    const sentence = `Issues at the ${skillWord("goodFirstIssue")} tier are open to you.`;

    it("leaves a body that names no tier exactly as it was", () => {
        expect(spellSkills("plain body", skills)).toBe("plain body");
    });

    it("spells every tier a body names as its label, where the sentence placed it", () => {
        const both = `${skillWord("beginner")} opens after ${skillWord("goodFirstIssue")}.`;

        expect(spellSkills(both, skills)).toBe("`skill: beginner` opens after `good first issue`.");
    });

    it("keeps the name of an unmapped tier, so no placeholder is ever posted", () => {
        expect(spellSkills(sentence, {})).toBe(
            "Issues at the `goodFirstIssue` tier are open to you.",
        );
    });

    /** A label that would end the code span early, or break the line, would garble the sentence. */
    it.each(["good `first` issue", "good\nfirst issue", "good\rfirst issue", "   "])(
        "keeps the name of a tier mapped to the unquotable %j",
        (spelling) => {
            expect(spellSkills(sentence, { goodFirstIssue: spelling })).toBe(
                "Issues at the `goodFirstIssue` tier are open to you.",
            );
        },
    );

    it("spells a padded mapping without its padding", () => {
        expect(spellSkills(sentence, { goodFirstIssue: " good first issue " })).toBe(
            "Issues at the `good first issue` tier are open to you.",
        );
    });

    it("leaves a tier outside the vocabulary alone", () => {
        expect(spellSkills("<skill:expert> and <skill:>", skills)).toBe(
            "<skill:expert> and <skill:>",
        );
    });

    it("cannot be forged by quoted text, which `inert()` has escaped", () => {
        const quoted = inert(skillWord("beginner"));

        expect(spellSkills(quoted, skills)).toBe(quoted);
        expect(quoted).not.toContain(skillWord("beginner"));
    });
});

/** The one place a search by NAME becomes a link: the same boundary (D274). */
describe("linkIssues", () => {
    const repository = { owner: "hiero", repo: "sdk" };
    const mappings = {
        labels: {
            ready: "status: ready for dev",
            needsReview: "needs review",
            blocked: "status: blocked",
        },
        skills: { beginner: "skill: beginner" },
    };
    const SEARCH =
        "https://github.com/hiero/sdk/issues?q=is%3Aissue%20is%3Aopen%20no%3Aassignee%20";
    const TIER = "label%3A%22skill%3A%20beginner%22";
    const atTier = { skill: "beginner", anyOf: [], noneOf: [] } as const;
    const sentence = `Claim one of the ${openIssuesLink("open issues", atTier)}.`;

    it("leaves a body that places no link exactly as it was", () => {
        expect(linkIssues("plain body", repository, mappings)).toBe("plain body");
    });

    it("links the text to the repository's open, unassigned issues at the tier", () => {
        expect(linkIssues(sentence, repository, mappings)).toBe(
            `Claim one of the [open issues](${SEARCH}${TIER}).`,
        );
    });

    it("asks for any one of some meanings in one qualifier, and excludes each of the others", () => {
        const search = {
            skill: "beginner",
            anyOf: ["ready", "needsReview"],
            noneOf: ["blocked", "needsReview"],
        } as const;

        expect(linkIssues(openIssuesLink("these", search), repository, mappings)).toBe(
            `[these](${SEARCH}${TIER}%20label%3A%22status%3A%20ready%20for%20dev%22%2C%22needs%20review%22%20-label%3A%22status%3A%20blocked%22%20-label%3A%22needs%20review%22)`,
        );
    });

    it("links every search a body places, each around its own text", () => {
        const two = `${openIssuesLink("one", atTier)} and ${openIssuesLink("two", atTier)}`;

        expect(linkIssues(two, repository, mappings)).toBe(
            `[one](${SEARCH}${TIER}) and [two](${SEARCH}${TIER})`,
        );
    });

    it("links text that spans lines", () => {
        expect(linkIssues(openIssuesLink("open\nissues", atTier), repository, mappings)).toBe(
            `[open\nissues](${SEARCH}${TIER})`,
        );
    });

    it("leaves the text unlinked when the tier has no label", () => {
        expect(linkIssues(sentence, repository, { ...mappings, skills: {} })).toBe(
            "Claim one of the open issues.",
        );
    });

    /** A search missing a name would show more issues than the capability asked for. */
    it.each(["anyOf", "noneOf"] as const)(
        "leaves the text unlinked when a meaning in %s has no label",
        (side) => {
            const search = { ...atTier, [side]: ["ready", "awaitingTriage"] };

            expect(linkIssues(openIssuesLink("these", search), repository, mappings)).toBe("these");
        },
    );

    /** A label that would end the quoted qualifier early would search for something else. */
    it.each(['say "hi"', "a\nb", "a\rb", "   "])(
        "leaves the text unlinked when the tier's label is the unsearchable %j",
        (label) => {
            const skills = { beginner: label };

            expect(linkIssues(sentence, repository, { ...mappings, skills })).toBe(
                "Claim one of the open issues.",
            );
        },
    );

    it("leaves the text unlinked when a meaning's label is unsearchable", () => {
        const labels = { ...mappings.labels, blocked: 'on "hold"' };
        const search = { ...atTier, noneOf: ["blocked"] } as const;

        expect(
            linkIssues(openIssuesLink("these", search), repository, { ...mappings, labels }),
        ).toBe("these");
    });

    it("encodes a parenthesis, which would end the link's target early", () => {
        const skills = { beginner: "skill (easy)" };

        expect(linkIssues(sentence, repository, { ...mappings, skills })).toBe(
            `Claim one of the [open issues](${SEARCH}label%3A%22skill%20%28easy%29%22).`,
        );
    });

    it("searches for a padded mapping's label without its padding", () => {
        const skills = { beginner: " skill: beginner " };

        expect(linkIssues(sentence, repository, { ...mappings, skills })).toBe(
            `Claim one of the [open issues](${SEARCH}${TIER}).`,
        );
    });

    it("leaves a search outside the vocabulary alone", () => {
        const strangers =
            "<issues:expert;any=;none=>a</issues> <issues:beginner;any=soon;none=>b</issues>";

        expect(linkIssues(strangers, repository, mappings)).toBe(strangers);
    });

    it("cannot be forged by quoted text, which `inert()` has escaped", () => {
        const quoted = inert(openIssuesLink("open issues", atTier));

        expect(linkIssues(quoted, repository, mappings)).toBe(quoted);
        expect(quoted).not.toContain(openIssuesLink("open issues", atTier));
    });
});
