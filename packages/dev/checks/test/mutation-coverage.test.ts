/**
 * Every package that owns a Stryker config owns a real recursive source scope
 * and a table of floors, and CI's matrix runs that exact package set. A scope or
 * matrix entry that drifts alone mutates less and still passes (D89's mutate
 * glob).
 *
 * `ci.yml` is read with a YAML parser, not sliced with regexes: a check whose
 * grip depends on where the line breaks fall is the fragility this file exists
 * to remove.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { normalizeRepoPath, repoRoot, repositoryFiles, workspacePackages } from "./repository.ts";

interface StrykerConfig {
    readonly mutate: readonly string[];
    readonly reporters?: readonly string[];
    readonly incrementalFile?: string;
    readonly jsonReporter?: { readonly fileName?: string };
    readonly thresholds: { readonly break: unknown };
}

interface ConfiguredPackage {
    readonly name: string;
    readonly path: string;
    readonly config: StrykerConfig;
    readonly sources: readonly string[];
    /** `mutation-floors.json` as parsed, or `null` when the package tracks none. */
    readonly floors: Readonly<Record<string, unknown>> | null;
}

interface Job {
    readonly name?: string;
    readonly strategy?: {
        readonly matrix?: Readonly<Record<string, readonly string[] | undefined>>;
    };
    readonly steps?: readonly Step[];
}

interface Step {
    readonly id?: string;
    readonly shell?: string;
    readonly uses?: string;
    readonly if?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly run?: string;
}

interface Workflow {
    readonly jobs?: Readonly<Record<string, Job | undefined>>;
}

function mutationJob(workflow: string): Job {
    const job = (parse(workflow) as Workflow).jobs?.mutation;
    if (job === undefined) throw new Error("the ci workflow has no mutation job");
    return job;
}

/** The matrix axis CI fans the job out over, in declaration order. */
function matrixPackages(job: Job): string[] {
    return [...(job.strategy?.matrix?.package ?? [])];
}

function runCommands(job: Job): string[] {
    return (job.steps ?? []).map(({ run }) => run ?? "");
}

/** The invocation CI fans out, before the flags that tune how it runs. */
const STRYKER_RUN =
    "env -u GITHUB_STEP_SUMMARY pnpm --filter @hiero-hackers/automation-${{ matrix.package }} exec stryker run";

function strykerCommand(job: Job): string | undefined {
    return runCommands(job).find((run) => run.startsWith(STRYKER_RUN));
}

/** The floors that name no source, and the ones that are neither `null` nor a score. */
function floorFaults(floors: Readonly<Record<string, unknown>>, sources: readonly string[]) {
    const isScore = (floor: unknown): boolean =>
        typeof floor === "number" && floor > 0 && floor <= 100;
    return {
        unnamed: Object.keys(floors).filter(
            (path) => !sources.some((source) => source.startsWith(path)),
        ),
        invalid: Object.entries(floors)
            .filter(([, floor]) => floor !== null && !isScore(floor))
            .map(([path]) => path),
        gated: Object.values(floors).filter(isScore).length,
    };
}

function matrixDrift(
    configured: readonly string[],
    matrix: readonly string[],
): { missing: string[]; extra: string[] } {
    const configuredSet = new Set(configured);
    const matrixSet = new Set(matrix);
    return {
        missing: configured.filter((name) => !matrixSet.has(name)).sort(),
        extra: matrix.filter((name) => !configuredSet.has(name)).sort(),
    };
}

function coverageJob(workflow: string): Job {
    const job = (parse(workflow) as Workflow).jobs?.coverage;
    if (job === undefined) throw new Error("the ci workflow has no coverage job");
    return job;
}

const COVERAGE_RUN = "test:coverage";

function coverageCommand(job: Job): string | undefined {
    return runCommands(job).find((run) => run.includes(COVERAGE_RUN));
}

interface CoveragePackage {
    readonly name: string;
    readonly path: string;
    readonly script: string;
}

