/**
 * The shipped `docs/examples/` files still parse, through the entry point the
 * shell uses (D82) and against the capability list the shell actually admits.
 * A documented example that stopped parsing — or that names a capability
 * nobody ships — would surface only as a maintainer's confusion.
 *
 * A repository check, not coverage: Stryker's sandbox is `core/`, so nothing
 * here can kill a mutant and the rejection corpus lives in core (D82, D85).
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import { parse as parseYaml } from "yaml";
import { MAPPING_SECTION_KEYS, parseConfigDocument } from "@hiero-hackers/automation-core";
import { declaredCapabilityNames, shippedCapabilities } from "./capabilities.ts";
import { SCHEMA_PATH } from "./editor-schema.ts";
import { admittedCapabilities, parseExample, snapshotPath, snapshotText } from "./examples.ts";
import { docsDir, exampleFiles, normalizeNewlines, repoRoot } from "./repository.ts";

const examplesDir = join(docsDir, "examples");

/** The declarations the parser judges a document against (`examples.ts`). */
const KNOWN = admittedCapabilities();

const parseText = (text: string, revision: string) =>
    parseConfigDocument(text, { revision, knownCapabilities: KNOWN });

const parse = parseExample;

const files = exampleFiles();

/** The whole configuration documents in a page: its yaml blocks, less the indented fragments of a workflow file. */
const configBlocks = (markdown: string): string[] =>
    [...normalizeNewlines(markdown).matchAll(/```yaml\n([\s\S]*?)```/g)]
        .map((m) => m[1]!)
        .filter((block) => !/^\s/.test(block));

/** What the parser refuses in a page's configuration blocks, each named by its place in the page. */
const refusedBlocks = (page: string, markdown: string): string[] =>
    configBlocks(markdown).flatMap((block, i) => {
        const named = `${page} block ${String(i + 1)}`;
        const result = parseText(block, named);
        return result.ok ? [] : result.errors.map((e) => `${named}: ${e.code} @ ${e.path}`);
    });

