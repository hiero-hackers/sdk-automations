/**
 * decide() — the one verb (D92). A delivery or a fact record goes in; a report
 * and the approved intents come out; nothing else escapes. It owns the
 * composition: normalize → evaluate → screen → derive the world → gate →
 * report. Externals are only the facts core cannot know, as data and lookups,
 * never I/O; everything derivable is derived.
 */

import type { Facts, ItemRef, RepositoryRef } from "../catalogue.ts";
import {
    factGroupUnread,
    modesOf,
    projectCapabilityView,
    type CapabilityView,
    type TypedDeclaration,
} from "../capability/index.ts";
import {
    addressManagedComment,
    linkIssues,
    managedCommentOf,
    spellCommands,
    spellSkills,
    type AnyIntent,
    type DestructiveGrace,
    type Intent,
    type ManagedComment,
    type WarningRecord,
} from "../intents/index.ts";
import type { PermissionGrant } from "../github/index.ts";
import {
    EngineHandle,
    isSkipSignal,
    screenIntent,
    thrownDetail,
    type EngineCapability,
    type ResolverSource,
} from "./invoke.ts";
import { normalizeDelivery } from "./events.ts";
import { effectiveMode, type RepositoryConfig } from "../config/index.ts";
import { closureOf } from "../workflow/index.ts";
import {
    activitySinceWarning,
    deriveWorld,
    evaluateDestructive,
    evaluateWrite,
    type DestructiveWarning,
    type HumanChangeOrdering,
    type PendingWarning,
    type SafetyVerdict,
    type WriteContext,
} from "../safety/index.ts";
import {
    exemptionFinding,
    explanationFinding,
    finding,
    screenFinding,
    verdictFinding,
    type Finding,
    type Report,
    type Subject,
} from "../report/index.ts";
import { wouldApplyFinding, writeRequestFor } from "./change.ts";

// ─── What goes in, what comes out ────────────────────────────────────

/** The facts core cannot derive, supplied as data and lookups rather than I/O. */
export interface Externals {
    readonly killSwitchActive: boolean;
    readonly installationGrants: readonly PermissionGrant[];
    /** When this decision began, carried by approved effects into their apply-time gate. */
    readonly evaluatedAt?: Date;
    /** Ordering evidence per item; `"unknown"` is a safe conflict (architecture.md §5). */
    readonly latestHumanChangeAt: (
        item: ItemRef,
    ) => HumanChangeOrdering | Promise<HumanChangeOrdering>;
    /** Resolver answers, when the shell has them. Absent means unavailable. */
    readonly resolve?: ResolverSource;
    /** The warning recorded for one effect, or `null`; absent is "none" (architecture.md §5). */
    readonly warningFor?: (
        effectId: string,
    ) => DestructiveWarning | null | Promise<DestructiveWarning | null>;
}

/**
 * One thing to decide about: a raw delivery, or a fact record the caller
 * already holds. One record is one item (architecture.md §2).
 */
export type DecideInput =
    | {
          readonly kind: "delivery";
          readonly repository: RepositoryRef;
          readonly event: string;
          readonly deliveryId?: string;
          readonly payload: unknown;
      }
    | { readonly kind: "facts"; readonly facts: Facts };

/**
 * A warning authored but not yet posted, and the act it will authorize.
 * `effectId` is the ACT's, not the warning comment's (architecture.md §5).
 */
export interface WarningToRecord extends PendingWarning {
    readonly effectId: string;
}

export interface Effect {
    readonly intent: AnyIntent;
    readonly managedComment: ManagedComment | null;
    /** The warning this comment records when it lands, or `null` (architecture.md §5). */
    readonly records: WarningToRecord | null;
}

/** What one decision produced: the record and any active-mode effects. */
export interface Decision {
    readonly report: Report;
    /** Effects that passed every gate in `active` mode. */
    readonly approved: readonly Effect[];
    /** The item the record named; `null` when the input carried none to read. */
    readonly item: ItemRef | null;
}

// ─── The gates one intent passes ─────────────────────────────────────

/**
 * The refusal for an intent that names somebody else's item: one record is one
 * item (architecture.md §2), so no other item's world is here to judge it against.
 */
