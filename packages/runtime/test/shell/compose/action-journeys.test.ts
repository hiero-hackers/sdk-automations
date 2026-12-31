/**
 * Every capability × every capture through the one-shot action, held to the testkit's journeys
 * table: one run per cell, the rows the store keeps about the item. The cells that decide
 * anything run again over real HTTP. `JOURNEYS_PRINT=1` prints every cell as it decided.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type EngineCapability } from "@hiero-hackers/automation-core";
import { CAPABILITIES } from "@hiero-hackers/automation-capabilities";
import {
    CONFIGS,
    configFor,
    JOURNEYS,
    capture,
    startFakeGitHub,
    WEBHOOK_CAPTURES,
    type FakeGitHub,
    type Row,
} from "@hiero-hackers/automation-testkit";
import { runAction, runStore } from "../../../src/shell/compose/action/run.ts";
import { runFor } from "./runner.ts";
import { scriptedGitHub } from "./scripted-github.ts";

const START = new Date("2026-09-15T10:00:00.000Z");

/** Run one capture as an action for one capability alone; answer the rows held about its item. */
async function journey(
    capability: EngineCapability,
    name: string,
    apiUrl?: string,
): Promise<Row[]> {
    const held = capture(name);
    const payload = held.json() as {
        issue?: { number: number };
        pull_request?: { number: number };
        repository: { name: string; full_name: string; owner: { login: string } };
    };
    const number = (payload.issue ?? payload.pull_request)?.number;
    if (number === undefined) throw new Error(`${name} names no item`);
    const repository = { owner: payload.repository.owner.login, repo: payload.repository.name };
    const item = { kind: held.event === "pull_request" ? "pullRequest" : "issue", number } as const;
    const run = runFor({
        event: held.event,
        repository: payload.repository.full_name,
        ...(apiUrl === undefined ? {} : { apiUrl }),
    });
    const store = runStore();
    const outcome = await runAction(run, {
        payload: held.bytes(),
        store,
        clock: () => START,
        log: () => undefined,
        capabilities: [capability],
    });
    expect(outcome.exitCode, `${capability.declaration.name} × ${name} exit`).toBe(0);
    expect(outcome, `${capability.declaration.name} × ${name} completed`).toMatchObject({
        undecided: null,
        failure: null,
    });
    expect(outcome.items).toContainEqual(item);
    return store.ledger
        .decisionsOn(repository, item)
        .map(({ capability: by, verdict, code }) => ({ capability: by, verdict, code }))
        .sort((a, b) =>
            `${a.capability}${a.verdict}${a.code}`.localeCompare(
                `${b.capability}${b.verdict}${b.code}`,
            ),
        );
}

const shipped = CAPABILITIES.map((held) => [held.declaration.name, held] as const);

describe("the table covers the registry", () => {
    it("has a config for every shipped capability and no other", () => {
        expect(Object.keys(CONFIGS).sort()).toEqual(shipped.map(([name]) => name).sort());
    });
});

describe.each(shipped)(
    "%s decides every captured delivery as its cells say, as an action",
    (name, capability) => {
        afterEach(() => {
            vi.unstubAllGlobals();
        });

        it.each(WEBHOOK_CAPTURES.map((held) => held.name))("%s", async (captureName) => {
            scriptedGitHub({ now: () => START, config: () => configFor(name) });
            const rows = await journey(capability, captureName);
            if (process.env["JOURNEYS_PRINT"] === "1") {
                process.stdout.write(`${name} ${captureName} ${JSON.stringify(rows)}\n`);
            }
            expect(rows).toEqual(JOURNEYS[name]?.[captureName] ?? []);
        });
    },
);

/** The cells that decide something: an empty cell reads the same over either transport. */
const deciding = shipped.flatMap(([name, capability]) =>
    Object.keys(JOURNEYS[name] ?? {}).map(
        (captureName) => [name, captureName, capability] as const,
    ),
);

describe("the deciding cells over HTTP, at the origin GITHUB_API_URL names", () => {
    let fake: FakeGitHub;
    let config = "";

    beforeAll(async () => {
        fake = await startFakeGitHub({ now: () => START, config: () => config });
    });

    afterAll(async () => {
        await fake.close();
    });

    it.each(deciding)("%s × %s", async (name, captureName, capability) => {
        config = configFor(name);
        const before = fake.calls.length;
        const rows = await journey(capability, captureName, fake.origin);
        expect(rows).toEqual(JOURNEYS[name]?.[captureName]);
        expect(fake.calls.length).toBeGreaterThan(before);
    });

    it("names at least one cell", () => {
        expect(deciding.length).toBeGreaterThan(0);
    });
});
