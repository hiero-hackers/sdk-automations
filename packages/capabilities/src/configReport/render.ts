/**
 * The comment's bodies: what a pull request's `sdk-automations.yml` would change
 * or do, and why a rejected one was rejected. Pure functions over parsed results.
 *
 * Every string that came out of the file is rendered through `inert()`, and
 * nothing here opens a fenced code block.
 */

import {
    effectiveMode,
    inert,
    LABEL_DEFAULTS,
    writeDuration,
    type ConfigBefore,
    type ConfigError,
    type FieldDescription,
    type MappableMeaning,
    type ConfigResult,
    type RepositoryConfig,
} from "@hiero-hackers/automation-core/author";
import { DESCRIBED, fileValues, standings, type Act, type Standing, type State } from "./acts.ts";
import { compare, type Described, type Difference, type Line } from "./compare.ts";

/** Two spaces a level, the indentation every example in `docs/` uses. */
const indent = (depth: number): string => "  ".repeat(depth);

const bullet = (depth: number, text: string): string => `${indent(depth)}- ${text}`;

/** The heading and the closing line, so the two bodies are recognisably one report. */
const TITLE = "### `sdk-automations.yml` — what this pull request would mean";
const FOOTER = "Read on the default branch, this changes nothing until it merges.";
const MAX_COMMENT_CHARS = 12_000;
const MAX_REPORTED_ERRORS = 100;
const SHORTENED = "_Report shortened to fit in a GitHub comment._";

/** The lines as one body. Blank entries are markdown's paragraph breaks. */
const join = (lines: readonly string[]): string => lines.join("\n");

/** `text` up to `end`, on a whole character and never inside an escape. */
function cut(text: string, end: number): string {
    let at = Math.max(0, Math.min(end, text.length));
    if (text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff) at -= 1;
    while (text[at - 1] === "\\") at -= 1;
    return text.slice(0, at);
}

/** The part of a body a reader opens: its one-line label, and what it holds. */
interface Fold {
    readonly summary: string;
    readonly body: string;
}

const CLOSE_FOLD = "\n\n</details>";

/** The body within GitHub's limit. A fold is cut before anything above it, and always closed. */
function fitComment(head: string, fold: Fold | null = null): string {
    const opening = fold === null ? "" : `\n\n<details>\n<summary>${fold.summary}</summary>\n\n`;
    const folded = fold === null ? "" : `${opening}${fold.body}${CLOSE_FOLD}`;
    const whole = `${head}${folded}\n\n${FOOTER}`;
    if (whole.length <= MAX_COMMENT_CHARS) return whole;

    const ending = `\n\n${SHORTENED}\n\n${FOOTER}`;
    const room = MAX_COMMENT_CHARS - ending.length;
    const left = room - head.length - opening.length - CLOSE_FOLD.length;
    if (fold === null || left <= 0) return `${cut(head, room)}${ending}`;
    return `${head}${opening}${cut(fold.body, left)}${CLOSE_FOLD}${ending}`;
}

/** One settings value as text. `null` is a written absence, shown as `unset`. */
function scalar(value: unknown): string {
    if (value === null) return "unset";
    if (typeof value === "string") return inert(value);
    if (typeof value === "boolean" || typeof value === "number") return String(value);
    return inert(String(value));
}

