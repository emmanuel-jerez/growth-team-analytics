import type {
  SpApiRequestOptions,
  SpApiRetryEvent,
  SpApiRuntime,
} from "./amazon-spapi-client.types";

export type { SpApiRetryEvent, SpApiRuntime };

export interface DataKioskRequestOptions extends SpApiRequestOptions {
  onRetry?: ((event: SpApiRetryEvent) => void) | undefined;
  runtime?: SpApiRuntime | undefined;
}

export interface DataKioskDocumentLink {
  documentId: string;
  url: string;
  compressionAlgorithm?: "GZIP";
}

export interface DataKioskQuery {
  queryId: string;
  processingStatus: string;
  createdTime?: string;
  processingStartTime?: string;
  processingEndTime?: string;
  dataDocumentId?: string;
  errorDocumentId?: string;
}

export interface DataKioskAsinTrendRow {
  date: string;
  childAsin: string;
  marketplaceId: string;
  orderedProductSalesAmount: number;
  orderedProductSalesB2BAmount?: number;
  unitsOrdered: number;
  unitsOrderedB2B?: number;
  currencyCode: string;
  b2bCurrencyCode?: string;
}

export interface DataKioskDailySummaryTrendRow {
  date: string;
  marketplaceId: string;
  orderedProductSalesAmount: number;
  orderedProductSalesB2BAmount?: number;
  currencyCode: string;
  b2bCurrencyCode?: string;
}
