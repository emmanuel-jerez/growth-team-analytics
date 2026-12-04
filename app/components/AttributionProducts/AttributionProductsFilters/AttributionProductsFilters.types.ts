import type {
  AttributionProductsCampaignIdentity,
  AttributionProductsCampaignOption,
} from "~/lib/attribution-products/attribution-products.types";
import type { MonthDescriptor } from "~/lib/months/months.types";

export interface AttributionProductsFiltersProps {
  campaignOptions: ReadonlyArray<AttributionProductsCampaignOption>;
  selectedCampaign: AttributionProductsCampaignIdentity | null;
  months: ReadonlyArray<MonthDescriptor>;
  since: string;
  until: string;
  isLoading: boolean;
  isCampaignListTruncated: boolean;
}
