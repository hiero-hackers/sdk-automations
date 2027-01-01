/** The tree is bare bones: the ceilings the `docstrings` skill states, enforced. One invariant per `it` (D89). */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lines, REGISTER, repoRoot, repositoryFiles, sourceFiles } from "./repository.ts";

const HEADER_LINES = 6;
const DECLARATION_LINES = 3;
const FIELD_LINES = 1;
const COMMENT_SHARE = 0.25;
/** A file may always carry this many comment lines, whatever its size: a header. */
const SHARE_FLOOR_LINES = 6;
const REGISTER_WORDS = 100;
/** A README is a page: the tree it would describe has one home (D181). */
const README_LINES = 60;
/** The root README is the product's front page: it shows each feature at work, with a picture. */
const ROOT_README_LINES = 200;

/** The first register row the hundred-word rule reaches; earlier rows are never edited. */
const FIRST_ENFORCED_ROW = 147;

const DESIGN_SECTIONS = [
    "What the output looks like",
    "What the config looks like",
    "How it works",
    "Verified by",
];

const NARRATIVE = [
    /\bused to\b/i,
    /\bthe study\b/i,
    /\bbefore this\b/i,
    /\bafter this\b/i,
    /\bpacket\b/i,
    /\bsession\b/i,
    /\b(?:19|20)\d{2}\b/,
];

/** The corpus: every package source file this branch touched. */
function sourceTree(): string[] {
    return sourceFiles(["src"]);
}

function read(path: string): string {
    return readFileSync(join(repoRoot, path), "utf8");
}

function words(text: string): number {
    return text.split(/\s+/).filter(Boolean).length;
}

/** A comment block, with the delimiters stripped and the blank `*` lines dropped. */
interface Comment {
    readonly kind: "header" | "declaration" | "field";
    readonly at: number;
    readonly text: readonly string[];
}

const DECLARATION_START =
    /^(?:export|import|declare|abstract|async|function|const|let|var|class|interface|type|enum|namespace)\b/;

/** A property of an interface, a type literal or an object literal. */
const PROPERTY = /^(?:readonly\s+)?(?:\[[^\]]+\]|"[^"]+"|'[^']+'|[A-Za-z_$][\w$]*)\??\s*(?::|,$|$)/;

function bodyOf(line: string, opening: boolean): string {
    return line
        .trim()
        .replace(/\*+\/\s*$/, "")
        .replace(opening ? /^\/\*+/ : /^\*+/, "")
        .replace(/^\*+/, "")
        .replace(/^\/$/, "")
        .trim();
}

function closesOn(line: string, opening: boolean): boolean {
    const trimmed = line.trim();
    return opening ? trimmed.slice(2).includes("*/") : trimmed.includes("*/");
}

/**
 * Every comment in a file, classified: the header is the first block above any
 * import, a comment immediately above an indented property is a field comment,
 * and everything else is a declaration docstring.
 */
function comments(text: string): Comment[] {
    const source = lines(text);
    const found: Comment[] = [];
    let code = false;
    let index = 0;

    const kindAfter = (end: number): "declaration" | "field" => {
        for (let next = end + 1; next < source.length; next += 1) {
            const line = source[next] ?? "";
            const trimmed = line.trim();
            if (trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("/*")) continue;
            const nested = line.startsWith(" ") || line.startsWith("\t");
            const property = !DECLARATION_START.test(trimmed) && PROPERTY.test(trimmed);
            return nested && property ? "field" : "declaration";
        }
        return "declaration";
    };

    while (index < source.length) {
        const trimmed = (source[index] ?? "").trim();
        if (trimmed === "") {
            index += 1;
            continue;
        }
        if (trimmed.startsWith("//")) {
            const start = index;
            const run: string[] = [];
            while (index < source.length && (source[index] ?? "").trim().startsWith("//")) {
                run.push((source[index] ?? "").trim().replace(/^\/+/, "").trim());
                index += 1;
            }
            found.push({ kind: kindAfter(index - 1), at: start + 1, text: run.filter(Boolean) });
            continue;
        }
        if (!trimmed.startsWith("/*")) {
            code = true;
            index += 1;
            continue;
        }
        const start = index;
        const text_: string[] = [];
        while (index < source.length) {
            const line = source[index] ?? "";
            const body = bodyOf(line, index === start);
            if (body !== "") text_.push(body);
            const done = closesOn(line, index === start);
            index += 1;
            if (done) break;
        }
        const kind = code || found.length > 0 ? kindAfter(index - 1) : "header";
        found.push({ kind, at: start + 1, text: text_ });
    }
    return found;
}

