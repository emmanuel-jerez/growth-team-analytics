import { PRODUCT_ROWS } from "../db/product-seeds";

const UNIT_DEMAND_EXCLUDED_PRODUCT_SLUGS: ReadonlySet<string> = new Set([
  "repeat_customers",
]);

export const UNIT_DEMAND_PRODUCT_ROWS = PRODUCT_ROWS.filter(
  (product) => !isUnitDemandExcludedProductSlug(product.slug),
);

export function isUnitDemandExcludedProductSlug(productSlug: string): boolean {
  return UNIT_DEMAND_EXCLUDED_PRODUCT_SLUGS.has(productSlug);
}
