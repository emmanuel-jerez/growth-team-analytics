import type { AttributionProductsSourceKind } from "~/lib/attribution-products/attribution-products.types";

export interface AttributionProductsHeaderProps {
  campaignId: string | null;
  since: string;
  until: string;
  /** `null` while no campaign is selected and no report has been built. */
  sourceKind: AttributionProductsSourceKind | null;
}