const NOT_THIS_RECORD: SafetyVerdict = {
    outcome: "refuse",
    code: "preconditionStale",
    reason: "the intent names an item this record does not carry",
};

/** Whether an intent is about the item the record carries. */
function namesTheRecord(intent: AnyIntent, facts: Facts): boolean {
    return (
        intent.repository.owner === facts.repository.owner &&
        intent.repository.repo === facts.repository.repo &&
        intent.item.kind === facts.item.kind &&
        intent.item.number === facts.item.number
    );
}

/**
 * The ordering evidence for one item, with the lookup CONTAINED: a seam that
 * threw yields `"unknown"`, which the rules refuse fail-closed (D51).
 */
async function orderingFor(
    item: ItemRef,
    externals: Externals,
): Promise<{ readonly value: HumanChangeOrdering; readonly defect: string | null }> {
    try {
        return { value: await externals.latestHumanChangeAt(item), defect: null };
    } catch (thrown) {
        return { value: "unknown", defect: thrownDetail(thrown) };
    }
}

/**
 * The intent as the platform will act on it: every body's command and tier names spelt and
 * its issue searches linked, and a comment's principal name resolved. Here, so everything
 * downstream reads the same bytes.
 */
function addressed(intent: AnyIntent, config: RepositoryConfig): AnyIntent {
    const { mappings } = config;
    const named = (body: string): string =>
        spellSkills(spellCommands(body, mappings.commands), mappings.skills);
    // Links last: a link's text may itself name a tier.
    const spelt = (body: string): string => linkIssues(named(body), intent.repository, mappings);
    const grace =
        intent.grace === null
            ? null
            : {
                  ...intent.grace,
                  warning: { body: spelt(intent.grace.warning.body) },
                  notice: { body: spelt(intent.grace.notice.body) },
              };
    if (intent.operation === "postManagedComment") {
        const { body, mention } = intent.desired;
        const addressedBody = addressManagedComment(spelt(body), mention, config.principals);
        return { ...intent, grace, desired: { ...intent.desired, body: addressedBody } };
    }
    if (
        (intent.operation === "assign" || intent.operation === "unassign") &&
        intent.desired.notice !== undefined
    ) {
        const { topic, body } = intent.desired.notice;
        const notice = { topic, body: spelt(body) };
        return { ...intent, grace, desired: { ...intent.desired, notice } };
    }
    if (intent.operation === "frameIssueBody") {
        const { header, footer } = intent.desired;
        const desired = { ...intent.desired, header: spelt(header), footer: spelt(footer) };
        return { ...intent, grace, desired };
    }
    return { ...intent, grace };
}

/** The act a warning authorises, as its marker carries it: the applier's snapshot, minus the instants. */
function recordOf(records: WarningToRecord): WarningRecord {
    const { request } = records;
    return {
        effectId: records.effectId,
        actionClass: request.actionClass,
        capability: request.capability,
        causeObservedAt: request.causeObservedAt.toISOString(),
        cause: request.cause,
        item: request.target.item,
        change: request.target.change,
        gracePeriodHours: records.gracePeriodHours,
        cancelledBy: records.cancelledBy,
        reversesWith: records.reversesWith,
    };
}

function managedCommentFor(
    intent: AnyIntent,
    records: WarningToRecord | null,
): ManagedComment | null {
    if (intent.operation === "postManagedComment") {
        return managedCommentOf(
            {
                capability: intent.capability,
                item: intent.item,
                kind: intent.desired.kind,
                topic: intent.desired.topic ?? "",
            },
            records === null ? undefined : recordOf(records),
        );
    }
    if (
        (intent.operation === "assign" || intent.operation === "unassign") &&
        intent.desired.notice !== undefined
    ) {
        return managedCommentOf({
            capability: intent.capability,
            item: intent.item,
            kind: "notice",
            topic: intent.desired.notice.topic,
        });
    }
    return intent.grace === null
        ? null
        : managedCommentOf({
              capability: intent.capability,
              item: intent.item,
              kind: "notice",
              topic: intent.grace.topic ?? "",
          });
}

