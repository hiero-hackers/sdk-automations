/**
 * The issues one login holds, open or closed as completed, each with what its labels
 * project to. Who holds ONE item is not here. The two arms are dispatched from `index.ts`.
 */

import {
    meaningsOfLabels,
    skillsOfLabels,
    type ResolverAnswer,
    type ResolverName,
    type ResolverOutput,
} from "@hiero-hackers/automation-core";
import { advertisesNextPage, lastPageFromLink, repoPath } from "../../client/contract.ts";
import { field, jsonArrayOf } from "../../client/untrusted.ts";
import { httpFailure, unavailable, type ResolverFailure } from "../failures.ts";
import { PAGE_SIZE, type ReadContext, type RepositoryReads } from "../items.ts";

/** How many pages one list read may walk before the honest answer is that nobody read it. */
const MAX_LIST_PAGES = 10;

/**
 * Every entry of one login's issue list in one state, or the reason there is no complete answer.
 * A list still advertising a successor past the walk's bound is a failure, not a short list.
 */
async function assignedPages(
    { http, repository, allowance }: RepositoryReads,
    login: string,
    state: "open" | "closed",
): Promise<{ readonly ok: true; readonly entries: readonly unknown[] } | ResolverFailure> {
    const url = `${repoPath(repository)}/issues`;
    const entries: unknown[] = [];
    let lastPage = 1;
    for (let page = 1; page <= MAX_LIST_PAGES; page += 1) {
        const outcome = await http.request(
            {
                url:
                    `${url}?per_page=${String(PAGE_SIZE)}&page=${String(page)}` +
                    `&state=${state}&assignee=${encodeURIComponent(login)}`,
                method: "GET",
            },
            allowance,
        );
        if (!outcome.ok) return httpFailure(outcome, allowance);
        const read = jsonArrayOf(outcome.body);
        if (read === null) return unavailable("GitHub returned malformed assignment data");
        entries.push(...read);
        const link = outcome.headers["link"];
        if (page === 1) lastPage = lastPageFromLink(link) ?? lastPage;
        if (page >= lastPage && !advertisesNextPage(link)) return { ok: true, entries };
    }
    return unavailable(`GitHub assignment pagination exceeded ${String(MAX_LIST_PAGES)} pages`);
}

/** One issue of an assigned list, as far as either reader needs it. */
interface AssignedIssue {
    readonly number: number;
    readonly labels: readonly string[];
    /** GitHub's `state_reason`, unjudged. */
    readonly closedAs: unknown;
}

/**
 * One list entry: `null` is a pull request, or an issue the login does not hold.
 * The `assignee=` filter's answer is re-checked, and a shape that is not GitHub's is `"unparsable"`.
 */
function assignedIssue(entry: unknown, wanted: string): AssignedIssue | null | "unparsable" {
    const number = field(entry, "number");
    const labels = field(entry, "labels");
    const assignees = field(entry, "assignees");
    if (
        typeof number !== "number" ||
        !Number.isSafeInteger(number) ||
        number < 1 ||
        !Array.isArray(labels) ||
        !Array.isArray(assignees)
    ) {
        return "unparsable";
    }
    if (field(entry, "pull_request") !== undefined) return null;

    const names: string[] = [];
    for (const label of labels) {
        const name = field(label, "name");
        if (typeof name !== "string") return "unparsable";
        names.push(name);
    }
    // Read every login before judging any: a bad shape must REFUSE, not fail to match.
    const holders: string[] = [];
    for (const assignee of assignees) {
        const each = field(assignee, "login");
        if (typeof each !== "string") return "unparsable";
        holders.push(each.toLowerCase());
    }
    return holders.includes(wanted)
        ? { number, labels: names, closedAs: field(entry, "state_reason") }
        : null;
}

/** One login's issues in one state, every entry parsed, or the reason nobody read them. */
async function assignedIssues(
    options: RepositoryReads,
    input: unknown,
    state: "open" | "closed",
    asked: ResolverName,
): Promise<{ readonly ok: true; readonly issues: readonly AssignedIssue[] } | ResolverFailure> {
    const login = field(input, "login");
    if (typeof login !== "string" || login.length === 0) {
        return unavailable(`${asked} requires a valid login`);
    }

    const listed = await assignedPages(options, login, state);
    if (!listed.ok) return listed;

    const wanted = login.toLowerCase();
    const issues: AssignedIssue[] = [];
    for (const entry of listed.entries) {
        const issue = assignedIssue(entry, wanted);
        if (issue === "unparsable") return unavailable("GitHub returned malformed assignment data");
        if (issue !== null) issues.push(issue);
    }
    return { ok: true, issues };
}

/** Every open issue one login is assigned to, with the meanings its labels projected to. */
export async function openAssignments(
    options: ReadContext,
    input: unknown,
): Promise<ResolverAnswer<ResolverOutput<"openAssignments">>> {
    const read = await assignedIssues(options, input, "open", "openAssignments");
    if (!read.ok) return read;
    return {
        ok: true,
        value: read.issues.map(({ number, labels }) => ({
            item: { kind: "issue", number },
            meanings: meaningsOfLabels(options.config, labels),
        })),
    };
}

/** GitHub's reason for an issue closed as done; any other reason is no completion (D272). */
const COMPLETED = "completed";

/**
 * Every issue one login is assigned to that closed as completed, with its skill tiers.
 * A closed issue carrying no reason is a failure to read, never a completion.
 */
export async function completedAssignments(
    options: ReadContext,
    input: unknown,
): Promise<ResolverAnswer<ResolverOutput<"completedAssignments">>> {
    const read = await assignedIssues(options, input, "closed", "completedAssignments");
    if (!read.ok) return read;
    if (read.issues.some(({ closedAs }) => typeof closedAs !== "string")) {
        return unavailable("GitHub returned malformed assignment data");
    }
    return {
        ok: true,
        value: read.issues
            .filter(({ closedAs }) => closedAs === COMPLETED)
            .map(({ number, labels }) => ({
                item: { kind: "issue", number },
                skills: skillsOfLabels(options.config, labels),
            })),
    };
}