const tracked = repositoryFiles();
const trackedSet = new Set(tracked);
const configuredPackages: ConfiguredPackage[] = workspacePackages()
    .filter((packagePath) => trackedSet.has(`${packagePath}/stryker.config.json`))
    .map((packagePath) => {
        const configPath = `${packagePath}/stryker.config.json`;
        const config = JSON.parse(
            readFileSync(join(repoRoot, configPath), "utf8"),
        ) as StrykerConfig;
        const prefix = `${packagePath}/`;
        const sources = tracked
            .filter((path) => path.startsWith(`${prefix}src/`) && path.endsWith(".ts"))
            .map((path) => normalizeRepoPath(path.slice(prefix.length)));
        const floorsPath = `${packagePath}/mutation-floors.json`;
        const floors = trackedSet.has(floorsPath)
            ? (JSON.parse(readFileSync(join(repoRoot, floorsPath), "utf8")) as Record<
                  string,
                  unknown
              >)
            : null;
        return { name: basename(packagePath), path: packagePath, config, sources, floors };
    });

const coveragePackages: CoveragePackage[] = workspacePackages()
    .filter((packagePath) => {
        const manifestPath = join(repoRoot, packagePath, "package.json");
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
            scripts?: Record<string, string>;
        };
        return typeof manifest.scripts?.["test:coverage"] === "string";
    })
    .map((packagePath) => {
        const manifestPath = join(repoRoot, packagePath, "package.json");
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
            scripts?: Record<string, string>;
        };
        return {
            name: basename(packagePath),
            path: packagePath,
            script: manifest.scripts!["test:coverage"]!,
        };
    });