/**
 * The warning comment the platform posts on an act's first sight, authored here
 * because no capability may request one (architecture.md §5).
 */
function warningEffectFor(act: AnyIntent, grace: DestructiveGrace): Intent<"postManagedComment"> {
    return {
        capability: act.capability,
        repository: act.repository,
        item: act.item,
        operation: "postManagedComment",
        claims: { meaningsPresent: [], meaningsAbsent: [], closed: false },
        desired: { kind: "warning", topic: grace.topic ?? "", body: grace.warning.body },
        cause: act.cause,
        ...(act.evaluatedAt === undefined ? {} : { evaluatedAt: act.evaluatedAt }),
        ...(act.touchedAt === undefined ? {} : { touchedAt: act.touchedAt }),
        explanation: act.explanation,
        idempotencyKey: `${act.idempotencyKey}:warning`,
        grace: null,
    };
}

/**
 * The recorded warning for one effect, with the lookup CONTAINED. A seam that
 * threw must not read as "no warning", so the caller declines to act at all.
 */
async function recordedWarning(
    effectId: string,
    externals: Externals,
): Promise<{ readonly value: DestructiveWarning | null; readonly defect: string | null }> {
    try {
        return { value: (await externals.warningFor?.(effectId)) ?? null, defect: null };
    } catch (thrown) {
        return { value: null, defect: thrownDetail(thrown) };
    }
}

/**
 * What one verdict on one intent is worth saying, and whether it may act. An
 * acting intent tells its story, a refusal keeps its reason alone (D92 3d).
 */
function outcomeOf(
    intent: AnyIntent,
    verdict: SafetyVerdict,
    config: RepositoryConfig,
    subject: Subject,
    records: WarningToRecord | null,
): { readonly findings: readonly Finding[]; readonly approved: Effect | null } {
    const effectSubject = {
        kind: "effect",
        capability: intent.capability,
        item: intent.item,
        operation: intent.operation,
    } as const;
    const findings: Finding[] = [];
    if (verdict.outcome !== "refuse") {
        findings.push(explanationFinding(intent.explanation, subject));
    }
    findings.push(verdictFinding(verdict, effectSubject));
    // After the verdict, which it elaborates: this says what the capability's mode recorded.
    if (
        effectiveMode(config, intent.capability).mode === "dry-run" &&
        verdict.outcome === "record-only" &&
        verdict.code === "modeRecordsOnly"
    ) {
        findings.push(wouldApplyFinding(intent, effectSubject, config.mappings.labels));
    }
    return {
        findings,
        approved:
            verdict.outcome === "apply"
                ? { intent, managedComment: managedCommentFor(intent, records), records }
                : null,
    };
}

/**
 * One intent through every gate — screen, own item, derived world, verdict. A
 * graced act is never approved on its first sight (architecture.md §5).
 */
