/** One run's record. It is built empty and is gone when the run ends (D257). */

import { Ledger } from "./ledger.js";

export class Store {
    readonly ledger = new Ledger();
}
