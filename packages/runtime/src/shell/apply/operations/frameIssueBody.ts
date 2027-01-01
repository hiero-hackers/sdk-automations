/** Writing one skill tier's header and footer into an issue body: the body read just before the write, and the read that proves it. */

import { frameBody, frameOf, type FrameRefusal } from "@hiero-hackers/automation-core";
import type { OperationHandler } from "./handler.ts";

/** Each refusal as the sentence a maintainer reads beside the code. */
const WHY: { readonly [R in FrameRefusal]: string } = {
    frameTextUnusable: "the header or footer is blank, too long, or holds one of the App's markers",
    markersBroken: "the body's header and footer markers cannot be read, so nothing was guessed",
    bodyTooLong: "the body with its header and footer would pass GitHub's limit on an issue body",
};

export const frameIssueBody: OperationHandler<"frameIssueBody"> = {
    verbs: ["frameIssueBody"],
    traits: { recordsWarning: false, activityRead: false },

    plan: ({ intent }) =>
        intent.item.kind === "issue"
            ? { ok: true, calls: [{ verb: "frameIssueBody", ...intent.desired }] }
            : {
                  ok: false,
                  code: "headerFooterRefused",
                  detail: "only an issue's body takes a header and footer",
              },

    /** The framing's own refusal, judged on the body as it stands before anything is sent. */
    async hold(call, pass) {
        const seen = await pass.reader.issueBody(pass.item);
        if (!seen.ok) return null;
        const framing = frameBody(seen.value, call);
        return framing.ok ? null : { code: "headerFooterRefused", detail: WHY[framing.why] };
    },

    /** Read, frame, write. GitHub guards no write (6.18), so the read is the last thing before it. */
    async send(call, pass) {
        const seen = await pass.reader.issueBody(pass.item);
        if (!seen.ok) {
            return { outcome: "retryLater", detail: `the body read failed: ${seen.detail}` };
        }
        const framing = frameBody(seen.value, call);
        if (!framing.ok) return { outcome: "conflict", detail: WHY[framing.why] };
        if (!framing.changed) return { outcome: "already" };
        return await pass.writer.updateIssueBody(pass.item, framing.body, pass.allowance);
    },

    /** The body, read again, framed for this tier. */
    async confirm(call, pass) {
        const seen = await pass.reader.issueBody(pass.item);
        if (!seen.ok) return "unknown";
        return frameOf(seen.value) === call.tier ? "held" : "notHeld";
    },
};
