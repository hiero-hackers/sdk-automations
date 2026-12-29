/** GitHub's delivery GUID, branded so no other string reaches the code that expects one. */

declare const deliveryGuidBrand: unique symbol;

/** The GUID carried by `X-GitHub-Delivery`; the durable deduplication key. */
export type DeliveryGuid = string & { readonly [deliveryGuidBrand]: true };

// Lowercase only: the store compares GUIDs as bytes, so a case variant would admit a second delivery.
const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function asDeliveryGuid(raw: string): DeliveryGuid | undefined {
    return typeof raw === "string" && GUID_PATTERN.test(raw) ? (raw as DeliveryGuid) : undefined;
}
