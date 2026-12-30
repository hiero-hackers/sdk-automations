// adapter-names-no-own-barrel: a type-only import is still an edge.
import type { adapterNote } from "../index.ts";

export type Note = typeof adapterNote;
