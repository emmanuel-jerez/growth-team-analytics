import type {
  AttributionProductsCampaignIdentity,
  AttributionProductsCampaignOption,
  AttributionProductsReport,
} from "~/lib/attribution-products/attribution-products.types";
import type { MonthDescriptor } from "~/lib/months/months.types";

export interface AttributionProductsLoaderData {
  since: string;
  until: string;
  months: ReadonlyArray<MonthDescriptor>;
  selectedCampaign: AttributionProductsCampaignIdentity | null;
  campaignOptions: ReadonlyArray<AttributionProductsCampaignOption>;
  isCampaignListTruncated: boolean;
  report: AttributionProductsReport | null;
}
