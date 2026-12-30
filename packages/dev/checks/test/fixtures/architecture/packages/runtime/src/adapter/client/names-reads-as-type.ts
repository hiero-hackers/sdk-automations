// adapter-client-names-no-reads-or-writes: a type-only import is still an edge.
import type { facts } from "../reads/facts.ts";

export type Facts = typeof facts;
