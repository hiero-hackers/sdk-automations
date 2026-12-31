import tseslint from "typescript-eslint";

export default tseslint.config(
    {
        ignores: [
            "**/node_modules/**",
            "**/dist/**",
            "**/.stryker-tmp/**",
            "**/coverage/**",
            ".claude/worktrees/**",
            "pnpm-lock.yaml",
            // A never-tracked local-only tree. CI never sees it, so
            // linting it made `pnpm lint` disagree with CI on exactly
            // the machines that do the work (D95).
            "packages/dev/lab/harness/**",
        ],
    },
    ...tseslint.configs.recommended,
    {
        files: ["**/*.ts"],
        rules: {
            "@typescript-eslint/no-unused-vars": [
                "error",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                    caughtErrorsIgnorePattern: "^_",
                },
            ],
            "@typescript-eslint/no-explicit-any": "warn",
        },
    },
);