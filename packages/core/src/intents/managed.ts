/**
 * The App's own comment: how one is marked, and how the platform recognises one
 * it wrote. Identity is platform-owned, and per ITEM and PURPOSE, never per
 * occasion (D125, D145).
 */

import { createHash } from "node:crypto";
import {
    MANAGED_COMMENT_KINDS,
    type ItemRef,
    type ManagedCommentKind,
    type RepositoryRef,
} from "../catalogue.ts";
import {
    COMMANDS,
    MAPPABLE_MEANINGS,
    SKILL_TIERS,
    type Command,
    type MappableMeaning,
    type Mappings,
    type Skill,
} from "../config/schema.ts";

// ─── Shape and bounds ────────────────────────────────────────────────

/** The marker's opening bytes; a future version must match it to be refused, not missed. */
export const MANAGED_MARKER_PREFIX = "<!-- hiero-automation:";

/** The marker's closing bytes — the payload is everything between the two. */
export const MANAGED_MARKER_SUFFIX = " -->";

/** The only payload schema that is read; v1 published an effect digest and is refused (D145). */
export const MANAGED_MARKER_SCHEMA_VERSION = 2;

/** Bounds: the UTF-8 bytes `JSON.parse` is handed, and the subject digest's hex length. */
export const MANAGED_PAYLOAD_BYTE_LIMIT = 2048;
export const MANAGED_SUBJECT_DIGEST_LENGTH = 16;

/**
 * What a managed comment IS: one capability's one purpose on one item. `topic`
 * is the capability's own discriminator, `""` where there is nothing to tell apart.
 */
export interface ManagedIdentity {
    readonly capability: string;
    readonly item: ItemRef;
    readonly kind: ManagedCommentKind;
    readonly topic: string;
}

/**
 * The act a warning comment authorises, as its marker carries it: a composition with no
 * store between runs reads the warning back from the comment GitHub holds (architecture.md §5).
 */
export interface WarningRecord {
    readonly effectId: string;
    readonly actionClass: string;
    readonly capability: string;
    readonly causeObservedAt: string;
    readonly cause: string;
    readonly item: string;
    readonly change: string;
    readonly gracePeriodHours: number;
    readonly cancelledBy: string;
    readonly reversesWith: string;
}

/**
 * The identity as published — the JSON object inside the marker. `subject` is
 * the digest of the whole identity, topic included; nothing reads a topic back.
 */
export interface ManagedMarkerPayload {
    readonly schemaVersion: typeof MANAGED_MARKER_SCHEMA_VERSION;
    readonly capability: string;
    readonly kind: ManagedCommentKind;
    readonly subject: string;
    /** On a `warning` alone: what the comment authorises. */
    readonly record?: WarningRecord;
}

/** An identity together with the marker that publishes it. */
export interface ManagedComment {
    readonly identity: ManagedIdentity;
    readonly marker: string;
}

// ─── Minting ─────────────────────────────────────────────────────────

/** The identity, digested: JSON rather than a join, so no free-text topic collides (D65, D74). */
const subjectDigest = (identity: ManagedIdentity): string =>
    createHash("sha256")
        .update(
            JSON.stringify([
                identity.capability,
                identity.item.kind,
                String(identity.item.number),
                identity.kind,
                identity.topic,
            ]),
            "utf8",
        )
        .digest("hex")
        .slice(0, MANAGED_SUBJECT_DIGEST_LENGTH);

/** The payload one identity publishes — the comparison both sides of a match use. */
export function managedMarkerPayload(
    identity: ManagedIdentity,
    record?: WarningRecord,
): ManagedMarkerPayload {
    return {
        schemaVersion: MANAGED_MARKER_SCHEMA_VERSION,
        capability: identity.capability,
        kind: identity.kind,
        subject: subjectDigest(identity),
        ...(record === undefined ? {} : { record }),
    };
}

