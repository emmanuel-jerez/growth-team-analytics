import type { AttributionProductsCampaignOption } from "~/lib/attribution-products/attribution-products.types";

export interface CampaignSearchProps {
  options: ReadonlyArray<AttributionProductsCampaignOption>;
  selectedKey: string;
  disabled: boolean;
  onSelect: (key: string) => void;
}
