import type { Database } from "../db";
import type { AssertProdSafetyInput } from "./amazon-ingest.types";
import type { IngestSource } from "./ingest.types";
import type {
  CommitIngestRunFailureInput,
  IngestWindow,
  StartIngestRunInput,
} from "./ingest-lifecycle.types";

export const ATTRIBUTION_PRODUCTS_CSV_SOURCE: IngestSource =
  "amazon_attribution_products_csv";
export const ATTRIBUTION_PRODUCTS_CSV_MARKETPLACE = "AMAZON.COM";
export const ATTRIBUTION_PRODUCTS_CSV_CURRENCY = "USD";
export const ATTRIBUTION_PRODUCTS_CSV_TIMEZONE = "America/Los_Angeles";

export interface AttributionProductsCsvImportContext {
  advertiserName: string;
  campaignId: string;
  sourceFileName: string;
}

export interface AttributionProductsCsvPerformanceRow extends AttributionProductsCsvImportContext {
  date: string;
  productAsin: string;
  productName: string;
  productSlug: string | null;
  detailPageViews: number;
  addToCarts: number;
  purchases: number;
  unitsSold: null;
  totalProductSales: string;
  marketplace: typeof ATTRIBUTION_PRODUCTS_CSV_MARKETPLACE;
  currencyCode: typeof ATTRIBUTION_PRODUCTS_CSV_CURRENCY;
  sourceTimezone: typeof ATTRIBUTION_PRODUCTS_CSV_TIMEZONE;
}

export interface TransformAttributionProductsCsvResult {
  rows: AttributionProductsCsvPerformanceRow[];
  duplicatesCollapsed: number;
}

export interface AttributionProductsCsvImportCliInput extends AttributionProductsCsvImportContext {
  filePath: string;
  window: IngestWindow;
}

export interface CommitAttributionProductsCsvImportSuccessInput {
  runId: string;
  window: IngestWindow;
  context: AttributionProductsCsvImportContext;
  rows: AttributionProductsCsvPerformanceRow[];
  sourceAsOf: string | undefined;
}

export interface AttributionProductsCsvImportDao {
  startRun: (input: StartIngestRunInput) => Promise<{ id: string }>;
  commitSuccess: (
    input: CommitAttributionProductsCsvImportSuccessInput,
  ) => Promise<{ rowsWritten: number }>;
  commitFailure: (input: CommitIngestRunFailureInput) => Promise<void>;
}

export interface RunAttributionProductsCsvImportInput {
  context: AttributionProductsCsvImportContext;
  window: IngestWindow;
  rows: AttributionProductsCsvPerformanceRow[];
  duplicatesCollapsed: number;
  dao: AttributionProductsCsvImportDao;
  logger?: Pick<Console, "log" | "warn">;
}

export interface RunAttributionProductsCsvImportResult {
  ingestRunId: string;
  status: "succeeded";
  rowsWritten: number;
  duplicatesCollapsed: number;
  window: IngestWindow;
}

export interface RunAttributionProductsCsvImportWithDefaultsInput {
  cliInput: AttributionProductsCsvImportCliInput;
  databaseUrl: string;
  target: string;
  unattended: boolean;
  isTty: boolean;
  prompt: (question: string) => Promise<string>;
  logger?: Pick<Console, "log" | "warn">;
  readCsv?: (filePath: string) => Promise<string>;
  loadDb?: () => Promise<Database>;
  dao?: AttributionProductsCsvImportDao;
  prodHosts?: readonly string[];
}

export class AttributionProductsCsvImportError extends Error {
  readonly ingestRunId: string;
  override readonly cause: unknown;

  constructor(message: string, ingestRunId: string, cause: unknown) {
    super(message);
    this.name = "AttributionProductsCsvImportError";
    this.ingestRunId = ingestRunId;
    this.cause = cause;
  }
}

export type { AssertProdSafetyInput, IngestWindow };
