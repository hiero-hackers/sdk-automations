/** Externals a shell test decides under without a GitHub: one resolver answered, the rest refused. */

import {
    isAutomationLogin,
    type Externals,
    type ResolverAnswer,
    type ResolverSource,
} from "@hiero-hackers/automation-core";

function resolvers(): ResolverSource {
    const resolve = async (query: string, input: unknown): Promise<ResolverAnswer<unknown>> => {
        if (query !== "isAutomationActor") {
            return { ok: false, reason: "unavailable", detail: `"${query}" is not stubbed` };
        }
        const login = (input as { readonly login?: unknown }).login;
        return typeof login === "string" && login.length > 0
            ? { ok: true, value: isAutomationLogin(login) }
            : { ok: false, reason: "unavailable", detail: "isAutomationActor requires a login" };
    };
    return resolve as ResolverSource;
}

export function stubbedExternals(overrides: Partial<Externals> = {}): Externals {
    return {
        killSwitchActive: false,
        installationGrants: ["issues:write"],
        resolve: resolvers(),
        latestHumanChangeAt: () => null,
        ...overrides,
    };
}