function isGroup(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Why a block that holds keys is off all the same (D285). */
const LACKS_ENABLED = "written without `enabled: true`";

/**
 * A resolved settings block as a nested list, recursive because blocks are. A duration
 * is HELD in hours; its description names it, and it prints in the maintainer's spelling.
 */
function tree(
    group: Readonly<Record<string, unknown>>,
    depth: number,
    fields?: Readonly<Record<string, FieldDescription>>,
): readonly string[] {
    return Object.entries(group).flatMap(([key, value]) => {
        const name = inert(key);
        const field = fields?.[key];
        if (isGroup(value) && value["lacksEnabled"] === true) {
            return [bullet(depth, `${name}: off, ${LACKS_ENABLED}`)];
        }
        if (isGroup(value)) return [bullet(depth, name), ...tree(value, depth + 1, field?.fields)];
        if (Array.isArray(value)) {
            const entries = (value as readonly unknown[]).map(scalar);
            return [
                bullet(depth, `${name}: ${entries.length === 0 ? "none" : entries.join(", ")}`),
            ];
        }
        if (field?.kind === "duration" && typeof value === "number") {
            return [bullet(depth, `${name}: ${writeDuration(value)}`)];
        }
        return [bullet(depth, `${name}: ${scalar(value)}`)];
    });
}

/** The labels an enabled capability may set, under the spelling in force, and how each is defined if missing (D204). */
function labelsSetBy(
    config: RepositoryConfig,
    meanings: readonly MappableMeaning[],
): readonly string[] {
    if (meanings.length === 0) return [];
    return [
        bullet(1, "labels it may set"),
        ...meanings.map((meaning) => {
            const spelling = config.mappings.labels[meaning] ?? LABEL_DEFAULTS[meaning].name;
            return bullet(
                2,
                `${inert(spelling)} — ${meaning}; defined #${LABEL_DEFAULTS[meaning].color} if the repository lacks it`,
            );
        }),
    ];
}

/** The mode one capability runs in and where it came from, so no reader resolves the inheritance. */
function modeLine(config: RepositoryConfig, name: string): string {
    const { mode, source } = effectiveMode(config, name);
    return `${mode} (${source === "stated" ? "stated on its block" : "inherited from the file"})`;
}

/** Every capability the file switched on, with its mode and what its block resolved to. */
function capabilities(config: RepositoryConfig): readonly string[] {
    const on = Object.entries(config.capabilities).filter(([, block]) => block.enabled);
    const lines = on.flatMap(([name, block]) => {
        const settings = tree(block.settings, 1, DESCRIBED[name]);
        const labels = labelsSetBy(config, block.labels ?? []);
        const heading = `${inert(name)} — on, ${modeLine(config, name)}`;
        return settings.length === 0 && labels.length === 0
            ? [bullet(0, `${heading}, no settings`)]
            : [bullet(0, heading), ...settings, ...labels];
    });
    return [
        "**Capabilities**",
        "",
        ...(lines.length === 0 ? [bullet(0, "none — this file enables no capability")] : lines),
    ];
}

/** Two enabled blocks that disagree: a triage queue whose issues can still be claimed. */
function claimableInTriage(config: RepositoryConfig): readonly string[] {
    const triage = config.capabilities["triageQueue"];
    const assignment = config.capabilities["assignment"];
    if (triage?.enabled !== true || assignment?.enabled !== true) return [];
    const autoAssign = assignment.settings["autoAssign"];
    if (!isGroup(autoAssign) || autoAssign["enabled"] !== true) return [];
    const listed = (key: string): readonly unknown[] => {
        const value = autoAssign[key];
        return Array.isArray(value) ? (value as readonly unknown[]) : [];
    };
    const required = listed("claimableOnlyWhen");
    const held =
        listed("notClaimableWhen").includes("awaitingTriage") ||
        (required.length > 0 && !required.includes("awaitingTriage"));
    if (held) return [];
    return [
        "triageQueue puts a new issue in the triage queue, but assignment lets it be claimed there. " +
            "Adding `awaitingTriage` to `capabilities.assignment.autoAssign.notClaimableWhen` holds claims until triage.",
    ];
}

/** What a reviewer may not have meant: a block left off by a missing key, a backlog, a disagreement. */
function worthChecking(
    config: RepositoryConfig,
    stood: readonly Standing[],
    difference: Difference | null,
): readonly string[] {
    const lacking = stood
        .flatMap((standing) => standing.lacking)
        .map((key) => `\`${key}\` is ${LACKS_ENABLED}, so it is off.`);
    const backlog =
        difference?.startsWriting === true && config.since === undefined
            ? [
                  "Something starts writing and the file states no `since`, so the first sweep acts on everything " +
                      "already open. A `since` date leaves older pull requests alone and starts every idle clock that day.",
              ]
            : [];
    const notes = [...lacking, ...backlog, ...claimableInTriage(config)];
    if (notes.length === 0) return [];
    return ["", "**Worth checking**", "", ...notes.map((note) => bullet(0, note))];
}

/** The `mappings:` section, family by family; a parsed document always carries the labels (D203). */
function mappings(config: RepositoryConfig): readonly string[] {
    const families = Object.entries(config.mappings).filter(
        ([, family]) => Object.keys(family).length > 0,
    );
    if (families.length === 0) return ["**Mappings** — none."];
    return [
        "**Mappings**",
        "",
        ...families.flatMap(([family, spellings]) => [
            bullet(0, family),
            ...Object.entries(spellings as Readonly<Record<string, string>>).map(
                ([meaning, spelling]) => bullet(1, `${inert(meaning)}: ${inert(spelling)}`),
            ),
        ]),
    ];
}

function principals(config: RepositoryConfig): readonly string[] {
    const declared = Object.entries(config.principals);
    if (declared.length === 0) return [];
    return [
        "",
        "**Principals**",
        "",
        ...declared.map(([name, handle]) => bullet(0, `${inert(name)}: ${inert(handle)}`)),
    ];
}

/** The file's `since`, when it states one, so a reviewer sees what it holds back (D255). */
function since(config: RepositoryConfig): readonly string[] {
    if (config.since === undefined) return [];
    return [
        `**Since** — ${config.since} (UTC); idle clocks start that day, and a pull request untouched since before it is left alone`,
        "",
    ];
}

const REHEARSED = " _(rehearsed, nothing written)_";

const STATE_WORD: Readonly<Record<State, string>> = {
    writing: "writing",
    rehearsing: "rehearsing",
    off: "off",
};

/** One sentence with the key that switches it on; a rehearsed one says so. */
const actLine = (act: Act, written: boolean): string =>
    bullet(0, `${act.text} — \`${act.key}\`${written ? "" : REHEARSED}`);

/** A capability whose state moves, with where it came from or where it lands. */
function stateLine(line: Extract<Line, { kind: "state" }>): string {
    const rose = line.to !== "off" && line.from !== "writing";
    const other = rose
        ? `It was ${STATE_WORD[line.from]}.`
        : line.to === "off"
          ? "It will be off."
          : "It rehearses instead.";
    const moved = rose ? `starts ${STATE_WORD[line.to]}` : `stops ${STATE_WORD[line.from]}`;
    return bullet(0, `${inert(line.name)} ${moved}. ${other}`);
}

/** One line under Starts, Changes or Stops; a changed sentence carries the one it replaces. */
function differenceLine(line: Line): readonly string[] {
    if (line.kind === "state") return [stateLine(line)];
    if (line.kind === "value") {
        const moved = line.worded ? "reworded" : `${line.from} → ${line.to}`;
        return [bullet(0, `\`${line.key}\`: ${moved}${line.written ? "" : REHEARSED}`)];
    }
    const sentence = actLine(line.act, line.written);
    return line.was === undefined ? [sentence] : [sentence, bullet(1, `was: ${line.was}`)];
}

function differenceSection(name: string, lines: readonly Line[]): readonly string[] {
    if (lines.length === 0) return ["", `**${name}** — nothing.`];
    return ["", `**${name}**`, "", ...lines.flatMap(differenceLine)];
}

/** A close or a release a reviewer should not have to find in a list. */
const HEADS_UP: Readonly<Record<NonNullable<Difference["graver"]>, string>> = {
    begins: "**After this merges the Action closes pull requests or unassigns people where it does not today.**",
    moves: "**After this merges the Action closes pull requests or unassigns people on a different clock.**",
};

/** Whether the two files differ in nothing the Action does. */
const same = ({ starts, changes, stops }: Difference): boolean =>
    starts.length + changes.length + stops.length === 0;

/** What the pull request starts, changes and stops, the gravest line first. */
function changed(difference: Difference): readonly string[] {
    const { starts, changes, stops, graver } = difference;
    if (same(difference)) return ["", "Nothing the Action does would change."];
    return [
        ...(graver === null ? [] : ["", HEADS_UP[graver]]),
        ...differenceSection("Starts", starts),
        ...differenceSection("Changes", changes),
        ...differenceSection("Stops", stops),
    ];
}

/** Every sentence of every capability that is on, a close or a release first. */
function everyAct(stood: readonly Standing[]): readonly string[] {
    const on = stood.filter((standing) => standing.state !== "off");
    const told = on.flatMap((standing) =>
        standing.acts.map((act) => ({ act, written: standing.state === "writing" })),
    );
    const grave = told.filter(({ act }) => act.destructive);
    const rest = told.filter(({ act }) => !act.destructive);
    return [...grave, ...rest].map(({ act, written }) => actLine(act, written));
}

/** Each capability the file writes a block for: writing, rehearsing or off, and the reason. */
function onceMerged(stood: readonly Standing[]): readonly string[] {
    if (stood.length === 0) return [];
    return [
        "",
        "**Once merged**",
        "",
        "| Capability | State | Why |",
        "|---|---|---|",
        ...stood.map(
            ({ name, state, why }) => `| ${inert(name)} | ${STATE_WORD[state]} | ${why} |`,
        ),
    ];
}

const describe = (config: RepositoryConfig): Described => ({
    standings: standings(config),
    values: fileValues(config),
});

/**
 * The file a comparison is made against, or `null` where there is none to make.
 * A rejected one runs nothing, and its values are left out so none reads as added.
 */
function earlier(before: ConfigBefore, after: Described): Described | null {
    if (!before.compared) return null;
    return before.result.ok
        ? describe(before.result.config)
        : { standings: [], values: after.values };
}

/** Why GitHub holds no test merge to compare with, as the opening paragraph says it. */
const NO_MERGE = {
    conflicting:
        "This branch does not merge cleanly yet, so this describes its own copy of the file and cannot say what would change.",
    mergeUnknown:
        "GitHub has not yet worked out whether this branch merges, so this describes its own copy of the file and cannot yet say what would change.",
} as const;

/** The opening paragraph: what was read, and what it was compared with or why with nothing. */
function opening(revision: string, before: ConfigBefore): string {
    const parses = `The file at \`${revision}\` parses.`;
    if (!before.compared) {
        return before.why === "notDefaultBranch"
            ? `${parses} This pull request targets ${inert(before.branch)}, and the file is read on the default branch, ` +
                  "so merging it changes nothing the Action does. This describes its own copy of the file."
            : `${parses} ${NO_MERGE[before.why]}`;
    }
    const base = `${inert(before.branch)} at \`${before.commit}\``;
    const against = before.result.ok
        ? `Compared with the file on ${base}.`
        : `The file on ${base} is rejected, so nothing runs today and everything here would start.`;
    const stale = before.stale
        ? ` ${inert(before.branch)} has changed the file since, and this compares with the older one until this branch gets a new commit.`
        : "";
    return `${parses} ${against}${stale}`;
}

/** The whole file as the Action would read it: what a reader opens the fold for. */
function wholeFile(config: RepositoryConfig, told: readonly string[]): string {
    return join([
        ...(told.length === 0 ? [] : ["**What it does**", "", ...told, ""]),
        `**Mode** — ${config.mode}, the most any capability may do`,
        "",
        ...since(config),
        ...capabilities(config),
        "",
        ...mappings(config),
        ...principals(config),
    ]);
}

const APPLIES = "Read it carefully: it applies as soon as this pull request merges.";

/** Whether merging could change what the Action does: never into another branch, or with no difference. */
function applies(before: ConfigBefore, difference: Difference | null): boolean {
    if (difference !== null) return !same(difference);
    return before.compared || before.why !== "notDefaultBranch";
}

/** What merging this file would change, or do where there is nothing to compare it with. */
export function renderConfiguration(
    revision: string,
    config: RepositoryConfig,
    before: ConfigBefore,
): string {
    const after = describe(config);
    const stood = after.standings;
    const was = earlier(before, after);
    const difference = was === null ? null : compare(was, after);
    const told = everyAct(stood);
    const does = told.length === 0 ? [] : ["", "**What it does**", "", ...told];

    const head = join([
        TITLE,
        "",
        opening(revision, before),
        ...(applies(before, difference) ? ["", APPLIES] : []),
        ...(difference === null ? does : changed(difference)),
        ...worthChecking(config, stood, difference),
        ...onceMerged(stood),
    ]);
    const unchanged =
        difference === null || difference.unchanged === 0
            ? ""
            : ` — ${String(difference.unchanged)} unchanged`;
    return fitComment(head, {
        summary: `Everything this file does${unchanged}`,
        body: wholeFile(config, difference === null ? [] : told),
    });
}

const lastSegment = (path: string): string => path.slice(path.lastIndexOf(".") + 1);

/** Everything above the key itself, with the separating dot, or `""` at the root. */
const enclosing = (path: string): string => path.slice(0, path.lastIndexOf(".") + 1);

/**
 * Is `inner` a consequence of `outer` rather than a mistake of its own? The
 * relation is the inheritance the settings cascade walks (D147).
 */
function inherits(inner: ConfigError, outer: ConfigError): boolean {
    if (inner.path === null || outer.path === null || inner.path === outer.path) return false;
    return (
        lastSegment(inner.path) === lastSegment(outer.path) &&
        enclosing(inner.path).startsWith(enclosing(outer.path)) &&
        enclosing(inner.path).length > enclosing(outer.path).length
    );
}

/**
 * Document order: the whole-document problems first, then everything the
 * parser could place, then whatever it could not.
 */
function documentOrder(errors: readonly ConfigError[]): readonly ConfigError[] {
    const rank = (error: ConfigError): number =>
        error.path === null ? 0 : error.line === undefined ? 2 : 1;
    return [...errors].sort((a, b) => rank(a) - rank(b) || (a.line ?? 0) - (b.line ?? 0));
}

/** One error's sentence, without saying the path twice (D77). */
function sentence(error: ConfigError): string {
    const message = error.message;
    const prefix = error.path === null ? null : `${error.path}: `;
    return inert(
        prefix !== null && message.startsWith(prefix) ? message.slice(prefix.length) : message,
    );
}

function line(error: ConfigError): string {
    const where = error.line === undefined ? "" : `line ${String(error.line)} — `;
    const path = error.path === null ? "" : `${inert(error.path)}: `;
    return bullet(0, `${where}${path}${sentence(error)}`);
}

/**
 * The error a consequence followed from, or `null` when it is its own. At most
 * one cause can enclose a given error, so a `find` is the whole answer.
 */
function causeOf(error: ConfigError, causes: readonly ConfigError[]): ConfigError | null {
    return causes.find((cause) => inherits(error, cause)) ?? null;
}

/** Why the file was rejected, one line each, with the cascade folded up. */
export function renderRejection(revision: string, errors: readonly ConfigError[]): string {
    const omitted = Math.max(0, errors.length - MAX_REPORTED_ERRORS);
    const ordered = documentOrder(errors.slice(0, MAX_REPORTED_ERRORS));
    const causes = ordered.filter((error) => !ordered.some((other) => inherits(error, other)));

    const lines = causes.flatMap((cause) => {
        const followers = ordered.filter((error) => causeOf(error, causes) === cause);
        return followers.length === 0
            ? [line(cause)]
            : [line(cause), bullet(1, `and ${String(followers.length)} places that inherit it`)];
    });

    return fitComment(
        join([
            TITLE,
            "",
            `The file at \`${revision}\` is rejected, so the App would read no configuration from it ` +
                "at all — one error anywhere rejects the whole document.",
            "",
            ...(omitted === 0 ? [] : [bullet(0, `${String(omitted)} more errors not shown`), ""]),
            ...lines,
        ]),
    );
}

/** The body for whichever half of the result came back. */
export function renderReport(revision: string, result: ConfigResult, before: ConfigBefore): string {
    return result.ok
        ? renderConfiguration(revision, result.config, before)
        : renderRejection(revision, result.errors);
}
