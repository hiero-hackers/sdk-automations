/** The closed vocabularies a capability chooses from and cannot extend (D61, P3). */

import type { Command, ConfigResult, MappableMeaning, Skill } from "./config/index.ts";
import type { PermissionGrant } from "./github/index.ts";
import type { ActionClass } from "./safety/index.ts";
import type {
    EntityKind,
    IssueMeaning,
    PrMeaning,
    Projection,
    TransitionCause,
} from "./workflow/index.ts";

// ─── References and explanations ─────────────────────────────────────

export interface RepositoryRef {
    readonly owner: string;
    readonly repo: string;
}

/** GitHub numbers issues and pull requests in one sequence per repository. */
export interface ItemRef {
    readonly kind: EntityKind;
    readonly number: number;
}

/** The explanation every intent carries, as structure rather than prose. */
export interface StructuredExplanation {
    readonly capability: string;
    readonly summary: string;
    readonly detail: readonly string[];
}

/** A cause is always dated (architecture.md §5). */
export interface DatedCause {
    readonly cause: string;
    readonly observedAt: Date;
    readonly deliveryId?: string;
    /** Who or what the occasion concerns when several share a clock. */
    readonly subject?: string;
}

// ─── The facts a capability reads ────────────────────────────────────

/** What woke the platform. Metadata a capability may log, never branch on. */
export type Trigger =
    | { readonly kind: "event"; readonly event: string; readonly deliveryId?: string }
    | { readonly kind: "sweep" };

/** A group the producer did not read; the engine records `factsUnread` and skips. */
export type Unread = "unread";

/** The one value `Unread` has — what a producer marks an unread group with. */
export const UNREAD: Unread = "unread";

/** Whoever caused this record, or `null` on a sweep — never an `Unread`. */
export interface Actor {
    readonly login: string;
}

/** One assignee of an item, with the clock that assignment started. */
export interface AssigneeClock {
    readonly login: string;
    readonly assignedAt: Date;
    /** The last `/working` comment by this person, the one reset that applies to any clock. */
    readonly lastWorkingAt: Date | null;
}

/** A pull request's linked issue, carrying its own assignees' clocks. */
export interface LinkedIssue {
    readonly item: ItemRef;
    readonly assignees: readonly AssigneeClock[];
}

/** One issue, as the platform read it (D141). */
export interface IssueFacts {
    readonly kind: "issue";
    readonly repository: RepositoryRef;
    readonly item: ItemRef;
    readonly observedAt: Date;
    readonly trigger: Trigger;
    /** Who opened the item — always read, so there is no honest `Unread` for it. */
    readonly author: string;
    readonly actor: Actor | null;
    /** The issue transition this observation carries, or `null` when it carries none. */
    readonly arrival:
        | { readonly kind: "opened" }
        | {
              readonly kind: "label";
              readonly change: "added" | "removed";
              readonly meaning: MappableMeaning | null;
              readonly skill: Skill | null;
          }
        | null;
    /** Always read: the projection every gate judges by. */
    readonly position: Projection<IssueMeaning>;
    /** GitHub's current discussion lock state — a group, so only a capability that declares it sees it (D211). */
    readonly locked: boolean | Unread;
    /** The mapped skill tiers the issue carries, easiest first. */
    readonly skills: readonly Skill[] | Unread;
    readonly assignees: readonly AssigneeClock[] | Unread;
    readonly links: { readonly openPullRequests: readonly ItemRef[] } | Unread;
    /** The comment's command as a catalogue name; `issued: null` when it issued none. */
    readonly command:
        { readonly issued: Command | null; readonly by: string; readonly at: Date } | Unread;
}

/** One pull request, as the platform read it; `IssueFacts`'s notes hold unchanged. */
export interface PullRequestFacts {
    readonly kind: "pullRequest";
    readonly repository: RepositoryRef;
    readonly item: ItemRef;
    readonly observedAt: Date;
    readonly trigger: Trigger;
    readonly author: string;
    readonly actor: Actor | null;
    readonly position: Projection<PrMeaning>;
    readonly assignees: readonly AssigneeClock[] | Unread;
    /** Each linked issue with its own assignees' clocks — what a close releases alongside. */
    readonly links: { readonly issues: readonly LinkedIssue[] } | Unread;
    readonly review:
        | {
              /** The newest change request a reviewer still stands by, or `null` when none does. */
              readonly changesRequestedAt: Date | null;
              readonly reapableSince: Readonly<
                  Record<"needsRevision" | "changesRequested" | "draft", Date>
              >;
              readonly lastCommitAt: Date | null;
          }
        | Unread;
    /** Whether the author has offered the pull request for review yet, and when they opened it. */
    readonly readiness: { readonly draft: boolean; readonly openedAt: Date } | Unread;
}