async function gateIntent(
    value: unknown,
    declaration: TypedDeclaration,
    facts: Facts,
    config: RepositoryConfig,
    externals: Externals,
): Promise<{ readonly findings: readonly Finding[]; readonly approved: Effect | null }> {
    // Contained, then trusted: the shape is the compiler's (D209); a non-object entry is the one defect.
    if (typeof value !== "object" || value === null) {
        return {
            findings: [
                screenFinding(
                    {
                        ok: false,
                        code: "malformedIntent",
                        reason: "the capability returned a malformed intent",
                    },
                    { kind: "capability", capability: declaration.name },
                ),
            ],
            approved: null,
        };
    }
    const intent = addressed(
        { ...(value as AnyIntent), evaluatedAt: new Date(facts.observedAt.getTime()) },
        config,
    );
    const evaluatedAt = externals.evaluatedAt ?? facts.observedAt;
    const forApply = (approved: AnyIntent): AnyIntent => ({
        ...approved,
        evaluatedAt: new Date(evaluatedAt.getTime()),
    });
    const subject = {
        kind: "item",
        capability: declaration.name,
        item: intent.item,
    } as const;
    const screen = screenIntent(intent, declaration, facts.position);
    if (!screen.ok) {
        return { findings: [screenFinding(screen, subject)], approved: null };
    }
    // No world to derive: the only projection here belongs to another item.
    if (!namesTheRecord(intent, facts)) {
        return {
            findings: [
                verdictFinding(NOT_THIS_RECORD, {
                    kind: "effect",
                    capability: declaration.name,
                    item: intent.item,
                    operation: intent.operation,
                }),
            ],
            approved: null,
        };
    }

    const ordering = await orderingFor(intent.item, externals);
    const before: Finding[] =
        ordering.defect === null
            ? []
            : [
                  finding(
                      "problem",
                      "humanOrderingLookupFailed",
                      `the human-change ordering lookup threw: ${ordering.defect}`,
                      subject,
                  ),
              ];
    /** One world per claim: the act's own, or the warning's `closed: false`. */
    const contextFor = (request: AnyIntent): WriteContext => ({
        killSwitchActive: externals.killSwitchActive,
        installationGrants: externals.installationGrants,
        latestHumanChangeAt: ordering.value,
        // A mode claim is judged against the native modes this record read.
        world: deriveWorld(facts.position, request.claims, modesOf(facts)),
    });
    const said = (
        result: ReturnType<typeof outcomeOf>,
    ): { readonly findings: readonly Finding[]; readonly approved: Effect | null } => ({
        findings: [...before, ...result.findings],
        approved: result.approved,
    });

    const grace = intent.grace ?? null;
    if (grace === null) {
        const verdict = evaluateWrite(writeRequestFor(intent), config, contextFor(intent));
        return said(outcomeOf(forApply(intent), verdict, config, subject, null));
    }

    const recorded = await recordedWarning(intent.idempotencyKey, externals);
    if (recorded.defect !== null) {
        return {
            findings: [
                ...before,
                finding(
                    "problem",
                    "warningLookupFailed",
                    `the recorded-warning lookup threw, so nothing was warned and nothing acted: ${recorded.defect}`,
                    subject,
                ),
            ],
            approved: null,
        };
    }
    if (recorded.value === null) {
        const warning = warningEffectFor(intent, grace);
        const verdict = evaluateWrite(writeRequestFor(warning), config, contextFor(warning));
        return said(
            outcomeOf(forApply(warning), verdict, config, subject, {
                effectId: intent.idempotencyKey,
                request: writeRequestFor(intent),
                gracePeriodHours: grace.hours,
                cancelledBy: grace.cancelledBy,
                reversesWith: grace.reversesWith,
            }),
        );
    }
    const verdict = evaluateDestructive(
        {
            request: writeRequestFor(intent),
            warning: recorded.value,
            // The platform decides what the capability's reported activity means.
            qualifyingActivitySinceWarning: activitySinceWarning(grace.activityAt, recorded.value),
        },
        config,
        contextFor(intent),
        facts.observedAt,
    );
    return said(outcomeOf(forApply(intent), verdict, config, subject, null));
}

/**
 * One capability's intents, with the CALL contained: a throw becomes a recorded
 * defect and that capability contributes nothing. What it explained is kept.
 */
async function intentsFrom(
    capability: EngineCapability,
    facts: Facts,
    view: CapabilityView<TypedDeclaration>,
    handle: EngineHandle,
): Promise<{ readonly intents: readonly unknown[]; readonly defect: string | null }> {
    try {
        // The `never`s are `toEngine`'s erasure showing through.
        const intents: unknown = await capability.evaluate(
            facts as never,
            view as never,
            handle as never,
        );
        return Array.isArray(intents)
            ? { intents: [...intents], defect: null }
            : { intents: [], defect: "the capability returned a non-array intent collection" };
    } catch (thrown) {
        // The platform's own sentinel: the handle already said why (D51).
        if (isSkipSignal(thrown)) return { intents: [], defect: null };
        return { intents: [], defect: thrownDetail(thrown) };
    }
}

// ─── The verb ────────────────────────────────────────────────────────

/**
 * What this input is about: the record to decide on, the repository the report
 * must name even for an unreadable payload, and a raw delivery's reading.
 */
