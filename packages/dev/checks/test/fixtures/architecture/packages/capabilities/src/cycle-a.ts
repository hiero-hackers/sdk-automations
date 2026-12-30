// no-circular, with cycle-b.ts.
import { b } from "./cycle-b.ts";

export const a = (): string => b();
