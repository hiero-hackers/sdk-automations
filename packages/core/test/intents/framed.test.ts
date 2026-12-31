/**
 * The frame in an issue body: the marker bytes are a wire format, pinned here, and
 * the author's text survives every framing unchanged.
 */

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
    FRAME_MARKER_PREFIX,
    FRAME_PART_LIMIT,
    FRAME_REFUSALS,
    ISSUE_BODY_LIMIT,
    SKILL_TIERS,
    frameBody,
    frameOf,
    frameTextUsable,
    type IssueFrame,
} from "../../src/index.ts";

const BEGINNER: IssueFrame = { tier: "beginner", header: "> Beginner", footer: "## How" };
const ADVANCED: IssueFrame = { tier: "advanced", header: "> Advanced", footer: "## Design first" };

const HEAD = "<!-- hiero-frame:header beginner -->\n> Beginner\n<!-- hiero-frame:end -->";
const FOOT = "<!-- hiero-frame:footer beginner -->\n## How\n<!-- hiero-frame:end -->";

/** The framed body, or a failure of the test that expected one. */
function framed(body: string, frame: IssueFrame): string {
    const result = frameBody(body, frame);
    if (!result.ok) throw new Error(`refused: ${result.why}`);
    return result.body;
}

const refusal = (body: string, frame: IssueFrame = BEGINNER): string | null => {
    const result = frameBody(body, frame);
    return result.ok ? null : result.why;
};

describe("the marker bytes", () => {
    it("are pinned", () => {
        expect(FRAME_MARKER_PREFIX).toBe("<!-- hiero-frame:");
        expect(framed("The task.", BEGINNER)).toBe(`${HEAD}\n\nThe task.\n\n${FOOT}`);
    });

    it("the refusals are pinned by value", () => {
        expect(FRAME_REFUSALS).toEqual(["frameTextUnusable", "markersBroken", "bodyTooLong"]);
    });
});

describe("framing a body", () => {
    it("frames an empty body", () => {
        expect(framed("", BEGINNER)).toBe(`${HEAD}\n\n\n\n${FOOT}`);
    });

    it("says the body changed", () => {
        expect(frameBody("The task.", BEGINNER)).toMatchObject({ ok: true, changed: true });
    });

    it("leaves the same tier's frame as it stands, whatever its text (R3)", () => {
        const trimmed = framed("The task.", BEGINNER).replace("## How", "## Trimmed by hand");

        expect(frameBody(trimmed, BEGINNER)).toEqual({ ok: true, body: trimmed, changed: false });
    });

    it("replaces another tier's blocks where they are", () => {
        expect(framed(framed("The task.", BEGINNER), ADVANCED)).toBe(framed("The task.", ADVANCED));
    });

    it("keeps whitespace around the blocks, and line ends a web form rewrote", () => {
        const edited = `\r\n${framed("one\ntwo", BEGINNER).replace(/\n/g, "\r\n")}\r\n`;
        const releveled = framed(edited, ADVANCED);

        expect(releveled.startsWith("\r\n<!-- hiero-frame:header advanced -->")).toBe(true);
        expect(releveled.endsWith("<!-- hiero-frame:end -->\r\n")).toBe(true);
        expect(releveled).toContain("\r\n\r\none\r\ntwo\r\n\r\n");
    });

    it("adds the half a person deleted when the tier moves", () => {
        const headerOnly = `${HEAD}\n\nThe task.`;

        expect(frameBody(headerOnly, BEGINNER)).toMatchObject({ changed: false });
        expect(framed(headerOnly, ADVANCED)).toBe(framed("The task.", ADVANCED));
        expect(framed(`The task.\n\n${FOOT}`, ADVANCED)).toBe(framed("The task.", ADVANCED));
    });

    it("reads a marker in the middle of a body as the author's text", () => {
        const quoting = `See:\n\n\`\`\`\n${HEAD}\n\`\`\`\n\nDone.`;

        expect(frameOf(quoting)).toBeNull();
        expect(framed(quoting, ADVANCED)).toContain(`\n\n${quoting}\n\n`);
    });
});

