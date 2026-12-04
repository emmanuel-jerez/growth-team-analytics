/**
 * Mirrors `PRODUCT_ROWS` in `app/lib/db/seed.ts`. When marketing adds a new
 * SKU, add it both there and here so campaign-derived product validation stays
 * aligned with seeded products.
 */
const PRODUCT_SLUG_BY_TOKEN: Readonly<Record<string, string>> = {
  NECKCREAM: "neck_cream",
  BELLYCREAM: "belly_cream",
  ARMCREAM: "arm_cream",
  EYEGEL: "eye_gel",
  NECK2PACK: "neck_2_pack",
  SCULPTINGDUO: "sculpting_duo",
  BUTTCREAM: "butt_cream",
  ANTIWRINKLECREAM: "antiwrinkle_cream",
  "REPEAT CUSTOMERS": "repeat_customers",
};

export function productSlugForAttributionProductToken(
  productToken: string,
): string | null {
  return PRODUCT_SLUG_BY_TOKEN[productToken] ?? null;
}