function readInput(
    input: DecideInput,
    config: RepositoryConfig,
): {
    readonly repository: RepositoryRef;
    readonly facts: Facts | null;
    readonly findings: readonly Finding[];
} {
    if (input.kind === "facts") {
        return { repository: input.facts.repository, facts: input.facts, findings: [] };
    }
    const normalized = normalizeDelivery(input.event, input.payload, config, input.deliveryId);
    if (normalized.kind === "facts") {
        return {
            repository: normalized.facts.repository,
            facts: normalized.facts,
            findings: [],
        };
    }
    const refusal =
        normalized.kind === "ignored"
            ? finding("info", "deliveryIgnored", `event "${normalized.event}" carries no facts`, {
                  kind: "repository",
              })
            : finding("problem", normalized.code, normalized.detail, { kind: "repository" });
    return { repository: input.repository, facts: null, findings: [refusal] };
}

/**
 * The entry point: a delivery becomes a report, plus the intents that may act.
 * Total — every fallible seam is contained, so a report always comes back.
 */
export async function decide(
    input: DecideInput,
    config: RepositoryConfig,
    capabilities: readonly EngineCapability[],
    externals: Externals,
): Promise<Decision> {
    const read = readInput(input, config);
    const findings: Finding[] = [...read.findings];
    const approved: Effect[] = [];
    const facts = read.facts;

    if (facts !== null) {
        for (const capability of capabilities) {
            const declaration = capability.declaration;
            if (config.capabilities[declaration.name]?.enabled !== true) continue;
            if (!declaration.facts.includes(facts.kind)) continue;
            const unread = declaration.needs[facts.kind].filter((group) =>
                factGroupUnread(facts, group),
            );
            if (unread.length > 0) {
                findings.push(
                    finding(
                        "info",
                        "factsUnread",
                        `"${declaration.name}" needs ${unread.join(", ")}, which this producer did not read`,
                        { kind: "capability", capability: declaration.name },
                    ),
                );
                continue;
            }

            // A closed issue and a merged pull request have both left (D59): routine, so silent.
            if (declaration.closed !== true && closureOf(facts.position) !== null) continue;

            const handle = new EngineHandle(declaration, facts, externals.resolve);
            const view = projectCapabilityView(declaration, config);
            const evaluated = await intentsFrom(capability, facts, view, handle);

            for (const explanation of handle.explanations) {
                findings.push(
                    explanationFinding(explanation, {
                        kind: "capability",
                        capability: declaration.name,
                    }),
                );
            }
            for (const exemption of handle.exemptions) {
                findings.push(
                    exemptionFinding(exemption, {
                        kind: "capability",
                        capability: declaration.name,
                    }),
                );
            }
            for (const resolver of handle.violations) {
                findings.push(
                    finding(
                        "problem",
                        "undeclaredResolver",
                        `"${declaration.name}" asked for undeclared resolver "${resolver}"`,
                        { kind: "capability", capability: declaration.name },
                    ),
                );
            }
            for (const failure of handle.failures) {
                findings.push(
                    finding(
                        "problem",
                        "resolverFailed",
                        `the resolver failed answering "${declaration.name}" — ${failure}`,
                        { kind: "capability", capability: declaration.name },
                    ),
                );
            }
            if (evaluated.defect !== null) {
                findings.push(
                    finding(
                        "problem",
                        "capabilityFailed",
                        `"${declaration.name}" failed during evaluation: ${evaluated.defect}`,
                        { kind: "capability", capability: declaration.name },
                    ),
                );
            }

            if (handle.skipped && evaluated.intents.length > 0) {
                findings.push(
                    finding(
                        "problem",
                        "intentsAfterSkip",
                        `"${declaration.name}" caught the platform's skip and returned ${String(evaluated.intents.length)} intents, which are refused`,
                        { kind: "capability", capability: declaration.name },
                    ),
                );
                continue;
            }

            for (const intent of evaluated.intents) {
                // The record IS one item: its projection is the only world (architecture.md §2).
                const gated = await gateIntent(intent, declaration, facts, config, externals);
                findings.push(...gated.findings);
                if (gated.approved !== null) approved.push(gated.approved);
            }
        }
    }

    return {
        report: {
            revision: config.revision,
            mode: config.mode,
            repository: read.repository,
            findings,
        },
        approved,
        item: facts === null ? null : facts.item,
    };
}
