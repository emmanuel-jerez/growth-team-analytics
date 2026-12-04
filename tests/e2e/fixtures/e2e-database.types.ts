import type { Database } from "~/lib/db";
import type {
  NewCroSplitTest,
  NewCroSplitTestMember,
  NewDailyAdGroupPerformance,
  NewDailyAdPerformance,
  NewDailyAttributionProductPerformance,
  NewDailyProductRevenue,
  NewDailySummary,
  NewDestinationUrlMapping,
  NewIngestRun,
} from "~/lib/db/db.types";
import type {
  dailyAttributionPerformance,
  metaAdGroupUrlMappings,
} from "~/lib/db/schema";

export interface E2eDateRange {
  since: string;
  until: string;
}

export interface E2eDashboardScenario {
  dates: readonly [string, string, string];
  summaryRows: ReadonlyArray<NewDailySummary>;
  productRevenueRows: ReadonlyArray<NewDailyProductRevenue>;
  adPerformanceRows: ReadonlyArray<NewDailyAdPerformance>;
  attributionPerformanceRows: ReadonlyArray<
    typeof dailyAttributionPerformance.$inferInsert
  >;
  adGroupPerformanceRows: ReadonlyArray<NewDailyAdGroupPerformance>;
  ingestRunRows: ReadonlyArray<NewIngestRun>;
}

export interface E2eAttributionProductsScenario {
  campaignId: string;
  advertiserName: string;
  dates: readonly [string, string, string];
  factRows: ReadonlyArray<NewDailyAttributionProductPerformance>;
  ingestRun: NewIngestRun;
}

export interface E2eUrlMappingScenario {
  id: string;
  row: NewDestinationUrlMapping;
}

export interface E2eCroSplitTestScenario {
  id: string;
  row: NewCroSplitTest;
  members: ReadonlyArray<NewCroSplitTestMember>;
}

export interface E2eMetaAdGroupMappingScenario {
  row: typeof metaAdGroupUrlMappings.$inferInsert;
}

export interface E2eIntelligemsReviewScenario {
  searchToken: string;
  controlUrl: string;
  variantUrl: string;
  unmappedUrl: string;
  readyExperienceId: string;
  readyExperienceName: string;
  gapExperienceId: string;
  gapExperienceName: string;
}

export interface E2eDatabase {
  db: Database;
  runId: string;
  prefix: string;
  dateRange: E2eDateRange;
  seedBaseLookups: () => Promise<void>;
  seedDashboardScenario: () => Promise<E2eDashboardScenario>;
  seedAttributionProductsScenario: () => Promise<E2eAttributionProductsScenario>;
  seedUrlMappingScenario: () => Promise<E2eUrlMappingScenario>;
  seedCroSplitTestScenario: () => Promise<E2eCroSplitTestScenario>;
  seedMetaAdGroupMappingScenario: () => Promise<E2eMetaAdGroupMappingScenario>;
  seedIntelligemsReviewScenario: () => Promise<E2eIntelligemsReviewScenario>;
  cleanup: () => Promise<void>;
}

export interface CreateE2eDatabaseOptions {
  databaseUrl?: string;
  runId?: string;
  workerIndex?: number;
}
