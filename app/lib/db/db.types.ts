import type {
  channels,
  channelTargets,
  countries,
  croSplitTestMembers,
  croSplitTestSnapshots,
  croSplitTests,
  dailyAdGroupPerformance,
  dailyAdPerformance,
  dailyAttributionProductCsvPerformance,
  dailyAttributionProductPerformance,
  dailyProductRevenue,
  dailyUnitDemandForecasts,
  dailySummary,
  dailyUnitSales,
  destinationUrlMappingSnapshots,
  destinationUrlMappings,
  ingestRuns,
  intelligemsAutomationAttempts,
  intelligemsAttributionCrosswalk,
  intelligemsExperienceDispositions,
  intelligemsExperienceSnapshots,
  intelligemsMemberResolutionObservations,
  intelligemsSplitUrlMembers,
  metaAdGroupUrlMappings,
  metaAdCreativeUrlCache,
  metaUrlMappingExceptions,
  metaUrlSpendCoverageDiagnostics,
  operationalIncidents,
  productExternalIds,
  products,
  reliabilityWindows,
  salesChannels,
  tiktokHaloBaselines,
  weeklyAmcPurchaseFacts,
  weeklyAmcShoppingInsightFacts,
  weeklyTiktokActivityFacts,
} from "./schema";

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;

export type ProductExternalId = typeof productExternalIds.$inferSelect;
export type NewProductExternalId = typeof productExternalIds.$inferInsert;

export type Channel = typeof channels.$inferSelect;
export type NewChannel = typeof channels.$inferInsert;

export type SalesChannel = typeof salesChannels.$inferSelect;
export type NewSalesChannel = typeof salesChannels.$inferInsert;

export type Country = typeof countries.$inferSelect;
export type NewCountry = typeof countries.$inferInsert;

export type CroSplitTest = typeof croSplitTests.$inferSelect;
export type NewCroSplitTest = typeof croSplitTests.$inferInsert;

export type CroSplitTestMember = typeof croSplitTestMembers.$inferSelect;
export type NewCroSplitTestMember = typeof croSplitTestMembers.$inferInsert;

export type CroSplitTestSnapshot = typeof croSplitTestSnapshots.$inferSelect;
export type NewCroSplitTestSnapshot = typeof croSplitTestSnapshots.$inferInsert;

export type DestinationUrlMapping = typeof destinationUrlMappings.$inferSelect;
export type NewDestinationUrlMapping =
  typeof destinationUrlMappings.$inferInsert;

export type DestinationUrlMappingSnapshot =
  typeof destinationUrlMappingSnapshots.$inferSelect;
export type NewDestinationUrlMappingSnapshot =
  typeof destinationUrlMappingSnapshots.$inferInsert;

export type MetaAdGroupUrlMapping = typeof metaAdGroupUrlMappings.$inferSelect;
export type NewMetaAdGroupUrlMapping =
  typeof metaAdGroupUrlMappings.$inferInsert;

export type MetaAdCreativeUrlCache = typeof metaAdCreativeUrlCache.$inferSelect;

export type MetaUrlMappingException =
  typeof metaUrlMappingExceptions.$inferSelect;
export type NewMetaUrlMappingException =
  typeof metaUrlMappingExceptions.$inferInsert;

export type DailySummary = typeof dailySummary.$inferSelect;
export type NewDailySummary = typeof dailySummary.$inferInsert;

export type DailyProductRevenue = typeof dailyProductRevenue.$inferSelect;
export type NewDailyProductRevenue = typeof dailyProductRevenue.$inferInsert;

export type WeeklyAmcPurchaseFact = typeof weeklyAmcPurchaseFacts.$inferSelect;
export type NewWeeklyAmcPurchaseFact =
  typeof weeklyAmcPurchaseFacts.$inferInsert;

export type WeeklyAmcShoppingInsightFact =
  typeof weeklyAmcShoppingInsightFacts.$inferSelect;
export type NewWeeklyAmcShoppingInsightFact =
  typeof weeklyAmcShoppingInsightFacts.$inferInsert;