/** The marker for one identity; fields written out so its bytes never depend on build order. */
export function deriveManagedMarker(identity: ManagedIdentity, record?: WarningRecord): string {
    const payload = managedMarkerPayload(identity, record);
    const encoded = JSON.stringify({
        schemaVersion: payload.schemaVersion,
        capability: payload.capability,
        kind: payload.kind,
        subject: payload.subject,
        ...(payload.record === undefined ? {} : { record: orderedRecord(payload.record) }),
    });
    return `${MANAGED_MARKER_PREFIX}${encoded}${MANAGED_MARKER_SUFFIX}`;
}

/** The record's fields in one fixed order, so its bytes never depend on how it was built. */
function orderedRecord(record: WarningRecord): WarningRecord {
    return {
        effectId: record.effectId,
        actionClass: record.actionClass,
        capability: record.capability,
        causeObservedAt: record.causeObservedAt,
        cause: record.cause,
        item: record.item,
        change: record.change,
        gracePeriodHours: record.gracePeriodHours,
        cancelledBy: record.cancelledBy,
        reversesWith: record.reversesWith,
    };
}

/** Both halves at once — what an approved effect carries downstream. */
export function managedCommentOf(
    identity: ManagedIdentity,
    record?: WarningRecord,
): ManagedComment {
    return { identity, marker: deriveManagedMarker(identity, record) };
}

// ─── Reading untrusted bytes ─────────────────────────────────────────

/** Why a comment body carries no readable identity (D125). */
export const MANAGED_MARKER_REJECTIONS = [
    "noMarker",
    "oversized",
    "malformed",
    "priorVersion",
    "futureVersion",
] as const;

export type ManagedMarkerRejection = (typeof MANAGED_MARKER_REJECTIONS)[number];

/** What a comment body turned out to be. */
export type ManagedMarkerReading =
    | { readonly recognized: ManagedMarkerPayload }
    | { readonly unrecognized: ManagedMarkerRejection };

const DIGEST_PATTERN = /^[0-9a-f]+$/;

/** A JSON object, or `null` for anything else — arrays and scalars included. */
function jsonObject(text: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(text);
        return typeof value === "object" && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

const UTF8 = new TextEncoder();

const isManagedCommentKind = (value: unknown): value is ManagedCommentKind =>
    (MANAGED_COMMENT_KINDS as readonly unknown[]).includes(value);

const RECORD_STRINGS = [
    "effectId",
    "actionClass",
    "capability",
    "causeObservedAt",
    "cause",
    "item",
    "change",
    "cancelledBy",
    "reversesWith",
] as const;

/** The record a warning marker carries, or `null` for any other shape. */
function warningRecordOf(value: unknown): WarningRecord | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const fields = value as Record<string, unknown>;
    if (RECORD_STRINGS.some((name) => typeof fields[name] !== "string" || fields[name] === "")) {
        return null;
    }
    const hours = fields["gracePeriodHours"];
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0) return null;
    const record = Object.fromEntries(RECORD_STRINGS.map((name) => [name, fields[name]]));
    return orderedRecord({ ...record, gracePeriodHours: hours } as WarningRecord);
}

/**
 * The identity a comment body publishes, or why it publishes none. The marker
 * must be the body's FIRST bytes; each wrong version gets its own answer (D145).
 */
export function parseManagedMarker(body: string): ManagedMarkerReading {
    if (!body.startsWith(MANAGED_MARKER_PREFIX)) return { unrecognized: "noMarker" };
    const end = body.indexOf(MANAGED_MARKER_SUFFIX);
    if (end < 0) return { unrecognized: "noMarker" };

    const encoded = body.slice(MANAGED_MARKER_PREFIX.length, end);
    if (UTF8.encode(encoded).length > MANAGED_PAYLOAD_BYTE_LIMIT) {
        return { unrecognized: "oversized" };
    }

    const fields = jsonObject(encoded);
    if (fields === null) return { unrecognized: "malformed" };

    // 1 is the FIRST schema that ever existed: below it is a defect, not a deployment.
    const version = fields["schemaVersion"];
    if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
        return { unrecognized: "malformed" };
    }
    if (version < MANAGED_MARKER_SCHEMA_VERSION) return { unrecognized: "priorVersion" };
    if (version > MANAGED_MARKER_SCHEMA_VERSION) return { unrecognized: "futureVersion" };

    const capability = fields["capability"];
    const kind = fields["kind"];
    const subject = fields["subject"];
    if (typeof capability !== "string" || capability === "") return { unrecognized: "malformed" };
    if (!isManagedCommentKind(kind)) return { unrecognized: "malformed" };
    if (
        typeof subject !== "string" ||
        subject.length !== MANAGED_SUBJECT_DIGEST_LENGTH ||
        !DIGEST_PATTERN.test(subject)
    ) {
        return { unrecognized: "malformed" };
    }

    if (fields["record"] === undefined) {
        return {
            recognized: { schemaVersion: MANAGED_MARKER_SCHEMA_VERSION, capability, kind, subject },
        };
    }
    const record = kind === "warning" ? warningRecordOf(fields["record"]) : null;
    if (record === null) return { unrecognized: "malformed" };
    return {
        recognized: {
            schemaVersion: MANAGED_MARKER_SCHEMA_VERSION,
            capability,
            kind,
            subject,
            record,
        },
    };
}

