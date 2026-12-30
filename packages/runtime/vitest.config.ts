import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        // Never collect Stryker's sandbox copies of the suite.
        exclude: ["**/node_modules/**", "**/.stryker-tmp/**"],
        // A test that waits real time fails here: pause through `pausedClock` or an injected sleep.
        testTimeout: 2_000,
        coverage: {
            provider: "v8",
            reporter: ["text", "html"],
            include: ["src/**/*.ts"],
            // The composed barrel and the three it composes re-export and
            // hold nothing. The entry point runs as a real process in the
            // action smoke, and v8 attributes nothing across a spawn.
            exclude: [
                "src/index.ts",
                "src/adapter/index.ts",
                "src/shell/index.ts",
                "src/store/index.ts",
                "src/shell/compose/action/main.ts",
                "src/shell/compose/live.ts",
            ],
            // The strictest of the three floors the former packages carried,
            // and still just below the measured 99.31/99.68/98.82/99.31 —
            // close enough to fire on a real regression, loose enough not to
            // flap. The uncovered branches are the ones argued in the source
            // as unreachable, where Stryker's disables say the same thing.
            thresholds: {
                lines: 98,
                branches: 98,
                functions: 98,
                statements: 98,
            },
        },
    },
});
