/**
 * The Action's entry point: bundled as `dist/action.js` and run by the runner as `node dist/action.js`.
 * Locally, `pnpm --filter … action`.
 */

import { runEntry } from "./entry.ts";

process.exitCode = await runEntry(process.env);