// ─── The judgement ───────────────────────────────────────────────────

/** Why a comment does not stand under this identity. */
export const MANAGED_COMMENT_MISMATCHES = [
    "notAppAuthored",
    "noManagedMarker",
    "otherSubject",
] as const;

export type ManagedCommentMismatch = (typeof MANAGED_COMMENT_MISMATCHES)[number];

/** A comment offered for recognition: its bytes and their author, never separable. */
export interface ManagedCommentCandidate {
    readonly body: string;
    readonly authoredByApp: boolean;
}

/** Whether the candidate stands under the given identity, or why it does not. */
export type ManagedCommentMatch =
    { readonly matches: true } | { readonly matches: false; readonly why: ManagedCommentMismatch };

/**
 * Does this comment stand under this identity? Authorship is answered first,
 * before the bytes are read at all: a copied marker is never a match (D125).
 */
export function matchesManagedComment(
    candidate: ManagedCommentCandidate,
    mine: ManagedMarkerPayload,
): ManagedCommentMatch {
    if (!candidate.authoredByApp) return { matches: false, why: "notAppAuthored" };

    const reading = parseManagedMarker(candidate.body);
    if (!("recognized" in reading)) return { matches: false, why: "noManagedMarker" };

    const found = reading.recognized;
    return found.capability === mine.capability &&
        found.kind === mine.kind &&
        found.subject === mine.subject
        ? { matches: true }
        : { matches: false, why: "otherSubject" };
}

// ─── Addressing a comment ────────────────────────────────────────────

/**
 * The one place a principal NAME becomes a `@`-handle; a name the file does not
 * declare renders in backticks and pings nobody.
 */
export function addressManagedComment(
    body: string,
    mention: string | undefined,
    principals: Readonly<Record<string, string>>,
): string {
    if (mention === undefined) return body;
    const handle = principals[mention];
    return handle === undefined ? `\`${mention}\` — ${body}` : `@${handle} — ${body}`;
}

// ─── Naming a command ────────────────────────────────────────────────

/** A command's place in a sentence, by NAME. `inert()` escapes `<`, so quoted text cannot forge one. */
export const commandWord = (command: Command): string => `<command:${command}>`;

const COMMAND_WORD = new RegExp(`<command:(${COMMANDS.join("|")})>`, "g");

/** A spelling a code span holds whole: one typeable word, no backtick. */
const SPELLABLE = /^\/[^\s`]+$/u;

/**
 * The one place a command NAME becomes the word a contributor types. A command
 * the file does not map, or maps to no typeable word, is named in words instead.
 */
export function spellCommands(
    body: string,
    commands: Partial<Readonly<Record<Command, string>>>,
): string {
    return body.replace(COMMAND_WORD, (_placed, command: Command) => {
        const spelling = commands[command]?.trim();
        return spelling !== undefined && SPELLABLE.test(spelling)
            ? `\`${spelling}\``
            : `this repository's ${command} command`;
    });
}

// ─── Naming a skill tier ─────────────────────────────────────────────

/** A skill tier's place in a sentence, by NAME, as `commandWord` places a command. */
export const skillWord = (skill: Skill): string => `<skill:${skill}>`;

