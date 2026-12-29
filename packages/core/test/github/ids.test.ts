import { describe, it, expect } from "vitest";
import { asDeliveryGuid } from "../../src/github/ids.js";

describe("the delivery GUID (experiment 6.2)", () => {
    it("accepts the X-GitHub-Delivery GUID used to deduplicate webhook deliveries", () => {
        const guid = "0b989ba4-242f-11e5-81e1-c7b6966d2516";
        expect(asDeliveryGuid(guid)).toBe(guid);
    });

    it("rejects an uppercased GUID: a case-variant would be a second delivery, not a duplicate", () => {
        expect(asDeliveryGuid("0B989BA4-242F-11E5-81E1-C7B6966D2516")).toBeUndefined();
        expect(asDeliveryGuid("0b989ba4-242f-11e5-81e1-c7b6966d251A")).toBeUndefined();
    });

    it("rejects a string of digits, which is GitHub's other delivery identifier", () => {
        expect(asDeliveryGuid("3832900504397021184")).toBeUndefined();
    });

    it("rejects coercible objects and strings with GUID prefixes or suffixes", () => {
        const guid = "0b989ba4-242f-11e5-81e1-c7b6966d2516";
        expect(
            // @ts-expect-error — runtime callers may still violate the boundary
            asDeliveryGuid({ toString: () => guid }),
        ).toBeUndefined();
        expect(asDeliveryGuid(`prefix-${guid}`)).toBeUndefined();
        expect(asDeliveryGuid(`${guid}-suffix`)).toBeUndefined();
    });
});