/** One record, one item — whatever woke the platform. */
export type Facts = IssueFacts | PullRequestFacts;

/** The item kinds a capability may declare. */
export const FACT_KINDS = ["issue", "pullRequest"] as const;

export type FactKind = (typeof FACT_KINDS)[number];

/** The groups a capability may declare a need for. */
export const FACT_GROUPS = [
    "locked",
    "skills",
    "assignees",
    "links",
    "review",
    "readiness",
    "command",
] as const;

export type FactGroup = (typeof FACT_GROUPS)[number];

/** The groups kind `K`'s record holds, read off its interface. */
export type GroupOf<K extends FactKind> = Extract<keyof Extract<Facts, { kind: K }>, FactGroup>;

// A catalogue's keys must be exactly its name list; this half forces the reverse.
type AssertNever<T extends never> = T;
// ─── The resolver catalogue ──────────────────────────────────────────

/** Every question a capability may ask the platform. */
export const RESOLVER_NAMES = [
    "linkedIssues",
    "isAutomationActor",
    "commitAttestations",
    "mergeability",
    "assigneesOf",
    "openAssignments",
    "completedAssignments",
    "configAtHead",
    "changesRequested",
    "reviewActivity",
    "contributionCounts",
    "noticesOn",
] as const;

export type ResolverName = (typeof RESOLVER_NAMES)[number];

/** One commit of a pull request; the message body is never carried. */
export interface CommitAttestation {
    readonly sha: string;
    /** The first line of the commit message — untrusted text. */
    readonly summary: string;
    readonly signedOff: boolean;
    readonly verified: boolean;
    /** The committer's date, which its author can set (D241). */
    readonly committedAt: Date;
    /** More than one parent — GitHub's own merge commit, exempt from DCO. */
    readonly merge: boolean;
}

/** When a pull request was last handed to its reviewers, and when each of them last answered. */
export interface ReviewActivity {
    /** The newest "ready for review" mark, or `null` where the pull request was never marked. */
    readonly readyAt: Date | null;
    readonly requestedAt: Date | null;
    /** Each reviewer's newest submitted review; a bot's is left out, a deleted account's login is `null`. */
    readonly reviewed: readonly { readonly login: string | null; readonly at: Date }[];
}

/** One person's pull requests in this repository, as search counts them (D280). */
export interface ContributionCounts {
    readonly merged: number;
    /** Pull requests someone else opened that carry a submitted review of theirs. */
    readonly reviewed: number;
}

/** The file a pull request's test merge was made on, parsed, or why there is none to compare (D283). */
export type ConfigBefore =
    /** GitHub judged the merge a conflict, so it holds no test merge. */
    | { readonly compared: false; readonly why: "conflicting" }
    /** GitHub has not judged the merge yet: the seconds after a push to either branch. */
    | { readonly compared: false; readonly why: "mergeUnknown" }
    /** The pull request targets `branch`, and the file is read on the default branch. */
    | { readonly compared: false; readonly why: "notDefaultBranch"; readonly branch: string }
    | {
          readonly compared: true;
          /** The default branch, and the commit of it the test merge was made on. */
          readonly branch: string;
          readonly commit: string;
          /** The default branch has since moved to a different file from the one compared. */
          readonly stale: boolean;
          readonly result: ConfigResult;
      };

/** What a pull request does to `sdk-automations.yml`: the PARSED results, never the text. */
export type ConfigAtHead =
    | { readonly touched: false }
    | {
          readonly touched: true;
          readonly revision: string;
          /** The file as merged where `before` compares, else the pull request's own copy. */
          readonly result: ConfigResult;
          readonly before: ConfigBefore;
      };