export type WeeklyTiktokActivityFact =
  typeof weeklyTiktokActivityFacts.$inferSelect;
export type NewWeeklyTiktokActivityFact =
  typeof weeklyTiktokActivityFacts.$inferInsert;

export type ReliabilityWindow = typeof reliabilityWindows.$inferSelect;
export type NewReliabilityWindow = typeof reliabilityWindows.$inferInsert;

export type TiktokHaloBaseline = typeof tiktokHaloBaselines.$inferSelect;
export type NewTiktokHaloBaseline = typeof tiktokHaloBaselines.$inferInsert;

export type DailyUnitSale = typeof dailyUnitSales.$inferSelect;
export type NewDailyUnitSale = typeof dailyUnitSales.$inferInsert;

export type DailyUnitDemandForecast =
  typeof dailyUnitDemandForecasts.$inferSelect;
export type NewDailyUnitDemandForecast =
  typeof dailyUnitDemandForecasts.$inferInsert;

export type DailyAdPerformance = typeof dailyAdPerformance.$inferSelect;
export type NewDailyAdPerformance = typeof dailyAdPerformance.$inferInsert;

export type DailyAttributionProductPerformance =
  typeof dailyAttributionProductPerformance.$inferSelect;
export type NewDailyAttributionProductPerformance =
  typeof dailyAttributionProductPerformance.$inferInsert;

export type DailyAttributionProductCsvPerformance =
  typeof dailyAttributionProductCsvPerformance.$inferSelect;
export type NewDailyAttributionProductCsvPerformance =
  typeof dailyAttributionProductCsvPerformance.$inferInsert;

export type DailyAdGroupPerformance =
  typeof dailyAdGroupPerformance.$inferSelect;
export type NewDailyAdGroupPerformance =
  typeof dailyAdGroupPerformance.$inferInsert;

export type ChannelTarget = typeof channelTargets.$inferSelect;
export type NewChannelTarget = typeof channelTargets.$inferInsert;

export type IngestRun = typeof ingestRuns.$inferSelect;
export type NewIngestRun = typeof ingestRuns.$inferInsert;

export type IntelligemsExperienceSnapshot =
  typeof intelligemsExperienceSnapshots.$inferSelect;
export type NewIntelligemsExperienceSnapshot =
  typeof intelligemsExperienceSnapshots.$inferInsert;

export type IntelligemsMemberResolutionObservation =
  typeof intelligemsMemberResolutionObservations.$inferSelect;
export type NewIntelligemsMemberResolutionObservation =
  typeof intelligemsMemberResolutionObservations.$inferInsert;

export type IntelligemsExperienceDisposition =
  typeof intelligemsExperienceDispositions.$inferSelect;
export type NewIntelligemsExperienceDisposition =
  typeof intelligemsExperienceDispositions.$inferInsert;

export type IntelligemsAutomationAttempt =
  typeof intelligemsAutomationAttempts.$inferSelect;
export type NewIntelligemsAutomationAttempt =
  typeof intelligemsAutomationAttempts.$inferInsert;

export type IntelligemsAttributionCrosswalk =
  typeof intelligemsAttributionCrosswalk.$inferSelect;
export type NewIntelligemsAttributionCrosswalk =
  typeof intelligemsAttributionCrosswalk.$inferInsert;

export type IntelligemsSplitUrlMember =
  typeof intelligemsSplitUrlMembers.$inferSelect;
export type NewIntelligemsSplitUrlMember =
  typeof intelligemsSplitUrlMembers.$inferInsert;

export type MetaUrlSpendCoverageDiagnostic =
  typeof metaUrlSpendCoverageDiagnostics.$inferSelect;
export type NewMetaUrlSpendCoverageDiagnostic =
  typeof metaUrlSpendCoverageDiagnostics.$inferInsert;

export type OperationalIncident = typeof operationalIncidents.$inferSelect;
export type NewOperationalIncident = typeof operationalIncidents.$inferInsert;
