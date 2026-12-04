import type { NewSalesChannel } from "./db.types";

export const AMAZON_SALES_CHANNEL_ROW: NewSalesChannel = {
  slug: "amazon",
  displayName: "Amazon",
};

export const SALES_CHANNEL_ROWS: NewSalesChannel[] = [AMAZON_SALES_CHANNEL_ROW];