/** Every resolver's question and answer shape; the catalogue table is generated from it. */
export interface ResolverCatalogue extends Record<ResolverName, unknown> {
    readonly linkedIssues: {
        readonly input: { readonly item: ItemRef };
        readonly output: readonly ItemRef[];
    };
    readonly isAutomationActor: {
        readonly input: { readonly login: string };
        readonly output: boolean;
    };
    /** Every commit of a pull request; a list GitHub truncates fails rather than shortens. */
    readonly commitAttestations: {
        readonly input: { readonly item: ItemRef };
        readonly output: readonly CommitAttestation[];
    };
    /** Can GitHub merge this cleanly? Its `null` is a failure to answer, not a `false`. */
    readonly mergeability: {
        readonly input: { readonly item: ItemRef };
        readonly output: boolean;
    };
    /** Who is assigned to one item right now, by login — never a bot filter. */
    readonly assigneesOf: {
        readonly input: { readonly item: ItemRef };
        readonly output: readonly string[];
    };
    /** Every open issue in THIS repository one login is assigned to, with its meanings (D57). */
    readonly openAssignments: {
        readonly input: { readonly login: string };
        readonly output: readonly {
            readonly item: ItemRef;
            readonly meanings: readonly MappableMeaning[];
        }[];
    };
    /** Every issue here one login is assigned to that closed as completed, with its tiers (D272). */
    readonly completedAssignments: {
        readonly input: { readonly login: string };
        readonly output: readonly {
            readonly item: ItemRef;
            readonly skills: readonly Skill[];
        }[];
    };
    /** Did this pull request change `sdk-automations.yml`, and what does it parse to at head? */
    readonly configAtHead: {
        readonly input: { readonly item: ItemRef };
        readonly output: ConfigAtHead;
    };
    /** When the newest change request still standing was made; `null` is none standing. */
    readonly changesRequested: {
        readonly input: { readonly item: ItemRef };
        readonly output: Date | null;
    };
    /** The ready mark, the review requests and the submitted reviews of one pull request. */
    readonly reviewActivity: {
        readonly input: { readonly item: ItemRef };
        readonly output: ReviewActivity;
    };
    /** One login's pull requests merged and reviewed here; a login with none here is a failure to read. */
    readonly contributionCounts: {
        readonly input: { readonly login: string };
        readonly output: ContributionCounts;
    };
    /** One capability's notices on an item, each with the login its marker proves it addresses. */
    readonly noticesOn: {
        readonly input: { readonly item: ItemRef; readonly capability: string };
        readonly output: readonly { readonly login: string; readonly body: string }[];
    };
}
type _ResolverCatalogueNamesAreExact = AssertNever<Exclude<keyof ResolverCatalogue, ResolverName>>;

export type ResolverInput<Q extends ResolverName> = ResolverCatalogue[Q]["input"];

/** What it answers with, before `ResolverAnswer` wraps the failure case. */
export type ResolverOutput<Q extends ResolverName> = ResolverCatalogue[Q]["output"];

/** "Unknown is not an answer" (architecture.md §2): an empty answer is not a failed one. */
export type ResolverAnswer<T> =
    | { readonly ok: true; readonly value: T }
    | {
          readonly ok: false;
          readonly reason: "noPermission" | "rateLimited" | "unavailable" | "notConfigured";
          readonly detail: string;
      };

// ─── The intent catalogue ────────────────────────────────────────────

/** The purposes a managed comment may serve; a `warning` carries architecture.md §5's facts. */
export const MANAGED_COMMENT_KINDS = ["summary", "warning", "notice"] as const;

export type ManagedCommentKind = (typeof MANAGED_COMMENT_KINDS)[number];

/**
 * What the App says once an act has landed, under the managed notice `topic` names. The platform
 * posts it after the act and only then, so it can never announce an act that did not happen.
 */
export interface ActNotice {
    readonly topic: string;
    readonly body: string;
}

/**
 * The desired-outcome payload per operation; comment
 * identity D125/D145, `applyMappedLabel` D4/D78, `releaseAssignment` D63/D141.
 */
export interface IntentCatalogue {
    readonly postManagedComment: {
        readonly kind: ManagedCommentKind;
        readonly topic?: string;
        readonly body: string;
        /** A principal to address the comment to, by NAME; not part of identity (D145). */
        readonly mention?: string;
    };
    readonly applyMappedLabel: {
        readonly meaning: MappableMeaning;
        readonly cause: TransitionCause;
    };
    readonly assign: { readonly login: string; readonly notice?: ActNotice };
    readonly unassign: { readonly login: string; readonly notice?: ActNotice };
    readonly releaseAssignment: { readonly login: string };
    readonly closePullRequest: { readonly reason: string };
    readonly lockIssue: { readonly reason: string };
    readonly unlockIssue: { readonly reason: string };
    /** One tier's two blocks as text; the platform owns their markers and their place. */
    readonly frameIssueBody: {
        readonly tier: Skill;
        readonly header: string;
        readonly footer: string;
    };
}

export type IntentOperation = keyof IntentCatalogue & string;

/** How a retry must behave after a lost response; `nonIdempotent` needs read-back. */
export type IdempotencyClass = "idempotent" | "nonIdempotent";

/** The facts the platform owns about an operation — never the capability. */
export interface OperationFacts {
    readonly idempotencyClass: IdempotencyClass;
    readonly actionClassFloor: ActionClass;
    readonly permission: PermissionGrant;
}
