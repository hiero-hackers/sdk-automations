// core-intents-name-no-capability: a type-only import is still an edge.
import type { Declared } from "../capability/declaration.ts";

export type ReturnedBy = Declared["name"];