describe("the shipped examples", () => {
    /** A directory read that finds nothing passes every loop below in silence. */
    it("finds the examples at all", () => {
        expect(files.sort()).toEqual([
            "active.yml",
            "empty.yml",
            "full.yml",
            "inactivity.yml",
            "minimal.yml",
            "observe-only.yml",
            "report-first.yml",
        ]);
    });

    /** A derivation that finds nothing admits nothing, and silently. */
    it("reads the admitted capability list off the shipped capabilities", () => {
        expect(KNOWN.length).toBeGreaterThan(0);
        expect(KNOWN.map(({ name }) => name)).toEqual(declaredCapabilityNames());
    });

    /**
     * The declarations are read out of source text, so an expression that
     * matched nothing would admit every capability with no settings keys and
     * no required mappings — and every check below would pass in silence.
     * `triageQueue` is the capability that has both, so it is the one worth pinning.
     */
    it("reads each capability's declared settings keys and required mappings", () => {
        const triageQueue = KNOWN.find(({ name }) => name === "triageQueue");
        expect(Object.keys(triageQueue?.settings ?? {})).toEqual([
            "welcome",
            "lockUntilTriaged",
            "confirmUnlock",
            "requirements",
            "issueHeaderAndFooter",
        ]);
        expect(triageQueue?.requiredMappings).toEqual({ labels: ["awaitingTriage"] });
    });

    /**
     * The negative control for the list above: a name outside it is refused,
     * so a future example that configures an unshipped capability fails here
     * rather than in a maintainer's repository.
     *
     * The name has to be one NO capability will ever have (D8). This control
     * named `assignment` — a real design, unshipped on the day it was written —
     * and shipping that capability would have broken the test proving unknown
     * names are refused, which is a negative control that expires the moment it
     * matters.
     */
    it("refuses a capability the shell does not ship", () => {
        const invented = parseText(
            "schemaVersion: 2\ncapabilities:\n  neverShipped:\n    enabled: false\n",
            "invented",
        );
        expect(invented.ok ? [] : invented.errors.map((e) => e.code)).toEqual([
            "capabilityUnknown",
        ]);
    });

    /**
     * The negative controls for the two rules D84 added. Without them an
     * example could quietly stop exercising either — `observe-only.yml`
     * enables `triageQueue`, so dropping its `awaitingTriage` line is a one-word
     * edit away from a documented file the real shell refuses to parse.
     */
    /** D203: the meaning a capability requires is mapped by default, so the file parses. */
    it("accepts an enabled capability on the default spelling of the meaning it requires", () => {
        const unmapped = parseText(
            "schemaVersion: 2\ncapabilities:\n  triageQueue:\n    enabled: true\n",
            "unmapped",
        );
        expect(unmapped.ok ? unmapped.config.mappings.labels.awaitingTriage : unmapped.errors).toBe(
            "status: triage",
        );
    });

    it("refuses a settings key no capability declares", () => {
        const typo = parseText(
            "schemaVersion: 2\ncapabilities:\n  triageQueue:\n    enabled: false\n    annouce: true\n",
            "typo",
        );
        expect(typo.ok ? [] : typo.errors.map((e) => `${e.code} @ ${e.path}`)).toEqual([
            "unknownKey @ capabilities.triageQueue.annouce",
        ]);
    });

    it.each(files)("%s parses", (file) => {
        const result = parse(file);
        expect(result.ok ? [] : result.errors.map((e) => `${e.code} @ ${e.path}`)).toEqual([]);
    });

    it("the file with nothing in it is a repository in observe", () => {
        const empty = parse("empty.yml");
        expect(empty.ok && empty.config.mode).toBe("observe");
    });

    it("retains active in Core's configuration vocabulary", () => {
        const observe = parse("observe-only.yml");
        const active = parse("active.yml");
        expect(observe.ok && active.ok).toBe(true);
        if (!observe.ok || !active.ok) return;

        expect(observe.config.mode).toBe("observe");
        expect(active.config.mode).toBe("active");
        // Both carry every meaning: one spells `ready` its own way, the other runs on defaults.
        expect(Object.keys(active.config.mappings.labels)).toEqual(
            Object.keys(observe.config.mappings.labels),
        );
    });

    /** The recipe in installing.md: armed and active, and only the report writes. */
    it("report-first.yml holds every capability but the report to dry-run", () => {
        const example = parse("report-first.yml");
        expect(example.ok).toBe(true);
        if (!example.ok) return;
        const { mode, capabilities } = example.config;
        const held = Object.entries(capabilities).filter(([, block]) => block.mode === "dry-run");

        expect(mode).toBe("active");
        expect(capabilities.configReport).toMatchObject({ enabled: true });
        expect(capabilities.configReport?.mode).toBeUndefined();
        expect(held.map(([name]) => name).sort()).toEqual(
            Object.keys(capabilities)
                .filter((name) => name !== "configReport")
                .sort(),
        );
        expect(held.length).toBeGreaterThan(0);
    });

    it("a shipped capability may be configured while disabled", () => {
        const active = parse("active.yml");
        expect(active.ok).toBe(true);
        if (!active.ok) return;
        expect(active.config.capabilities.inactivity).toMatchObject({ enabled: false });
    });

    /**
     * The one example that shows everything: every shipped capability switched
     * on, every mapping family filled. A capability the registry gains and
     * this file does not is a capability the documentation never shows
     * configured — and the file's own comment claims completeness.
     */
    it("full.yml enables every shipped capability and fills every mapping family", () => {
        const full = parse("full.yml");
        expect(full.ok).toBe(true);
        if (!full.ok) return;
        const enabled = Object.entries(full.config.capabilities)
            .filter(([, block]) => block.enabled)
            .map(([name]) => name)
            .sort();
        expect(enabled).toEqual(KNOWN.map(({ name }) => name));
        for (const family of MAPPING_SECTION_KEYS) {
            expect(Object.keys(full.config.mappings[family]), family).not.toEqual([]);
        }
        expect(Object.keys(full.config.principals)).not.toEqual([]);
    });

    /**
     * The schedule-driven example enables nothing a webhook drives — a SUBSET,
     * not the whole scheduled list. Equality made the second capability on the
     * schedule a change to this file and to the example's own prose, which is
     * the opposite of what the example is showing: it is one repository's
     * choice, not the roster.
     */
    it("inactivity.yml enables only capabilities the schedule drives", () => {
        const scheduled = shippedCapabilities()
            .filter(({ triggers }) => triggers.every((t) => t.kind === "schedule"))
            .map(({ name }) => name);
        const example = parse("inactivity.yml");
        expect(example.ok).toBe(true);
        if (!example.ok) return;
        const enabled = Object.entries(example.config.capabilities)
            .filter(([, block]) => block.enabled)
            .map(([name]) => name);
        // An example that enabled nothing would satisfy any subset claim.
        expect(enabled).not.toEqual([]);
        expect(enabled.filter((name) => !scheduled.includes(name))).toEqual([]);
    });

    /** The installing page's configuration is a document a reader is told to copy, so the parser judges it too. */
    it("every configuration block in the installing page parses", () => {
        const installing = readFileSync(join(docsDir, "installing.md"), "utf8");
        expect(configBlocks(installing).length).toBeGreaterThan(0);
        expect(refusedBlocks("installing.md", installing)).toEqual([]);
    });

    /** A design page's blocks are the policies a reader copies from the capability table's link. */
    it("every configuration block in a capability's design page parses", () => {
        for (const { folder } of shippedCapabilities()) {
            const page = `${folder}/design.md`;
            const markdown = readFileSync(join(repoRoot, page), "utf8");
            expect(configBlocks(markdown).length, page).toBeGreaterThan(0);
            expect(refusedBlocks(page, markdown), page).toEqual([]);
        }
    });

    it("names the block a page gets wrong, and skips a workflow fragment", () => {
        const page = [
            "```yaml\ncapabilities:\n  inactivity:\n    enabled: true\n```",
            "```yaml\n    with:\n      mode: dry-run\n```",
            "```yaml\ncapabilities:\n  inactivity:\n    enabled: true\n    remindAfter: 30\n```",
        ].join("\n\n");

        expect(configBlocks(page)).toHaveLength(2);
        expect(refusedBlocks("a page", page)).toEqual([
            expect.stringMatching(/^a page block 2: \w+ @ .*remindAfter/),
        ]);
    });
});

