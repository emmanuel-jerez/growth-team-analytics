import type { AttributionProductsCampaignOption } from "~/lib/attribution-products/attribution-products.types";

export interface CampaignSearchResultsProps {
  id: string;
  isVisible: boolean;
  options: ReadonlyArray<AttributionProductsCampaignOption>;
  selectedKey: string;
  onSelect: (key: string) => void;
}
