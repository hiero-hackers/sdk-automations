/**
 * Nothing in the shipped packages is declared for nobody: every exported name
 * and every callable member has a use in their `src`, tests not counted. Read
 * through the compiler, importing no package (D85). One invariant per file (D89).
 */

import * as ts from "typescript/sync";
import { afterAll, describe, expect, it } from "vitest";
import { join, relative } from "node:path";
import { normalizeRepoPath, repoRoot, sourceFiles, workspacePackages } from "./repository.ts";
import { projectOf, projectOver, unusedIn } from "./unused-exports.ts";

/** The packages the Action is built from; the `dev/` ones are tools, and their uses do not count. */
const SHIPPED = workspacePackages().filter((name) => !name.startsWith("packages/dev/"));

/** Used from outside `src` on purpose, each with who uses it. */
const KEPT: Readonly<Record<string, string>> = {
    "packages/core/src/author/testing.ts: fullestValidSettings": "a capability author's tests",
    "packages/core/src/author/testing.ts: subsets": "a capability author's tests",
    "packages/core/src/capability/declaration.ts: validateCapabilityDeclarations":
        "the capabilities package's boundary test",
    "packages/core/src/capability/facts.ts: isOpen":
        "a capability author, through the author barrel",
    "packages/core/src/capability/guards.ts: skipped": "a capability author; the lab's protocols",
    "packages/core/src/config/document.ts: lineOfPath":
        "its own tests, which walk the path-to-line rule",
    "packages/core/src/config/schema.ts: MappingSectionKey": "the editor schema the checks render",
    "packages/core/src/config/schema.ts: OpenMappingFamily": "the union its array derives (D76)",
    "packages/core/src/config/schema.ts: TopLevelKey": "the editor schema the checks render",
    "packages/core/src/github/allowance.ts: Allowance.spent": "the tests' read of what a run spent",
    "packages/core/src/intents/intent.ts: idempotencyOf":
        "the capabilities package's boundary test",
    "packages/core/src/safety/world.ts: assertedWorld": "core's own rule tests",
    "packages/core/src/workflow/causes.ts: ClosureCause": "the union its array derives (D76)",
    "packages/core/src/workflow/reference.ts: applyIssueTransition":
        "the transition tests' reference model",
    "packages/core/src/workflow/reference.ts: applyPrTransition":
        "the transition tests' reference model",
    "packages/core/src/workflow/reference.ts: applyReopen": "the transition tests' reference model",
};

/** Used by nothing in `src`, and not yet ruled on. An entry leaves when its code goes or gains a use. */
const UNUSED: readonly string[] = [
    "packages/core/src/capability/factory.ts: intentFactoryFor",
    "packages/core/src/seams.ts: ReadBack.labels",
    "packages/runtime/src/adapter/client/contract.ts: GitHubHttpClient.latestRateLimit",
];

const LISTED = new Set([...Object.keys(KEPT), ...UNUSED]);

/** The compiler options the shipped packages share, as far as resolving a name needs them. */
const OPTIONS: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
};

/** One compiler session for the file; it is a process, so it is closed when the tests end. */
const compiler = new ts.API();
afterAll(() => compiler.close());

const inShippedSource = (path: string): boolean =>
    SHIPPED.some((name) => path.startsWith(`${name}/src/`));

/** Every unused name in the shipped `src`, as one program: a workspace import resolves to source. */
function shippedUnused(): string[] {
    const roots = sourceFiles(["src"]).filter(inShippedSource);
    const project = projectOf(
        compiler,
        roots.map((path) => join(repoRoot, path)),
        OPTIONS,
    );
    return unusedIn(project, (fileName) => {
        const path = normalizeRepoPath(relative(repoRoot, fileName));
        return inShippedSource(path) ? path : undefined;
    });
}

describe("every shipped name has a use in src", () => {
    const unused = shippedUnused();

    it("names none outside the two lists", () => {
        expect(unused.filter((name) => !LISTED.has(name))).toEqual([]);
    });

    it("lists none that has gained a use or gone", () => {
        expect([...LISTED].filter((name) => !unused.includes(name))).toEqual([]);
    });
});

/** The scan over sources held in memory, every file measured under its own name. */
function unusedOver(sources: Readonly<Record<string, string>>): string[] {
    return unusedIn(projectOver(compiler, sources), (fileName) => fileName.slice(1));
}

describe("what the scan counts as a use", () => {
    const MADE = [
        "export function called(): void {}",
        "export function idle(): void {}",
        "export function again(): void { again(); }",
    ].join("\n");

    it("names an export that a barrel, a comment and its own body are the only ones to name", () => {
        const unused = unusedOver({
            "/made.ts": MADE,
            "/index.ts": 'export { called, idle, again } from "./made.ts";',
            "/main.ts": '// idle is the way back\nimport { called } from "./index.ts";\ncalled();',
        });

        expect(unused).toEqual(["made.ts: again", "made.ts: idle"]);
    });

    const LEDGER = [
        "export class Ledger {",
        "    record(): void {}",
        "    open(): void {}",
        "}",
        "export interface Seams {",
        "    now: () => number;",
        "    stop?: () => void;",
        "    name: string;",
        "}",
    ].join("\n");

    it("names a member nobody calls, and a field that calls nothing is not its business", () => {
        const unused = unusedOver({
            "/ledger.ts": LEDGER,
            "/main.ts": [
                'import { Ledger, type Seams } from "./ledger.ts";',
                "const run = (seams: Seams): number => seams.now();",
                "new Ledger().record();",
                "run({ now: () => 0, name: '' });",
            ].join("\n"),
        });

        expect(unused).toEqual(["ledger.ts: Ledger.open", "ledger.ts: Seams.stop"]);
    });

    it.each([
        [
            "read off a narrower type",
            "const narrow: { open(): void } = new Ledger();\nnarrow.open();",
            ["ledger.ts: Ledger.record"],
        ],
        ["destructured", "const { open } = new Ledger();\nopen();", ["ledger.ts: Ledger.record"]],
        [
            "spread into a literal, with every other",
            "export const carried = { ...new Ledger() };",
            [],
        ],
        ["asserted to another type, with every other", "void (new Ledger() as unknown);", []],
    ])("counts a member %s", (_how, use, left) => {
        const unused = unusedOver({
            "/ledger.ts": "export class Ledger {\n    record(): void {}\n    open(): void {}\n}",
            "/main.ts": `import { Ledger } from "./ledger.ts";\n${use}`,
        });

        expect(unused.filter((name) => name.startsWith("ledger.ts"))).toEqual(left);
    });
});
