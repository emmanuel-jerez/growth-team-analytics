import type { Database } from "../db";
import type {
  AttributionReportRow,
  AttributionRetryEvent,
  ResolvedAttributionEnv,
} from "./attribution-client.types";
import type { AssertProdSafetyInput } from "./amazon-ingest.types";
import type { IngestSource } from "./ingest.types";
import type {
  CommitIngestRunFailureInput,
  IngestWindow,
  StartIngestRunInput,
} from "./ingest-lifecycle.types";

export const ATTRIBUTION_PRODUCTS_SOURCE: IngestSource =
  "amazon_attribution_products";
export const ATTRIBUTION_PRODUCTS_MARKETPLACE = "AMAZON.COM";
export const ATTRIBUTION_PRODUCTS_CURRENCY = "USD";
export const ATTRIBUTION_PRODUCTS_TIMEZONE = "America/Los_Angeles";

export type AttributionProductConversionType = "promoted" | "brand_halo";

export interface AttributionProductsReportEntry {
  date: string;
  advertiserName: string;
  campaignId: string;
  adGroupId: string;
  publisher: string;
  marketplace: typeof ATTRIBUTION_PRODUCTS_MARKETPLACE;
  productAsin: string;
  productConversionType: "Promoted" | "Brand Halo";
  productName: string;
  brandName: string;
  productCategory: string;
  productSubcategory: string;
  productGroup: string;
  attributedDetailPageViewsClicks14d: string;
  attributedAddToCartClicks14d: string;
  attributedPurchases14d: string;
  unitsSold14d: string;
  attributedSales14d: string;
  brandHaloDetailPageViewsClicks14d: string;
  brandHaloAttributedAddToCartClicks14d: string;
  brandHaloAttributedPurchases14d: string;
  brandHaloUnitsSold14d: string;
  brandHaloAttributedSales14d: string;
}

export interface AttributionProductPerformanceRow {
  date: string;
  advertiserName: string;
  campaignId: string;
  adGroupId: string;
  publisher: string;
  marketplace: typeof ATTRIBUTION_PRODUCTS_MARKETPLACE;
  productAsin: string;
  productConversionType: AttributionProductConversionType;
  productName: string;
  brandName: string;
  productCategory: string;
  productSubcategory: string;
  productGroup: string;
  productSlug: string | null;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: number;
  totalProductSales: string;
  currencyCode: typeof ATTRIBUTION_PRODUCTS_CURRENCY;
  sourceTimezone: typeof ATTRIBUTION_PRODUCTS_TIMEZONE;
}

export interface TransformAttributionProductsResult {
  rows: AttributionProductPerformanceRow[];
  duplicatesCollapsed: number;
}

export type FetchAttributionProductsReport = (
  window: IngestWindow,
) => Promise<AttributionReportRow[]>;

export interface CommitAttributionProductsSuccessInput {
  runId: string;
  window: IngestWindow;
  rows: AttributionProductPerformanceRow[];
  sourceAsOf: string | undefined;
}

export interface AttributionProductsIngestDao {
  startRun: (input: StartIngestRunInput) => Promise<{ id: string }>;
  commitSuccess: (
    input: CommitAttributionProductsSuccessInput,
  ) => Promise<{ rowsWritten: number }>;
  commitFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
}

export interface RunAttributionProductsIngestInput {
  window: IngestWindow;
  fetchReport: FetchAttributionProductsReport;
  dao: AttributionProductsIngestDao;
  logger?: Pick<Console, "log" | "warn">;
}

export interface RunAttributionProductsIngestResult {
  ingestRunId: string;
  status: "succeeded";
  rowsWritten: number;
  duplicatesCollapsed: number;
  window: IngestWindow;
}

export class AttributionProductsIngestError extends Error {
  readonly ingestRunId: string;
  override readonly cause: unknown;

  constructor(message: string, ingestRunId: string, cause: unknown) {
    super(message);
    this.name = "AttributionProductsIngestError";
    this.ingestRunId = ingestRunId;
    this.cause = cause;
  }
}

export interface RunAttributionProductsIngestWithDefaultsInput {
  databaseUrl: string;
  target: string;
  unattended: boolean;
  isTty: boolean;
  prompt: (question: string) => Promise<string>;
  now?: Date;
  explicitWindow?: IngestWindow | null;
  logger?: Pick<Console, "log" | "warn">;
  resolveEnv?: () => ResolvedAttributionEnv;
  createFetchReport?: (
    env: ResolvedAttributionEnv,
    logger: Pick<Console, "log" | "warn">,
  ) => FetchAttributionProductsReport;
  loadDb?: () => Promise<Database>;
  dao?: AttributionProductsIngestDao;
  prodHosts?: readonly string[];
  onRetry?: (event: AttributionRetryEvent) => void;
}

export type { AssertProdSafetyInput, IngestWindow };