/** The ceiling each kind of comment answers to. */
const CEILING: Readonly<Record<Comment["kind"], number>> = {
    header: HEADER_LINES,
    declaration: DECLARATION_LINES,
    field: FIELD_LINES,
};

function overlongComments(text: string, kind: Comment["kind"]): string[] {
    return comments(text)
        .filter((comment) => comment.kind === kind && comment.text.length > CEILING[kind])
        .map((comment) => `line ${comment.at}: ${comment.text.length} lines`);
}

/** Comment and non-blank line counts, delimiters counted. */
function commentCount(text: string): { readonly comment: number; readonly nonBlank: number } {
    const source = lines(text);
    let block = false;
    let comment = 0;
    let nonBlank = 0;
    for (const line of source) {
        const trimmed = line.trim();
        if (trimmed === "") continue;
        nonBlank += 1;
        if (block) {
            comment += 1;
            if (trimmed.includes("*/")) block = false;
            continue;
        }
        if (trimmed.startsWith("//")) {
            comment += 1;
            continue;
        }
        if (trimmed.startsWith("/*")) {
            comment += 1;
            if (!closesOn(trimmed, true)) block = true;
        }
    }
    return { comment, nonBlank };
}

/** Over the share, and over the floor that lets a small file keep its header. */
function overShare(text: string): boolean {
    const { comment, nonBlank } = commentCount(text);
    return comment > Math.max(SHARE_FLOOR_LINES, COMMENT_SHARE * nonBlank);
}