describe("a body that is not framed", () => {
    it.each([
        [
            "a header that never ends",
            "<!-- hiero-frame:header beginner -->\n> Beginner\n\nThe task.",
        ],
        ["a header naming no tier", `${HEAD.replace("beginner", "expert")}\n\nThe task.`],
        ["a header holding another marker", HEAD.replace("> Beginner", FOOT)],
        ["an end with no footer before it", "The task.\n\n<!-- hiero-frame:end -->"],
        ["a footer naming no tier", `The task.\n\n${FOOT.replace("beginner", "expert")}`],
        ["a footer holding another marker", `Task.\n\n${FOOT.replace("## How", HEAD)}`],
        [
            "two blocks naming two tiers",
            `${HEAD}\n\nTask.\n\n${FOOT.replace("beginner", "advanced")}`,
        ],
    ])("refuses %s", (_name, body) => {
        expect(refusal(body)).toBe("markersBroken");
        expect(frameOf(body)).toBe("broken");
    });

    it("refuses frame text that is blank, too long, or holds a marker", () => {
        const unusable = [
            "  ",
            "x".repeat(FRAME_PART_LIMIT + 1),
            `a ${FRAME_MARKER_PREFIX}end -->`,
        ];

        for (const text of unusable) {
            expect(frameTextUsable(text)).toBe(false);
            expect(refusal("Task.", { ...BEGINNER, header: text })).toBe("frameTextUnusable");
            expect(refusal("Task.", { ...BEGINNER, footer: text })).toBe("frameTextUnusable");
        }
        expect(frameTextUsable("x".repeat(FRAME_PART_LIMIT))).toBe(true);
    });

    it("refuses a result over GitHub's limit, and allows one at it", () => {
        const room = ISSUE_BODY_LIMIT - framed("", BEGINNER).length;

        expect(refusal("x".repeat(room + 1))).toBe("bodyTooLong");
        expect(framed("x".repeat(room), BEGINNER)).toHaveLength(ISSUE_BODY_LIMIT);
    });
});

describe("reading the tier a body is framed for", () => {
    it("names it from either block, and nothing for a plain body", () => {
        expect(frameOf("The task.")).toBeNull();
        expect(frameOf(framed("The task.", ADVANCED))).toBe("advanced");
        expect(frameOf(`${HEAD}\n\nThe task.`)).toBe("beginner");
        expect(frameOf(`The task.\n\n${FOOT}`)).toBe("beginner");
    });
});

describe("the author's text", () => {
    const tier = fc.constantFrom(...SKILL_TIERS);
    const frame = fc.record({
        tier,
        header: fc.string({ minLength: 1, maxLength: 40 }).filter(frameTextUsable),
        footer: fc.string({ minLength: 1, maxLength: 40 }).filter(frameTextUsable),
    });
    /** Text that is not itself a frame: no marker opens it, and none closes it. */
    const text = fc
        .string({ maxLength: 200 })
        .filter((body) => !body.includes(FRAME_MARKER_PREFIX));

    it("is byte-identical after a framing and after a re-level", () => {
        fc.assert(
            fc.property(text, frame, frame, (body, first, second) => {
                const once = framed(body, first);
                const twice = framed(once, second);

                expect(once).toContain(`\n\n${body}\n\n`);
                expect(twice).toContain(`\n\n${body}\n\n`);
                expect(frameOf(twice)).toBe(first.tier === second.tier ? first.tier : second.tier);
            }),
        );
    });

    it("is framed once however often it is asked", () => {
        fc.assert(
            fc.property(text, frame, (body, wanted) => {
                const once = framed(body, wanted);

                expect(frameBody(once, wanted)).toEqual({ ok: true, body: once, changed: false });
            }),
        );
    });

    it("carries exactly one frame after a re-level", () => {
        fc.assert(
            fc.property(text, frame, frame, (body, first, second) => {
                fc.pre(first.tier !== second.tier);
                const twice = framed(framed(body, first), second);

                expect(twice.split(FRAME_MARKER_PREFIX)).toHaveLength(5);
                expect(twice).toBe(framed(body, second));
            }),
        );
    });
});