const SKILL_WORD = new RegExp(`<skill:(${SKILL_TIERS.join("|")})>`, "g");

/** A label a code span holds whole: one line, no backtick. */
const QUOTABLE = /^[^`\r\n]+$/u;

/**
 * The one place a tier NAME becomes the label a contributor sees (D273). A tier the
 * file does not map, or maps to a label a code span cannot hold, keeps its name.
 */
export function spellSkills(
    body: string,
    skills: Partial<Readonly<Record<Skill, string>>>,
): string {
    return body.replace(SKILL_WORD, (_placed, skill: Skill) => {
        const spelling = skills[skill]?.trim();
        const label = spelling !== undefined && QUOTABLE.test(spelling) ? spelling : skill;
        return `\`${label}\``;
    });
}

// ─── Linking to open issues ──────────────────────────────────────────

/** The open, unassigned issues a link shows: one tier, any of some meanings, none of others. */
export interface IssueSearch {
    readonly skill: Skill;
    readonly anyOf: readonly MappableMeaning[];
    readonly noneOf: readonly MappableMeaning[];
}

/** `text` as a link to this repository's open, unassigned issues, the search given by NAME (D274). */
export const openIssuesLink = (text: string, { skill, anyOf, noneOf }: IssueSearch): string =>
    `<issues:${skill};any=${anyOf.join(",")};none=${noneOf.join(",")}>${text}</issues>`;

const NAMES = `(?:${MAPPABLE_MEANINGS.join("|")}|,)*`;
const ISSUES_LINK = new RegExp(
    `<issues:(${SKILL_TIERS.join("|")});any=(${NAMES});none=(${NAMES})>(.*?)</issues>`,
    "gs",
);

const GITHUB_WEB_ORIGIN = "https://github.com";

/** A label a search qualifier holds whole: one line, no double quote. */
const SEARCHABLE = /^[^"\r\n]+$/u;

const namesIn = (list: string): readonly MappableMeaning[] =>
    list.split(",").filter((name) => name !== "") as MappableMeaning[];

/** A name's label as a search holds it, or `null`: unmapped, or one a qualifier cannot quote. */
function searchLabel(spelling: string | undefined): string | null {
    const label = spelling?.trim() ?? "";
    return SEARCHABLE.test(label) ? label : null;
}

const held = (labels: (string | null)[]): labels is string[] => !labels.includes(null);

const quoted = (labels: readonly string[]): string => labels.map((label) => `"${label}"`).join(",");

/** The search as GitHub reads it, or `null` when a name has no label a search can hold. */
function queryOf(
    { skill, anyOf, noneOf }: IssueSearch,
    { labels, skills }: Pick<Mappings, "labels" | "skills">,
): string | null {
    const tier = [searchLabel(skills[skill])];
    const any = anyOf.map((name) => searchLabel(labels[name]));
    const none = noneOf.map((name) => searchLabel(labels[name]));
    if (!held(tier) || !held(any) || !held(none)) return null;
    return [
        "is:issue is:open no:assignee",
        `label:${quoted(tier)}`,
        ...(any.length === 0 ? [] : [`label:${quoted(any)}`]),
        ...none.map((label) => `-label:${quoted([label])}`),
    ].join(" ");
}

/** A markdown link target cannot hold a bare parenthesis. */
const encoded = (query: string): string =>
    encodeURIComponent(query).replace(/\(/g, "%28").replace(/\)/g, "%29");

/**
 * The one place a search by NAME becomes a link (D274). A name with no label a search can
 * hold leaves the text unlinked, so a link never shows more than the names asked for.
 */
export function linkIssues(
    body: string,
    repository: RepositoryRef,
    mappings: Pick<Mappings, "labels" | "skills">,
): string {
    const linked = (_placed: string, skill: Skill, any: string, none: string, text: string) => {
        const query = queryOf({ skill, anyOf: namesIn(any), noneOf: namesIn(none) }, mappings);
        if (query === null) return text;
        const { owner, repo } = repository;
        return `[${text}](${GITHUB_WEB_ORIGIN}/${owner}/${repo}/issues?q=${encoded(query)})`;
    };
    return body.replace(ISSUES_LINK, linked);
}
