import type { AttributionProductsReport } from "~/lib/attribution-products/attribution-products.types";

export interface AttributionProductsReportProps {
  report: AttributionProductsReport | null;
  isLoading: boolean;
}
