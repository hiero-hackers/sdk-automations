/**
 * The App's frame in an issue body: how its two blocks are marked, found and replaced.
 * Everything outside the blocks is the author's and is never changed. A frame carries
 * no authorship, so nothing may decide from one.
 */

import { SKILL_TIERS, type Skill } from "../config/schema.ts";

// ─── Shape and bounds ────────────────────────────────────────────────

/** The bytes every frame marker opens with; text holding them cannot go in a block. */
export const FRAME_MARKER_PREFIX = "<!-- hiero-frame:";

const MARKER_SUFFIX = " -->";

const END_MARKER = `${FRAME_MARKER_PREFIX}end${MARKER_SUFFIX}`;

/** GitHub's ceiling on an issue body, in characters. */
export const ISSUE_BODY_LIMIT = 65_536;

/** The longest text one block holds. */
export const FRAME_PART_LIMIT = 4_000;

type FramePart = "header" | "footer";

/** One tier's two blocks, as the text between their markers. */
export interface IssueFrame {
    readonly tier: Skill;
    readonly header: string;
    readonly footer: string;
}

/** Why a body was not framed. */
export const FRAME_REFUSALS = ["frameTextUnusable", "markersBroken", "bodyTooLong"] as const;

export type FrameRefusal = (typeof FRAME_REFUSALS)[number];

/** The body to write, or the refusal; `changed` is false where the tier's frame already stands. */
export type Framing =
    | { readonly ok: true; readonly body: string; readonly changed: boolean }
    | { readonly ok: false; readonly why: FrameRefusal };

// ─── Writing a block ─────────────────────────────────────────────────

const opener = (part: FramePart, tier: Skill): string =>
    `${FRAME_MARKER_PREFIX}${part} ${tier}${MARKER_SUFFIX}`;

const block = (part: FramePart, tier: Skill, text: string): string =>
    `${opener(part, tier)}\n${text}\n${END_MARKER}`;

/** Text a block may hold: something written, under the limit, and no marker of its own. */
export function frameTextUsable(text: string): boolean {
    return (
        text.trim().length > 0 &&
        text.length <= FRAME_PART_LIMIT &&
        !text.includes(FRAME_MARKER_PREFIX)
    );
}

// ─── Finding the blocks ──────────────────────────────────────────────

/** One block's place in a body, and the tier its opener names. */
interface Placed {
    readonly tier: Skill;
    readonly start: number;
    readonly end: number;
}

interface Blocks {
    readonly header: Placed | null;
    readonly footer: Placed | null;
}

/** The tier and length of the opener for `part` at `at`, or `null` when the bytes are not one. */
function openerAt(
    body: string,
    at: number,
    part: FramePart,
): { readonly tier: Skill; readonly length: number } | null {
    for (const tier of SKILL_TIERS) {
        const marker = opener(part, tier);
        if (body.startsWith(marker, at)) return { tier, length: marker.length };
    }
    return null;
}

/** A header counts only as the body's first bytes after whitespace; a marker elsewhere is text. */
function headerOf(body: string): Placed | null | "broken" {
    const start = body.length - body.trimStart().length;
    if (!body.startsWith(`${FRAME_MARKER_PREFIX}header `, start)) return null;
    const opened = openerAt(body, start, "header");
    if (opened === null) return "broken";
    const inside = start + opened.length;
    const closed = body.indexOf(END_MARKER, inside);
    if (closed < 0 || body.slice(inside, closed).includes(FRAME_MARKER_PREFIX)) return "broken";
    return { tier: opened.tier, start, end: closed + END_MARKER.length };
}

/** A footer counts only as the body's last bytes before whitespace, past the header. */
function footerOf(body: string, from: number): Placed | null | "broken" {
    const end = body.trimEnd().length;
    if (end <= from || !body.slice(from, end).endsWith(END_MARKER)) return null;
    const start = body.lastIndexOf(`${FRAME_MARKER_PREFIX}footer `, end);
    if (start < from) return "broken";
    const opened = openerAt(body, start, "footer");
    if (opened === null) return "broken";
    const inside = body.slice(start + opened.length, end - END_MARKER.length);
    return inside.includes(FRAME_MARKER_PREFIX) ? "broken" : { tier: opened.tier, start, end };
}

/** Both blocks, each or neither; two blocks naming two tiers are broken. */
function blocksIn(body: string): Blocks | "broken" {
    const header = headerOf(body);
    if (header === "broken") return "broken";
    const footer = footerOf(body, header?.end ?? 0);
    if (footer === "broken") return "broken";
    if (header !== null && footer !== null && header.tier !== footer.tier) return "broken";
    return { header, footer };
}

/** The tier a body is framed for, `null` for none, or `"broken"` where its markers cannot be read. */
export function frameOf(body: string): Skill | null | "broken" {
    const found = blocksIn(body);
    if (found === "broken") return "broken";
    return found.header?.tier ?? found.footer?.tier ?? null;
}

// ─── Framing a body ──────────────────────────────────────────────────

/**
 * The body framed for one tier. A frame of the same tier is left as it stands, whatever its
 * text; another tier's blocks are replaced where they are; a body with none gains both.
 */
export function frameBody(body: string, frame: IssueFrame): Framing {
    if (!frameTextUsable(frame.header) || !frameTextUsable(frame.footer)) {
        return { ok: false, why: "frameTextUnusable" };
    }
    const found = blocksIn(body);
    if (found === "broken") return { ok: false, why: "markersBroken" };
    const { header, footer } = found;
    if ((header?.tier ?? footer?.tier) === frame.tier) return { ok: true, body, changed: false };

    const lead = header === null ? "" : body.slice(0, header.start);
    const text = body.slice(header?.end ?? 0, footer?.start ?? body.length);
    const trail = footer === null ? "" : body.slice(footer.end);
    const framed =
        lead +
        block("header", frame.tier, frame.header) +
        (header === null ? "\n\n" : "") +
        text +
        (footer === null ? "\n\n" : "") +
        block("footer", frame.tier, frame.footer) +
        trail;
    return framed.length > ISSUE_BODY_LIMIT
        ? { ok: false, why: "bodyTooLong" }
        : { ok: true, body: framed, changed: true };
}
