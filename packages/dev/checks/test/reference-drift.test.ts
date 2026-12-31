/**
 * `design/reference.md` is the closed vocabularies a capability may read, ask
 * or do, the workflow map and the safety codes. It is generated whole, so the
 * file holds what the code says and `pnpm contracts` is the repair (D76).
 * One invariant per file (D89).
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FACT_GROUPS, ISSUE_EDGES, PR_EDGES } from "@hiero-hackers/automation-core";
import { REFERENCE_PATH, REFERENCE_SECTIONS, renderReference } from "./generated.ts";
import { normalizeNewlines, repoRoot } from "./repository.ts";

type Section = (typeof REFERENCE_SECTIONS)[number];

/** One numbered section, heading included, or `null` when the page has no such heading. */
function sectionOf(page: string, name: Section): string | null {
    const heading = `## ${String(REFERENCE_SECTIONS.indexOf(name) + 1)}. ${name}\n`;
    const start = page.indexOf(heading);
    if (start === -1) return null;
    const end = page.indexOf("\n## ", start);
    return page.slice(start, end === -1 ? undefined : end);
}

describe("reference.md holds what the code generates", () => {
    const page = normalizeNewlines(readFileSync(join(repoRoot, REFERENCE_PATH), "utf8"));
    const rendered = renderReference();

    it("the file is the rendered page", () => {
        expect(page, "run `pnpm contracts`").toEqual(rendered);
    });

    it("numbers its sections as source cites them", () => {
        // Pinned by value: a section moved or dropped renumbers every `§` that points here.
        expect(rendered.match(/^## .+$/gm)).toEqual([
            "## 1. Facts",
            "## 2. Producers",
            "## 3. Resolvers",
            "## 4. Intents",
            "## 5. Meanings",
            "## 6. The workflow map",
            "## 7. Refusal codes",
            "## 8. Record-only codes",
            "## 9. Settings constructors",
        ]);
    });

    it("the producer table's columns are the projection and every fact group", () => {
        expect(sectionOf(rendered, "Producers")).toContain(
            `| Producer | Kind | position | ${FACT_GROUPS.join(" | ")} |`,
        );
    });

    it("the workflow map draws every edge of both flows", () => {
        const arrows = (sectionOf(rendered, "The workflow map") ?? "").match(/ --> /g) ?? [];
        expect(arrows).toHaveLength(ISSUE_EDGES.length + PR_EDGES.length);
    });

    /** Rows are FORMS, not constructors: the kinds check that none was lost. */
    it("shows every settings constructor, at least one row each", () => {
        const table = sectionOf(rendered, "Settings constructors") ?? "";
        const rows = [...table.matchAll(/^\| `([a-zA-Z]+)\(/gm)].map((m) => m[1]!);
        expect(new Set(rows).size).toBe(8);
        expect(rows.length).toBeGreaterThan(8);
    });

    it("proves the check can fail", () => {
        // A hand edit no longer matches, a page with no headings reads as absent
        // rather than as agreement, and the refusal table is still the long one:
        // a renderer that returned nothing would pass every comparison above.
        expect(rendered.replace("`killSwitch`", "`invented`")).not.toEqual(rendered);
        expect(sectionOf("# no sections here", "Facts")).toBeNull();
        expect((sectionOf(rendered, "Refusal codes") ?? "").split("\n").length).toBeGreaterThan(20);
        expect(sectionOf(rendered, "Record-only codes")).toContain("`modeRecordsOnly`");
    });
});