/**
 * The editor schema accepts what the parser accepts.
 *
 * `docs.test.ts` holds the schema FILE to what the specs generate; this is the
 * other half, and the only one that could catch a generated schema that is
 * valid JSON Schema and wrong — a capability's settings rendered as the wrong
 * type, an `additionalProperties` a level too high. A maintainer whose editor
 * underlines a documented example has been told a lie by the file we ship.
 *
 * `ajv` through its 2020-12 entry point, because the schema declares that
 * draft. A real validator rather than a hand-rolled walk: the point of the
 * check is that the SAME software the maintainer's editor runs agrees.
 */
describe("the editor schema accepts the shipped examples", () => {
    const schema = JSON.parse(readFileSync(join(repoRoot, SCHEMA_PATH), "utf8")) as object;
    const validate = new Ajv2020({ allErrors: true }).compile(schema);

    /** Every failure at once, as an editor would underline them. */
    const failures = (document: unknown): string[] =>
        validate(document)
            ? []
            : (validate.errors ?? []).map(
                  (e: ErrorObject) => `${e.instancePath || "/"} ${e.message ?? ""}`,
              );

    const documentIn = (file: string): unknown =>
        parseYaml(readFileSync(join(examplesDir, file), "utf8"));

    /**
     * A file of nothing but comments parses to `null`, which is the parser's
     * no-configuration path rather than a document to check (`parse.ts`). It
     * is named here so the skip cannot go silent.
     */
    it("is one empty example, which has no document to check", () => {
        expect(files.filter((file) => documentIn(file) === null)).toEqual(["empty.yml"]);
    });

    it.each(files)("%s satisfies the schema", (file) => {
        const document = documentIn(file);
        if (document === null) return;
        expect(failures(document), file).toEqual([]);
    });

    /**
     * The negative control, and the exact mistake the schema exists for: one
     * transposition in a settings key. `annouce:` was a working file that did
     * the opposite of what it said until D84 made it an error at parse — an
     * editor should say so before the file is ever pushed.
     */
    it("refuses a settings key no capability declares", () => {
        const typo = documentIn("full.yml") as {
            capabilities: { triageQueue: Record<string, unknown> };
        };
        typo.capabilities.triageQueue = { enabled: true, annouce: true };
        expect(failures(typo).join(" ")).toContain("/capabilities/triageQueue");
    });
});

/**
 * The value-level pin the configuration migration (C1, C2) is held to: each
 * example as the `RepositoryConfig` it parses to today, committed.
 *
 * The checks above say a file still parses; these say it parses to the same
 * VALUE — defaults applied, families filled, revision stamped. A later phase
 * that changes how a file parses must change these files deliberately and say
 * what changed; an accidental change turns up here as a diff rather than as a
 * maintainer's repository behaving differently.
 *
 * The repair is `pnpm contracts`, which rewrites these the same way it
 * rewrites every other generated artifact (`examples.ts`, `generated.ts`).
 * The text compared here is the runner's own, so the two cannot disagree
 * about an indent and no `vitest -u` is needed to repair one.
 */
describe("the shipped examples parse to the value they parsed to", () => {
    it.each(files)("%s parses to its committed value", async (file) => {
        const result = parse(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        await expect(
            snapshotText(result.config),
            `${file} parses to a different value than its committed pin — if the change is meant, run \`pnpm contracts\` to rewrite the pin`,
        ).toMatchFileSnapshot(join(repoRoot, snapshotPath(file)));
    });
});
