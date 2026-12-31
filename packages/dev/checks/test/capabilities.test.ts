/**
 * What every shipped capability carries for the generated docs. Its folder
 * holds a design page titled `# name — purpose`, the half after the em-dash
 * being the purpose column of `docs/capabilities.md`. Every setting a
 * repository may write has a sentence, and none is the reserved `enabled`.
 * Read through `CAPABILITIES`, which is reach core does not have (D85).
 */

import { describe, expect, it } from "vitest";
import {
    block,
    describeSpec,
    duration,
    flag,
    spec,
    type FieldDescription,
} from "@hiero-hackers/automation-core";
import { DESIGN_TITLE, shippedCapabilities } from "./capabilities.ts";

/** Every field of a described spec at its dotted path — groups and leaves alike. */
function everyField(
    fields: Readonly<Record<string, FieldDescription>>,
    path = "",
): readonly (readonly [string, FieldDescription])[] {
    return Object.entries(fields).flatMap(([key, field]) => {
        const at = path === "" ? key : `${path}.${key}`;
        return [[at, field] as const, ...everyField(field.fields ?? {}, at)];
    });
}

/** The dotted keys nobody wrote a sentence for. */
function undocumented(fields: Readonly<Record<string, FieldDescription>>): string[] {
    return everyField(fields)
        .filter(([, field]) => field.doc === null)
        .map(([at]) => at);
}

describe("every shipped capability's design page", () => {
    const shipped = shippedCapabilities();

    /** A walk that found nothing passes the loop below in silence. */
    it("finds the shipped folders at all", () => {
        expect(shipped.length).toBeGreaterThan(3);
    });

    it("is titled `# name — purpose`", () => {
        const wrong = shipped
            .filter(({ title }) => !DESIGN_TITLE.test(title))
            .map(({ folder, title }) => `${folder}/design.md: ${JSON.stringify(title)}`);
        expect(
            wrong,
            "a design page's first line must read \"# name — purpose\": a level-one heading, the capability's name in letters and hyphens, a spaced EM-DASH (—, not - or –), then the one-sentence purpose the capability table quotes",
        ).toEqual([]);
    });

    it("names its folder, which is its configuration key", () => {
        const wrong = shipped
            .filter(({ name, title }) => !title.startsWith(`# ${name} — `))
            .map(({ folder, title }) => `${folder}/design.md: ${JSON.stringify(title)}`);
        expect(
            wrong,
            "the name before the em-dash is the folder's, spelled as the config key",
        ).toEqual([]);
    });

    /** The negative control for the shape above: two near misses, both refused. */
    it("refuses a hyphen for the em-dash, and a missing purpose", () => {
        expect(DESIGN_TITLE.test("# triageQueue - walk a new issue")).toBe(false);
        expect(DESIGN_TITLE.test("# triageQueue")).toBe(false);
        expect(DESIGN_TITLE.test("# triageQueue — walk a new issue")).toBe(true);
    });
});

describe("every shipped setting says what it is for", () => {
    it.each(shippedCapabilities().map(({ name, settings }) => [name, settings] as const))(
        "%s",
        (_name, settings) => {
            expect(undocumented(describeSpec(settings))).toEqual([]);
        },
    );

    // A walk that stopped at the top would pass every spec above vacuously.
    it("reaches the bottom of the deepest shipped spec", () => {
        const inactivity = shippedCapabilities().find(({ name }) => name === "inactivity");
        const walked = everyField(describeSpec(inactivity?.settings ?? {})).map(([at]) => at);
        expect(walked).toContain("pullRequests.reapWhen.needsRevision.reap.after");
    });

    it("names the dotted key of a setting nobody described, at whatever depth it sits", () => {
        const halfWritten = spec({
            announce: flag({ default: false, doc: "Say so in a comment" }),
            issues: block({ remindAfter: duration({ default: "14d" }) }, { doc: "Run the ladder" }),
        });
        expect(undocumented(describeSpec(halfWritten))).toEqual(["issues.remindAfter"]);
    });
});

/** A capability's block is flat, so `enabled` is consent at the top of it and no spec may declare it. */
describe("no shipped capability declares the reserved key", () => {
    it.each(shippedCapabilities().map(({ name, settings }) => [name, settings] as const))(
        "%s",
        (_name, settings) => {
            expect(Object.keys(settings)).not.toContain("enabled");
        },
    );

    // The negative control: the assertion above passes vacuously if the keys
    // it reads are not a spec's own.
    it("catches a spec that declares it", () => {
        const reserved = spec({ enabled: flag({ default: false, doc: "Consent, wrongly a key" }) });
        expect(Object.keys(reserved)).toContain("enabled");
    });
});
