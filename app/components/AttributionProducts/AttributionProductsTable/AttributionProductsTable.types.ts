import type { AttributionProductsProductRow } from "~/lib/attribution-products/attribution-products.types";

export interface AttributionProductsTableProps {
  rows: ReadonlyArray<AttributionProductsProductRow>;
}

export type AttributionProductsSortKey =
  | "productName"
  | "productAsin"
  | "detailPageViews"
  | "addToCarts"
  | "purchases"
  | "totalProductSales"
  | "unitsSold";

export type AttributionProductsSortDirection = "ascending" | "descending";
