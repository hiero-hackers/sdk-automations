/**
 * The live configuration read: `hammock.yml` at the repository's default branch, or the
 * file under its earlier name where there is none.
 * Absence is re-corroborated on every load, deliberately unmemoized (D51, D122).
 */

import { Buffer } from "node:buffer";
import {
    ABSENT_CONFIG_REVISION,
    CONFIG_PATHS,
    LEGACY_CONFIG_PATH,
    type ConfigLoadOutcome,
    type ConfigSource,
    type RepositoryRef,
    revisionOf,
} from "@hiero-hackers/automation-core";
import type { Allowance } from "../client/allowance.ts";
import { repoPath, type GitHubHttpClient } from "../client/contract.ts";
import { field, jsonRecordOf } from "../client/untrusted.ts";

/** Seams the composition root supplies. */
export interface GitHubConfigSourceOptions {
    readonly client: GitHubHttpClient;
    readonly repository: RepositoryRef;
    /** The lane this read is charged to; a lane with none is charged nowhere (D192). */
    readonly allowance?: Allowance;
    /** Told when the file was read under its earlier name, so the run can say so. */
    readonly onLegacyPath?: () => void;
}

const BLOB_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * A document, a defect of the committed file, or a shape we do not know.
 * Exported with its decoder: `configAtHead` reads the same endpoint at another ref.
 */
export type DecodedContents =
    | { readonly kind: "document"; readonly revision: string; readonly text: string }
    | { readonly kind: "defective"; readonly detail: string; readonly revision: string }
    | { readonly kind: "unrecognized" };

export function decodeContents(body: string): DecodedContents {
    const response = jsonRecordOf(body);
    const sha = field(response, "sha");
    // Stryker disable next-line ConditionalExpression,LogicalOperator: field() answers undefined on null and test() stringifies non-strings to a miss — the leading arms are for readers.
    if (response === null || typeof sha !== "string" || !BLOB_SHA.test(sha)) {
        return { kind: "unrecognized" };
    }
    const type = field(response, "type");
    if (type !== "file") {
        return {
            kind: "defective",
            detail: `the config path is not a file (type ${String(type)})`,
            revision: `git:${sha}`,
        };
    }
    const content = field(response, "content");
    // GitHub answers `encoding: "none"` with empty content over 1 MB.
    if (field(response, "encoding") !== "base64" || typeof content !== "string") {
        return {
            kind: "defective",
            detail: "the config file's content is not retrievable inline (too large?)",
            revision: `git:${sha}`,
        };
    }
    const encoded = content.replace(/[\r\n]/g, "");
    try {
        const bytes = Buffer.from(encoded, "base64");
        if (bytes.toString("base64") !== encoded) {
            return {
                kind: "defective",
                detail: "the config file's content is not valid base64",
                revision: `git:${sha}`,
            };
        }
        /**
         * The content hash, not the blob sha: the same text yields the same revision (D122).
         * The WHATWG default drops a leading BOM, matched by `fileConfigSource`.
         */
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return { kind: "document", revision: revisionOf(text), text };
    } catch {
        return {
            kind: "defective",
            detail: "the config file is not valid UTF-8",
            revision: `git:${sha}`,
        };
    }
}

/** A contents answer as a load's outcome. */
function loadedFrom(body: string): ConfigLoadOutcome {
    const decoded = decodeContents(body);
    switch (decoded.kind) {
        case "document":
            return { ok: true, document: { revision: decoded.revision, text: decoded.text } };
        case "defective":
            return {
                ok: false,
                permanent: true,
                detail: decoded.detail,
                revision: decoded.revision,
            };
        case "unrecognized":
            return { ok: false, permanent: false, detail: "unrecognized contents response shape" };
    }
}

export function githubConfigSource({
    client,
    repository,
    allowance,
    onLegacyPath,
}: GitHubConfigSourceOptions): ConfigSource {
    const repoUrl = repoPath(repository);

    /** A bare 404 proves nothing; only a visible repository makes it absence. */
    const corroboratedAbsence = async (): Promise<ConfigLoadOutcome> => {
        const repo = await client.request({ method: "GET", url: repoUrl }, allowance);
        if (repo.ok) {
            return { ok: true, document: { revision: ABSENT_CONFIG_REVISION, text: "" } };
        }
        return {
            ok: false,
            permanent: false,
            detail: "config 404 without a visible repository — access, not absence",
        };
    };

    return {
        /** The first name present is the file; a name that is not there sends the read to the next. */
        async load(): Promise<ConfigLoadOutcome> {
            for (const path of CONFIG_PATHS) {
                const outcome = await client.request(
                    { method: "GET", url: `${repoUrl}/contents/${path}` },
                    allowance,
                );
                if (outcome.ok) {
                    if (path === LEGACY_CONFIG_PATH) onLegacyPath?.();
                    return loadedFrom(outcome.body);
                }
                if (outcome.failure.kind !== "notFoundOrNotInstalled") {
                    return {
                        ok: false,
                        permanent: false,
                        detail: `config read failed: ${outcome.failure.kind}`,
                    };
                }
            }
            return corroboratedAbsence();
        },
    };
}