/** A lab run id, `2026-07-23T19-36-29-346Z#13` — evidence, not history. */
const RUN_ID = /\d{4}-\d{2}-\d{2}T[\d.-]+Z(?:#[^\s`)]+)?/g;

/** History is git's: the words a comment may not say, and any four-digit year outside a run id. */
function narrative(text: string): string[] {
    return comments(text).flatMap((comment) =>
        comment.text
            .filter((line) => NARRATIVE.some((pattern) => pattern.test(line.replace(RUN_ID, ""))))
            .map((line) => `line ${comment.at}: ${line}`),
    );
}

/** The rows the hundred-word rule reaches, with their word counts. */
function registerRows(text: string): (readonly [string, number])[] {
    return lines(text)
        .map((line) => ({ line, id: /^\| D(\d+) \|/.exec(line) }))
        .filter(({ id }) => id !== null && Number(id[1]) >= FIRST_ENFORCED_ROW)
        .map(({ line, id }) => [`D${id?.[1] ?? ""}`, words(line)] as const);
}

/** Every capability design page: the proposals and the ones beside their code. */
function designPages(): string[] {
    return repositoryFiles().filter(
        (path) =>
            (path.startsWith("packages/capabilities/proposals/") && path.endsWith(".md")) ||
            /^packages\/capabilities\/src\/[^/]+\/design\.md$/.test(path),
    );
}

/** The root README and every one under a package. `CONTRIBUTING.md` is not a README. */
function isReadme(path: string): boolean {
    return path === "README.md" || (path.startsWith("packages/") && path.endsWith("/README.md"));
}

function readmePages(): string[] {
    return repositoryFiles().filter(isReadme);
}

/** The lines a reader sees, as `wc -l` counts them: the trailing newline ends none. */
function lineCount(text: string): number {
    return lines(text.replace(/\n+$/, "")).length;
}

function ceilingOf(path: string): number {
    return path === "README.md" ? ROOT_README_LINES : README_LINES;
}

/** Each page over its ceiling, named with the count that put it there. */
function overlongPages(pages: readonly (readonly [string, string])[]): string[] {
    return pages
        .map(([path, text]) => [path, lineCount(text)] as const)
        .filter(([path, count]) => count > ceilingOf(path))
        .map(([path, count]) => `${path}: ${String(count)}`);
}

function sectionsOf(text: string): string[] {
    return lines(text)
        .filter((line) => line.startsWith("## "))
        .map((line) => line.slice(3).trim());
}

/** The pages carrying a not-built banner or a checked-against line. */
function banneredPages(pages: readonly (readonly [string, string])[]): string[] {
    return pages
        .filter(([, text]) => /Not built yet|Checked against/.test(text))
        .map(([path]) => path);
}

const FIXTURES = {
    header: `/**
 * One.
 * Two.
 * Three.
 * Four.
 * Five.
 * Six.
 * Seven.
 */
export const A = 1;
`,
    declaration: `/** The header. */

/**
 * One.
 * Two.
 * Three.
 * Four.
 */
export const A = 1;
`,
    field: `/** The header. */

export interface A {
    /**
     * One.
     * Two.
     */
    readonly b: string;
}
`,
    inline: `/** The header. */

// One.
// Two.
// Three.
// Four.
export const A = 1;
`,
    fieldRun: `/** The header. */

export interface A {
    // One.
    // Two.
    readonly b: string;
}
`,
    share: `/** The header. */

/** What A0 is. */
/** And more about A0. */
export const A0 = 0;

/** What A1 is. */
/** And more about A1. */
export const A1 = 1;

/** What A2 is. */
/** And more about A2. */
export const A2 = 2;

/** What A3 is. */
/** And more about A3. */
export const A3 = 3;
`,
    small: `/** The header. */
export const A = 1;
`,
    narrative: `/** The header. */

/** A used to be a string. */
export const A = 1;
`,
    year: `/** The header. */

/** Confirmed on 2026-09-12. */
export const A = 1;
`,
};

describe("a file header says what the file is and stops", () => {
    const files = sourceTree();

    it("finds the source files this branch changed", () => {
        expect(files.length).toBeGreaterThan(20);
    });

    it("holds every header to six lines", () => {
        const over = files.flatMap((file) =>
            overlongComments(read(file), "header").map((where) => `${file} ${where}`),
        );
        expect(over).toEqual([]);
    });

    it("catches a seven-line header", () => {
        expect(overlongComments(FIXTURES.header, "header")).not.toEqual([]);
    });
});

describe("a declaration docstring says what it does and one constraint", () => {
    it("holds every declaration docstring to three lines", () => {
        const over = sourceTree().flatMap((file) =>
            overlongComments(read(file), "declaration").map((where) => `${file} ${where}`),
        );
        expect(over).toEqual([]);
    });

    it("catches a four-line declaration docstring", () => {
        expect(overlongComments(FIXTURES.declaration, "declaration")).not.toEqual([]);
    });

    it("catches a four-line run of inline comments", () => {
        expect(overlongComments(FIXTURES.inline, "declaration")).not.toEqual([]);
    });
});

describe("a field comment is one line", () => {
    it("holds every one to a line", () => {
        const over = sourceTree().flatMap((file) =>
            overlongComments(read(file), "field").map((where) => `${file} ${where}`),
        );
        expect(over).toEqual([]);
    });

    it("catches a two-line field docstring", () => {
        expect(overlongComments(FIXTURES.field, "field")).not.toEqual([]);
    });

    it("catches a two-line field comment written with slashes", () => {
        expect(overlongComments(FIXTURES.fieldRun, "field")).not.toEqual([]);
    });
});

describe("a source file is a quarter comment at most", () => {
    it("holds every file under the share", () => {
        const over = sourceTree()
            .filter((file) => overShare(read(file)))
            .map((file) => {
                const { comment, nonBlank } = commentCount(read(file));
                return `${file} ${String(comment)}/${String(nonBlank)}`;
            });
        expect(over).toEqual([]);
    });

    it("catches a file that is mostly comment", () => {
        expect(overShare(FIXTURES.share)).toBe(true);
        expect(overShare(FIXTURES.small)).toBe(false);
    });
});

describe("no comment narrates history", () => {
    it("finds no narrative word in a changed source file", () => {
        const found = sourceTree().flatMap((file) =>
            narrative(read(file)).map((where) => `${file} ${where}`),
        );
        expect(found).toEqual([]);
    });

    it("catches a comment saying what something used to be", () => {
        expect(narrative(FIXTURES.narrative)).not.toEqual([]);
    });

    it("catches a dated comment", () => {
        expect(narrative(FIXTURES.year)).not.toEqual([]);
    });
});

describe("a register row is a hundred words", () => {
    const rows = registerRows(read(REGISTER));

    it("finds the rows the rule reaches", () => {
        expect(rows.length).toBeGreaterThan(5);
    });

    it("holds every one of them to the count", () => {
        expect(rows.filter(([, count]) => count > REGISTER_WORDS)).toEqual([]);
    });

    it("catches a row over the count", () => {
        const row = `| D147 | ${"word ".repeat(120)}| \`supported\` | Nothing. |`;
        expect(registerRows(row)).toEqual([["D147", expect.any(Number)]]);
        expect(registerRows(row)[0]?.[1]).toBeGreaterThan(REGISTER_WORDS);
    });
});

describe("a design page is four sections", () => {
    const pages = designPages();

    /** A walk that found nothing would pass the loop below in silence. */
    it("finds the design pages at all", () => {
        expect(pages.length).toBeGreaterThan(3);
    });

    it("holds each page to the section list, in order", () => {
        const wrong = pages
            .map((page) => [page, sectionsOf(read(page))] as const)
            .filter(([, sections]) => sections.join(" | ") !== DESIGN_SECTIONS.join(" | "))
            .map(([page, sections]) => `${page}: ${sections.join(" | ")}`);
        expect(wrong).toEqual([]);
    });

    it("catches a page with a section of its own", () => {
        const page = ["# a — b", "## What the output looks like", "## The pillar catalogue"].join(
            "\n",
        );
        expect(sectionsOf(page)).not.toEqual(DESIGN_SECTIONS);
    });

    it("carries no not-built banner and no checked-against line", () => {
        expect(banneredPages(pages.map((page) => [page, read(page)] as const))).toEqual([]);
    });

    it("catches a banner", () => {
        expect(
            banneredPages([
                ["a/design.md", "> **Not built yet:** the two writes."],
                ["b/design.md", "*Checked against the tree.*"],
                ["c/design.md", "## How it works"],
            ]),
        ).toEqual(["a/design.md", "b/design.md"]);
    });
});

describe("a README is a page", () => {
    const pages = readmePages();
    const pageOf = (count: number): string => `# Title\n${"a line\n".repeat(count - 1)}`;

    it("finds the root README and the packages'", () => {
        expect(pages).toContain("README.md");
        expect(pages.filter((page) => page !== "README.md").length).toBeGreaterThan(4);
    });

    it("holds the root to two hundred lines and a package's to sixty", () => {
        expect(overlongPages(pages.map((page) => [page, read(page)] as const))).toEqual([]);
    });

    it("exempts CONTRIBUTING.md, which no rule here reaches", () => {
        expect(pages).not.toContain("CONTRIBUTING.md");
        const over = ["README.md", "CONTRIBUTING.md", "packages/core/README.md"]
            .filter(isReadme)
            .map((path) => [path, pageOf(ROOT_README_LINES + 1)] as const);
        expect(overlongPages(over)).toEqual([
            `README.md: ${String(ROOT_README_LINES + 1)}`,
            `packages/core/README.md: ${String(ROOT_README_LINES + 1)}`,
        ]);
    });

    it("catches a README one line over", () => {
        expect(overlongPages([["packages/core/README.md", pageOf(README_LINES + 1)]])).toEqual([
            `packages/core/README.md: ${String(README_LINES + 1)}`,
        ]);
        expect(overlongPages([["packages/core/README.md", pageOf(README_LINES)]])).toEqual([]);
    });

    it("gives the root README its own ceiling", () => {
        expect(overlongPages([["README.md", pageOf(ROOT_README_LINES)]])).toEqual([]);
        expect(overlongPages([["README.md", pageOf(ROOT_README_LINES + 1)]])).toEqual([
            `README.md: ${String(ROOT_README_LINES + 1)}`,
        ]);
    });
});