const workflowContent = readFileSync(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
const mutation = mutationJob(workflowContent);
const coverage = coverageJob(workflowContent);

describe("mutation policy stays complete across packages and CI", () => {
    it("discovers every configured workspace package", () => {
        expect(configuredPackages.map(({ name }) => name).sort()).toEqual([
            "capabilities",
            "core",
            "runtime",
        ]);
    });

    /**
     * Two facts: the scope is EXACTLY the recursive glob, and the package has
     * sources for it to reach. Glob semantics are not reimplemented here. A
     * package whose specs sit beside their modules (`capabilities`, since R1 of
     * the code-structure migration) may exclude exactly those specs, and nothing
     * else — a spec is not a source, and mutating one proves nothing.
     */
    it("mutates every tracked TypeScript source recursively", () => {
        for (const subject of configuredPackages) {
            const [scope, ...exclusions] = subject.config.mutate;
            expect(scope, subject.path).toBe("src/**/*.ts");
            expect(exclusions, subject.path).toSatisfy(
                (rest: readonly string[]) =>
                    rest.length === 0 || (rest.length === 1 && rest[0] === "!src/**/*.test.ts"),
            );
            expect(subject.sources.length, subject.path).toBeGreaterThan(0);
        }
    });

    it("gates every package by its floors, and never by Stryker's one number", () => {
        for (const subject of configuredPackages) {
            expect(subject.config.thresholds.break, subject.path).toBeNull();
            expect(subject.floors, `${subject.path}/mutation-floors.json`).not.toBeNull();
            const faults = floorFaults(subject.floors ?? {}, subject.sources);
            expect(faults.unnamed, `${subject.path}: floors naming no source`).toEqual([]);
            expect(faults.invalid, `${subject.path}: floors that are not a score`).toEqual([]);
            expect(faults.gated, `${subject.path}: no path is gated`).toBeGreaterThan(0);
        }
    });

    it("runs every configured package independently in the mutation matrix", () => {
        expect(mutation.name).toBe("mutation testing (${{ matrix.package }})");
        expect(strykerCommand(mutation), "no stryker run step in the mutation job").toBeDefined();
        // Only that the run is incremental, not how the `--force` on main is
        // spelled: pinning the GitHub expression would make a rewording of the
        // conditional read as a policy change.
        expect(strykerCommand(mutation)).toContain("--incremental");
        expect(
            matrixDrift(
                configuredPackages.map(({ name }) => name),
                matrixPackages(mutation),
            ),
        ).toEqual({ missing: [], extra: [] });
    });

    it("diffs a pull request from the main commit its restored seed was built from", () => {
        const steps = mutation.steps ?? [];
        const seed = steps.find(({ id }) => id === "seed");
        const invalidation = steps.find(({ run }) => run?.includes("mutation-invalidation.ts"));
        expect(seed?.uses).toMatch(/^actions\/cache\/restore@/);
        expect(invalidation?.env?.["SEED_KEY"]).toBe("${{ steps.seed.outputs.cache-matched-key }}");
        expect(invalidation?.run).toContain('"${SEED_KEY##*-}"');
    });

    it("holds every package's report to its floors in the mutation job", () => {
        for (const subject of configuredPackages) {
            expect(subject.config.reporters, subject.path).toContain("json");
            expect(subject.config.jsonReporter?.fileName, subject.path).toBe(
                "reports/stryker-report.json",
            );
            expect(subject.config.incrementalFile, subject.path).not.toBe(
                subject.config.jsonReporter?.fileName,
            );
        }
        expect(mutation.steps).toContainEqual({
            shell: "bash",
            env: { PACKAGE: "${{ matrix.package }}" },
            run: [
                `printf '## Mutation floors\\n\\n' >> "$GITHUB_STEP_SUMMARY"`,
                `node packages/dev/checks/test/mutation-floors.ts "packages/\${PACKAGE}/reports/stryker-report.json" "packages/\${PACKAGE}/mutation-floors.json" 2>&1 | sed 's/^/    /' | tee -a "$GITHUB_STEP_SUMMARY"`,
                "",
            ].join("\n"),
        });
    });

    it("proves a floor that names nothing, or is no score, fails", () => {
        const sources = ["src/store/ledger.ts", "src/shell/log.ts"];
        expect(floorFaults({ "src/store/": 96, "src/shell/log.ts": null }, sources)).toEqual({
            unnamed: [],
            invalid: [],
            gated: 1,
        });
        expect(floorFaults({ "src/stroe/": 96, "src/store/": "96" }, sources)).toEqual({
            unnamed: ["src/stroe/"],
            invalid: ["src/store/"],
            gated: 1,
        });
        expect(floorFaults({ "src/store/": 0, "src/shell/": 101 }, sources)).toMatchObject({
            invalid: ["src/store/", "src/shell/"],
            gated: 0,
        });
    });

    it("proves misspelled scopes fail in both directions, and reformatting does not", () => {
        expect(
            matrixDrift(["capabilities", "core", "runtime"], ["capabilities", "core", "rutnime"]),
        ).toEqual({
            missing: ["runtime"],
            extra: ["rutnime"],
        });
        // The same matrix as a block sequence, keys reordered, run command
        // folded: the old `package:\s*\[([^\]]+)\]` slice read nothing here
        // and reported the empty result as drift-free.
        const reformatted = mutationJob(
            [
                "jobs:",
                "  mutation:",
                "    strategy:",
                "      matrix:",
                "        package:",
                "          - capabilities",
                "          - core",
                "          - runtime",
                "    name: mutation testing (${{ matrix.package }})",
                "    steps:",
                "      - run: >-",
                "          env -u GITHUB_STEP_SUMMARY pnpm --filter",
                "          @hiero-hackers/automation-${{ matrix.package }} exec stryker run",
                "          --incremental",
                "",
            ].join("\n"),
        );
        expect(matrixPackages(reformatted)).toEqual(matrixPackages(mutation));
        expect(reformatted.name).toBe(mutation.name);
        expect(strykerCommand(reformatted)).toContain("--incremental");
        expect(
            strykerCommand(mutationJob(workflowContent.replace("env -u GITHUB_STEP_SUMMARY ", ""))),
        ).toBeUndefined();
    });
});

describe("coverage policy stays complete across packages and CI", () => {
    it("discovers every package owning a test:coverage script", () => {
        expect(coveragePackages.map(({ name }) => name).sort()).toEqual([
            "capabilities",
            "core",
            "runtime",
        ]);
    });

    it("runs every coverage-configured package in the coverage matrix", () => {
        expect(coverage.name).toBe("line coverage (${{ matrix.package }})");
        expect(
            coverageCommand(coverage),
            "no test:coverage run step in coverage job",
        ).toBeDefined();
        expect(
            matrixDrift(
                coveragePackages.map(({ name }) => name),
                matrixPackages(coverage),
            ),
        ).toEqual({ missing: [], extra: [] });
    });

    it("proves missing, extra, or misspelled coverage matrix packages fail", () => {
        const configured = coveragePackages.map(({ name }) => name);
        expect(matrixDrift(configured, ["core", "runtime"])).toEqual({
            missing: ["capabilities"],
            extra: [],
        });
        expect(matrixDrift(configured, ["capabilities", "core", "runtime", "checks"])).toEqual({
            missing: [],
            extra: ["checks"],
        });
        expect(matrixDrift(configured, ["capabilities", "core", "rutnime"])).toEqual({
            missing: ["runtime"],
            extra: ["rutnime"],
        });
    });
});
