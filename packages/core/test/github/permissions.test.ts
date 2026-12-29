/** Which required grants an installation lacks, tested where it is decided. */

import { describe, expect, it } from "vitest";
import { missingPermissions, type PermissionGrant } from "../../src/github/index.js";

describe("missingPermissions — the absent ones, named (D77)", () => {
    it("answers nothing when the installation holds everything required", () => {
        expect(missingPermissions(["issues:write"], ["issues:write", "contents:read"])).toEqual([]);
    });

    it("requiring nothing is satisfied by holding nothing", () => {
        expect(missingPermissions([], [])).toEqual([]);
    });

    it("returns the absent grants themselves, not a count or a boolean", () => {
        expect(
            missingPermissions(["issues:write", "contents:write", "checks:read"], ["issues:write"]),
        ).toEqual(["contents:write", "checks:read"]);
    });

    it("holding read does not satisfy a requirement for write", () => {
        expect(missingPermissions(["issues:write"], ["issues:read"])).toEqual(["issues:write"]);
    });

    /**
     * The ladder, both directions. Exact set membership made an installation
     * holding `issues:write` fail a requirement of `issues:read` — a
     * `permissionMissing` refusal shown to a maintainer whose grants were
     * already correct, which sends them to fix a working installation.
     */
    it("holding write satisfies a requirement for read on the same resource", () => {
        expect(missingPermissions(["issues:read"], ["issues:write"])).toEqual([]);
        expect(missingPermissions(["issues:read"], ["issues:read"])).toEqual([]);
    });

    it("the ladder is per resource: another resource's write satisfies nothing", () => {
        expect(missingPermissions(["issues:read"], ["contents:write"])).toEqual(["issues:read"]);
        // The prefix is not a resource: `issues_events` is its own scope.
        expect(missingPermissions(["issues:read"], ["issues_events:write"])).toEqual([
            "issues:read",
        ]);
    });

    it("answers a malformed requirement by exact membership, and never throws", () => {
        const malformed = ["issues", ":read", "read", ""] as unknown as readonly PermissionGrant[];
        expect(() => missingPermissions(malformed, ["issues:write"])).not.toThrow();
        expect(missingPermissions(malformed, ["issues:write"])).toEqual([
            "issues",
            ":read",
            "read",
            "",
        ]);
        // Held exactly, a malformed string still satisfies itself: this
        // function judges membership, never grant validity.
        expect(missingPermissions(malformed, malformed)).toEqual([]);
    });
});
