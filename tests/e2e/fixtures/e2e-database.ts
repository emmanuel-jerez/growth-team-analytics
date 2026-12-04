import { neon } from "@neondatabase/serverless";
import { and, between, inArray, like, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import { PRODUCT_ROWS } from "~/lib/db/product-seeds";
import * as schema from "~/lib/db/schema";
import type {
  NewChannel,
  NewCountry,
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
  CreateE2eDatabaseOptions,
  E2eAttributionProductsScenario,
  E2eCroSplitTestScenario,
  E2eDashboardScenario,
  E2eDatabase,
  E2eDateRange,
  E2eIntelligemsReviewScenario,
  E2eMetaAdGroupMappingScenario,
  E2eUrlMappingScenario,
} from "./e2e-database.types";

const E2E_PREFIX = "e2e_";
const RESERVED_DATE_START = "2099-01-01";
const RESERVED_DATE_END = "2099-12-31";
const DASHBOARD_DATE_COUNT = 3;

const CHANNEL_ROWS: NewChannel[] = [
  { slug: "meta", displayName: "Meta" },
  { slug: "tiktok", displayName: "TikTok" },
];

const COUNTRY_ROWS: NewCountry[] = [
  { code: "USA", displayName: "United States" },
  { code: "CAN", displayName: "Canada" },
];

export function resolveE2eDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const databaseUrl: string | undefined =
    env["PLAYWRIGHT_DATABASE_URL"] ?? env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error(
      "Database-backed Playwright fixtures require PLAYWRIGHT_DATABASE_URL or DATABASE_URL.",
    );
  }
  return databaseUrl;
}

export function createE2eDatabase(
  options: CreateE2eDatabaseOptions = {},
): E2eDatabase {
  const databaseUrl: string = options.databaseUrl ?? resolveE2eDatabaseUrl();
  const runId: string = sanitizeRunId(options.runId ?? createE2eRunId());
  const prefix: string = `${E2E_PREFIX}${runId}_`;
  const dateRange: E2eDateRange = buildDateRange(options.workerIndex ?? 0);
  const db = drizzle(neon(databaseUrl), { schema });
  let sequence = 0;

  async function seedBaseLookups(): Promise<void> {
    await db.insert(schema.products).values(PRODUCT_ROWS).onConflictDoNothing();
    await db.insert(schema.channels).values(CHANNEL_ROWS).onConflictDoNothing();
    await db
      .insert(schema.countries)
      .values(COUNTRY_ROWS)
      .onConflictDoNothing();
  }

  async function seedDashboardScenario(): Promise<E2eDashboardScenario> {
    const dates: readonly [string, string, string] = dashboardDates(dateRange);
    const summaryRows: NewDailySummary[] = [
      {
        date: dates[0],
        dayOfWeek: 1,
        totalAdSpend: "125.50",
        totalAmazonRevenue: "415.25",
        asinDiffVsOverall: "4.25",
        mer: "3.3088",
        contributionMargin: "112.45",
        notes: `${prefix}dashboard-summary-1`,
      },
      {
        date: dates[1],
        dayOfWeek: 2,
        totalAdSpend: "98.00",
        totalAmazonRevenue: "322.10",
        asinDiffVsOverall: "0.00",
        mer: "3.2867",
        contributionMargin: "88.30",
        notes: `${prefix}dashboard-summary-2`,
      },
      {
        date: dates[2],
        dayOfWeek: 3,
        totalAdSpend: "151.75",
        totalAmazonRevenue: "498.90",
        asinDiffVsOverall: "2.00",
        mer: "3.2876",
        contributionMargin: "137.20",
        notes: `${prefix}dashboard-summary-3`,
      },
    ];
    const productRevenueRows: NewDailyProductRevenue[] = [
      {
        date: dates[0],
        productSlug: "neck_cream",
        revenue: "210.10",
        notes: `${prefix}product-revenue-neck-1`,
      },
      {
        date: dates[0],
        productSlug: "belly_cream",
        revenue: "95.50",
        notes: `${prefix}product-revenue-belly-1`,
      },
      {
        date: dates[1],
        productSlug: "neck_cream",
        revenue: "165.20",
        notes: `${prefix}product-revenue-neck-2`,
      },
    ];
    const adPerformanceRows: NewDailyAdPerformance[] = [
      {
        date: dates[0],
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "78.25",
        adRevenue: "140.00",
        impressions: 12000,
        clicks: 410,
        notes: `${prefix}meta-neck-performance-1`,
      },
      {
        date: dates[0],
        channelSlug: "tiktok",
        countryCode: "USA",
        productSlug: "neck_cream",
        adSpend: "47.25",
        adRevenue: "82.40",
        impressions: 9200,
        clicks: 265,
        notes: `${prefix}tiktok-neck-performance-1`,
      },
    ];
    const canonicalAdGroupKey = `${prefix}meta_neck_control`;
    const attributionPerformanceRows: Array<
      typeof schema.dailyAttributionPerformance.$inferInsert
    > = [
      {
        date: dates[0],
        campaignId: `${prefix}campaign-meta-neck`,
        adGroupId: `${prefix}adgroup-meta-neck`,
        canonicalAdGroupKey,
        publisher: "Meta",
        campaignName: `${prefix}Meta Neck Campaign`,
        adGroupName: `${prefix}Control Advertorial`,
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        clickThroughs: 48,
        detailPageViews: 35,
        addToCarts: 12,
        purchases: 5,
        unitsSold: 5,
        attributedSales: "121.25",
        totalAttributedSales: "121.25",
        brbBonusAmount: "8.75",
      },
    ];
    const adGroupPerformanceRows: NewDailyAdGroupPerformance[] = [
      {
        date: dates[0],
        channelSlug: "meta",
        canonicalAdGroupKey,
        adSpend: "78.25",
        impressions: 12000,
        clicks: 410,
      },
    ];
    const ingestRunRows: NewIngestRun[] = [
      {
        source: "amazon_spapi",
        windowStart: dates[0],
        windowEnd: dates[2],
        startedAt: timestampForDate(dates[2], 10),
        finishedAt: timestampForDate(dates[2], 11),
        status: "succeeded",
        rowsWritten: summaryRows.length + productRevenueRows.length,
        errorMessage: `${prefix}amazon-spapi-success`,
        sourceAsOf: timestampForDate(dates[2], 9),
      },
      {
        source: "amazon_attribution",
        windowStart: dates[0],
        windowEnd: dates[2],
        startedAt: timestampForDate(dates[2], 12),
        finishedAt: timestampForDate(dates[2], 13),
        status: "succeeded",
        rowsWritten: attributionPerformanceRows.length,
        errorMessage: `${prefix}attribution-success`,
        sourceAsOf: timestampForDate(dates[2], 11),
      },
    ];

    assertReservedDates(dates);
    await seedBaseLookups();
    await db
      .insert(schema.dailySummary)
      .values(summaryRows)
      .onConflictDoNothing();
    await db
      .insert(schema.dailyProductRevenue)
      .values(productRevenueRows)
      .onConflictDoNothing({
        target: [
          schema.dailyProductRevenue.date,
          schema.dailyProductRevenue.productSlug,
        ],
      });
    await db
      .insert(schema.dailyAdPerformance)
      .values(adPerformanceRows)
      .onConflictDoNothing({
        target: [
          schema.dailyAdPerformance.date,
          schema.dailyAdPerformance.channelSlug,
          schema.dailyAdPerformance.countryCode,
          schema.dailyAdPerformance.productSlug,
        ],
      });
    await db
      .insert(schema.dailyAttributionPerformance)
      .values(attributionPerformanceRows)
      .onConflictDoNothing({
        target: [
          schema.dailyAttributionPerformance.date,
          schema.dailyAttributionPerformance.canonicalAdGroupKey,
          schema.dailyAttributionPerformance.publisher,
        ],
      });
    await db
      .insert(schema.dailyAdGroupPerformance)
      .values(adGroupPerformanceRows)
      .onConflictDoNothing({
        target: [
          schema.dailyAdGroupPerformance.date,
          schema.dailyAdGroupPerformance.channelSlug,
          schema.dailyAdGroupPerformance.canonicalAdGroupKey,
        ],
      });
    await db.insert(schema.ingestRuns).values(ingestRunRows);

    return {
      dates,
      summaryRows,
      productRevenueRows,
      adPerformanceRows,
      attributionPerformanceRows,
      adGroupPerformanceRows,
      ingestRunRows,
    };
  }

  async function seedUrlMappingScenario(): Promise<E2eUrlMappingScenario> {
    await seedBaseLookups();
    const scenarioPrefix: string = nextScenarioPrefix("url_mapping");
    const row: NewDestinationUrlMapping = {
      destinationUrl: `https://e2e.example.test/${scenarioPrefix}`,
      channelSlug: "meta",
      countryCode: "USA",
      productSlug: "neck_cream",
      label: `${scenarioPrefix}URL mapping`,
      notes: `${scenarioPrefix}seeded URL mapping`,
      status: "active",
      createdByEmail: "local-dev@example.test",
      updatedByEmail: "local-dev@example.test",
    };
    const [inserted] = await db
      .insert(schema.destinationUrlMappings)
      .values(row)
      .returning({ id: schema.destinationUrlMappings.id });
    if (inserted === undefined) {
      throw new Error("Failed to insert E2E URL mapping fixture row.");
    }
    return { id: inserted.id, row };
  }

  async function seedAttributionProductsScenario(): Promise<E2eAttributionProductsScenario> {
    await seedBaseLookups();
    const dates: readonly [string, string, string] = dashboardDates(dateRange);
    const scenarioPrefix: string = nextScenarioPrefix("attribution_products");
    const campaignId: string = `${scenarioPrefix}NECKCREAM_META_USA_20990101`;
    const advertiserName: string = `${scenarioPrefix}Beauty Co.`;
    const ingestRun: NewIngestRun = {
      source: "amazon_attribution_products",
      windowStart: dates[0],
      windowEnd: dates[2],
      startedAt: timestampForDate(dates[2], 14),
      finishedAt: timestampForDate(dates[2], 15),
      status: "succeeded",
      rowsWritten: 4,
      errorMessage: `${prefix}attribution-products-success`,
    };
    const [insertedRun] = await db
      .insert(schema.ingestRuns)
      .values(ingestRun)
      .returning({ id: schema.ingestRuns.id });
    if (insertedRun === undefined) {
      throw new Error("Failed to insert E2E Attribution Products run.");
    }

    const factRows: NewDailyAttributionProductPerformance[] = [
      {
        date: dates[0],
        advertiserName,
        campaignId,
        adGroupId: `${scenarioPrefix}ad-group-1`,
        publisher: "Meta",
        marketplace: "AMAZON.COM",
        productAsin: `${scenarioPrefix}ASIN001`,
        productConversionType: "promoted",
        productName: "E2E Neck Firming Cream",
        brandName: "Beauty Co.",
        productCategory: "Beauty",
        productSubcategory: "Skin Care",
        productGroup: "Cream",
        productSlug: "neck_cream",
        detailPageViews: 20,
        addToCarts: 8,
        purchases: 3,
        unitsSold: 3,
        totalProductSales: "89.97",
        currencyCode: "USD",
        sourceTimezone: "America/Los_Angeles",
        lastIngestRunId: insertedRun.id,
      },
      {
        date: dates[1],
        advertiserName,
        campaignId,
        adGroupId: `${scenarioPrefix}ad-group-1`,
        publisher: "Meta",
        marketplace: "AMAZON.COM",
        productAsin: `${scenarioPrefix}ASIN001`,
        productConversionType: "brand_halo",
        productName: "E2E Neck Firming Cream",
        brandName: "Beauty Co.",
        productCategory: "Beauty",
        productSubcategory: "Skin Care",
        productGroup: "Cream",
        productSlug: "neck_cream",
        detailPageViews: 5,
        addToCarts: 2,
        purchases: 1,
        unitsSold: 1,
        totalProductSales: "29.99",
        currencyCode: "USD",
        sourceTimezone: "America/Los_Angeles",
        lastIngestRunId: insertedRun.id,
      },
      {
        date: dates[1],
        advertiserName,
        campaignId,
        adGroupId: `${scenarioPrefix}ad-group-2`,
        publisher: "Meta",
        marketplace: "AMAZON.COM",
        productAsin: `${scenarioPrefix}ASIN002`,
        productConversionType: "promoted",
        productName: "E2E Neck Cream Two Pack",
        brandName: "Beauty Co.",
        productCategory: "Beauty",
        productSubcategory: "Skin Care",
        productGroup: "Cream",
        productSlug: "neck_cream",
        detailPageViews: 8,
        addToCarts: 3,
        purchases: 1,
        unitsSold: 2,
        totalProductSales: "49.99",
        currencyCode: "USD",
        sourceTimezone: "America/Los_Angeles",
        lastIngestRunId: insertedRun.id,
      },
      {
        date: dates[2],
        advertiserName,
        campaignId,
        adGroupId: `${scenarioPrefix}ad-group-2`,
        publisher: "Meta",
        marketplace: "AMAZON.COM",
        productAsin: `${scenarioPrefix}ASIN003`,
        productConversionType: "promoted",
        productName:
          "E2E Long Unmapped Product Title That Verifies Responsive Wrapping Without Hiding The Source Identity",
        brandName: "Beauty Co.",
        productCategory: "Beauty",
        productSubcategory: "Skin Care",
        productGroup: "Cream",
        productSlug: null,
        detailPageViews: 0,
        addToCarts: 0,
        purchases: 0,
        unitsSold: 0,
        totalProductSales: "0.00",
        currencyCode: "USD",
        sourceTimezone: "America/Los_Angeles",
        lastIngestRunId: insertedRun.id,
      },
    ];
    await db.insert(schema.dailyAttributionProductPerformance).values(factRows);

    return {
      campaignId,
      advertiserName,
      dates,
      factRows,
      ingestRun,
    };
  }

  async function seedCroSplitTestScenario(): Promise<E2eCroSplitTestScenario> {
    await seedBaseLookups();
    const scenarioPrefix: string = nextScenarioPrefix("cro_split_test");
    const row: NewCroSplitTest = {
      name: `${scenarioPrefix}CRO split test`,
      productSlug: "neck_cream",
      channelSlug: "meta",
      controlUrl: `https://e2e.example.test/${scenarioPrefix}control`,
      startsOn: dateRange.since,
      endsOn: dateRange.until,
      splitNotes: `${scenarioPrefix}split notes`,
      notes: `${scenarioPrefix}seeded CRO split test`,
      status: "draft",
      createdByEmail: "local-dev@example.test",
      updatedByEmail: "local-dev@example.test",
    };
    const [inserted] = await db
      .insert(schema.croSplitTests)
      .values(row)
      .returning({ id: schema.croSplitTests.id });
    if (inserted === undefined) {
      throw new Error("Failed to insert E2E CRO split-test fixture row.");
    }

    const members: NewCroSplitTestMember[] = [
      {
        testId: inserted.id,
        role: "control",
        destinationUrl: row.controlUrl,
        amazonAttributionCampaignName: `${scenarioPrefix}Meta Neck Campaign`,
        amazonAttributionAdGroupName: `${scenarioPrefix}Control Advertorial`,
        amazonAttributionKey: `${scenarioPrefix}control-key`,
        canonicalAdGroupKey: `${scenarioPrefix}meta_neck_control`,
        splitPercentage: "50.00",
        notes: `${scenarioPrefix}control member`,
      },
      {
        testId: inserted.id,
        role: "variant",
        destinationUrl: `https://e2e.example.test/${scenarioPrefix}variant`,
        amazonAttributionCampaignName: `${scenarioPrefix}Meta Neck Campaign`,
        amazonAttributionAdGroupName: `${scenarioPrefix}Variant Advertorial`,
        amazonAttributionKey: `${scenarioPrefix}variant-key`,
        canonicalAdGroupKey: `${scenarioPrefix}meta_neck_variant`,
        splitPercentage: "50.00",
        notes: `${scenarioPrefix}variant member`,
      },
    ];
    await db.insert(schema.croSplitTestMembers).values(members);

    return { id: inserted.id, row, members };
  }

  async function seedMetaAdGroupMappingScenario(): Promise<E2eMetaAdGroupMappingScenario> {
    await seedBaseLookups();
    const scenarioPrefix: string = nextScenarioPrefix("adgroup_mapping");
    const row: typeof schema.metaAdGroupUrlMappings.$inferInsert = {
      channelSlug: "meta",
      destinationUrl: `https://e2e.example.test/${scenarioPrefix}adgroup-url`,
      effectiveFrom: dateRange.since,
      campaignName: `${scenarioPrefix}Meta Neck Campaign`,
      adGroupName: `${scenarioPrefix}Control Advertorial`,
      canonicalAdGroupKey: `${scenarioPrefix}meta_neck_control`,
      productSlug: "neck_cream",
      countryCode: "USA",
      label: `${scenarioPrefix}Ad-group mapping`,
      uniqueUrlId: `${scenarioPrefix}url-id`,
    };
    await db
      .insert(schema.metaAdGroupUrlMappings)
      .values(row)
      .onConflictDoNothing({
        target: [
          schema.metaAdGroupUrlMappings.channelSlug,
          schema.metaAdGroupUrlMappings.destinationUrl,
          schema.metaAdGroupUrlMappings.effectiveFrom,
        ],
      });
    return { row };
  }

  async function seedIntelligemsReviewScenario(): Promise<E2eIntelligemsReviewScenario> {
    await seedBaseLookups();
    const scenarioPrefix: string = nextScenarioPrefix("intelligems");
    const controlUrl = `https://e2e.example.test/${scenarioPrefix}control`;
    const variantUrl = `https://e2e.example.test/${scenarioPrefix}variant`;
    const unmappedUrl = `https://e2e.example.test/${scenarioPrefix}unmapped`;
    const gapControlUrl = `https://e2e.example.test/${scenarioPrefix}gap-control`;
    const readyExperienceId = `${scenarioPrefix}exp_ready`;
    const readyExperienceName = `${scenarioPrefix}ready split url test`;
    const gapExperienceId = `${scenarioPrefix}exp_gap`;
    const gapExperienceName = `${scenarioPrefix}unmapped split url test`;
    const startedAt: Date = timestampForDate(dateRange.since, 12);
    const fetchedAt: Date = timestampForDate(dateRange.since, 13);

    const destinationMappingRows: NewDestinationUrlMapping[] = [
      {
        destinationUrl: controlUrl,
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        label: `${scenarioPrefix}Control mapping`,
        notes: `${scenarioPrefix}intelligems control mapping`,
        status: "active",
        createdByEmail: "local-dev@example.test",
        updatedByEmail: "local-dev@example.test",
      },
      {
        destinationUrl: variantUrl,
        channelSlug: "meta",
        countryCode: "USA",
        productSlug: "neck_cream",
        label: `${scenarioPrefix}Variant mapping`,
        notes: `${scenarioPrefix}intelligems variant mapping`,
        status: "active",
        createdByEmail: "local-dev@example.test",
        updatedByEmail: "local-dev@example.test",
      },
    ];
    await db
      .insert(schema.destinationUrlMappings)
      .values(destinationMappingRows);

    const metaMappingRows: Array<
      typeof schema.metaAdGroupUrlMappings.$inferInsert
    > = [
      {
        channelSlug: "meta",
        destinationUrl: controlUrl,
        effectiveFrom: dateRange.since,
        campaignName: `${scenarioPrefix}Meta Neck Campaign`,
        adGroupName: `${scenarioPrefix}Control Advertorial`,
        canonicalAdGroupKey: `${scenarioPrefix}meta_neck_control`,
        productSlug: "neck_cream",
        countryCode: "USA",
        label: `${scenarioPrefix}Control ad-group mapping`,
        uniqueUrlId: `${scenarioPrefix}url-control`,
      },
      {
        channelSlug: "meta",
        destinationUrl: variantUrl,
        effectiveFrom: dateRange.since,
        campaignName: `${scenarioPrefix}Meta Neck Campaign`,
        adGroupName: `${scenarioPrefix}Variant Advertorial`,
        canonicalAdGroupKey: `${scenarioPrefix}meta_neck_variant`,
        productSlug: "neck_cream",
        countryCode: "USA",
        label: `${scenarioPrefix}Variant ad-group mapping`,
        uniqueUrlId: `${scenarioPrefix}url-variant`,
      },
    ];
    await db.insert(schema.metaAdGroupUrlMappings).values(metaMappingRows);

    await db.insert(schema.intelligemsExperienceSnapshots).values([
      {
        experienceId: readyExperienceId,
        name: readyExperienceName,
        type: "content/url",
        category: "experiment",
        status: "started",
        startedAt,
        lastUpdatedAt: startedAt,
        fetchedAt,
        rawPayload: {},
      },
      {
        experienceId: gapExperienceId,
        name: gapExperienceName,
        type: "content/url",
        category: "experiment",
        status: "started",
        startedAt,
        lastUpdatedAt: startedAt,
        fetchedAt,
        rawPayload: {},
      },
    ]);
    await db.insert(schema.intelligemsSplitUrlMembers).values([
      {
        experienceId: readyExperienceId,
        variationId: `${scenarioPrefix}var_control`,
        redirectId: `${scenarioPrefix}redirect_control`,
        variationName: "Control",
        isControl: true,
        splitPercentage: "50.00",
        displayOrder: 0,
        originUrl: controlUrl,
        destinationUrl: controlUrl,
        redirectType: "simple",
        skip: false,
        fetchedAt,
      },
      {
        experienceId: readyExperienceId,
        variationId: `${scenarioPrefix}var_variant`,
        redirectId: `${scenarioPrefix}redirect_variant`,
        variationName: "Variant A",
        isControl: false,
        splitPercentage: "50.00",
        displayOrder: 1,
        originUrl: controlUrl,
        destinationUrl: variantUrl,
        redirectType: "simple",
        skip: false,
        fetchedAt,
      },
      {
        experienceId: gapExperienceId,
        variationId: `${scenarioPrefix}var_gap`,
        redirectId: `${scenarioPrefix}redirect_gap`,
        variationName: "Variant B",
        isControl: false,
        splitPercentage: "50.00",
        displayOrder: 0,
        originUrl: gapControlUrl,
        destinationUrl: unmappedUrl,
        redirectType: "simple",
        skip: false,
        fetchedAt,
      },
    ]);

    return {
      searchToken: scenarioPrefix,
      controlUrl,
      variantUrl,
      unmappedUrl,
      readyExperienceId,
      readyExperienceName,
      gapExperienceId,
      gapExperienceName,
    };
  }

  function nextScenarioPrefix(kind: string): string {
    sequence += 1;
    return `${prefix}${kind}_${sequence}_`;
  }

  async function cleanup(): Promise<void> {
    await db
      .delete(schema.intelligemsExperienceSnapshots)
      .where(
        like(schema.intelligemsExperienceSnapshots.experienceId, `${prefix}%`),
      );
    await db
      .delete(schema.dailyAttributionProductPerformance)
      .where(
        or(
          like(
            schema.dailyAttributionProductPerformance.advertiserName,
            `${prefix}%`,
          ),
          like(
            schema.dailyAttributionProductPerformance.campaignId,
            `${prefix}%`,
          ),
        ),
      );
    await db
      .delete(schema.croSplitTests)
      .where(
        or(
          like(schema.croSplitTests.name, `${prefix}%`),
          like(schema.croSplitTests.controlUrl, `%/${prefix}%`),
          like(schema.croSplitTests.notes, `${prefix}%`),
          like(schema.croSplitTests.splitNotes, `${prefix}%`),
        ),
      );
    await db
      .delete(schema.destinationUrlMappings)
      .where(
        or(
          like(schema.destinationUrlMappings.destinationUrl, `%/${prefix}%`),
          like(schema.destinationUrlMappings.label, `${prefix}%`),
          like(schema.destinationUrlMappings.notes, `${prefix}%`),
        ),
      );
    await db
      .delete(schema.metaAdGroupUrlMappings)
      .where(
        or(
          like(schema.metaAdGroupUrlMappings.destinationUrl, `%/${prefix}%`),
          like(schema.metaAdGroupUrlMappings.canonicalAdGroupKey, `${prefix}%`),
          like(schema.metaAdGroupUrlMappings.label, `${prefix}%`),
        ),
      );
    await db
      .delete(schema.dailyAttributionPerformance)
      .where(
        or(
          like(
            schema.dailyAttributionPerformance.canonicalAdGroupKey,
            `${prefix}%`,
          ),
          like(schema.dailyAttributionPerformance.campaignId, `${prefix}%`),
          like(schema.dailyAttributionPerformance.adGroupId, `${prefix}%`),
        ),
      );
    await db
      .delete(schema.dailyAdGroupPerformance)
      .where(
        like(schema.dailyAdGroupPerformance.canonicalAdGroupKey, `${prefix}%`),
      );
    await db
      .delete(schema.dailyAdPerformance)
      .where(
        and(
          between(
            schema.dailyAdPerformance.date,
            RESERVED_DATE_START,
            RESERVED_DATE_END,
          ),
          like(schema.dailyAdPerformance.notes, `${prefix}%`),
        ),
      );
    await db
      .delete(schema.dailyProductRevenue)
      .where(
        and(
          between(
            schema.dailyProductRevenue.date,
            RESERVED_DATE_START,
            RESERVED_DATE_END,
          ),
          like(schema.dailyProductRevenue.notes, `${prefix}%`),
        ),
      );
    await db
      .delete(schema.dailySummary)
      .where(
        and(
          between(
            schema.dailySummary.date,
            RESERVED_DATE_START,
            RESERVED_DATE_END,
          ),
          like(schema.dailySummary.notes, `${prefix}%`),
        ),
      );
    await db
      .delete(schema.ingestRuns)
      .where(
        and(
          between(
            schema.ingestRuns.windowStart,
            RESERVED_DATE_START,
            RESERVED_DATE_END,
          ),
          inArray(schema.ingestRuns.source, [
            "amazon_spapi",
            "amazon_attribution",
            "amazon_attribution_products",
            "manual",
          ]),
          like(schema.ingestRuns.errorMessage, `${prefix}%`),
        ),
      );
  }

  return {
    db,
    runId,
    prefix,
    dateRange,
    seedBaseLookups,
    seedDashboardScenario,
    seedAttributionProductsScenario,
    seedUrlMappingScenario,
    seedCroSplitTestScenario,
    seedMetaAdGroupMappingScenario,
    seedIntelligemsReviewScenario,
    cleanup,
  };
}

function createE2eRunId(): string {
  return `${process.pid.toString(36)}_${Date.now().toString(36)}`;
}

function sanitizeRunId(runId: string): string {
  const sanitized: string = runId.replace(/[^a-zA-Z0-9_]/g, "_");
  if (sanitized.length === 0) return "run";
  return sanitized;
}

function buildDateRange(workerIndex: number): E2eDateRange {
  const firstOffset: number = workerIndex * DASHBOARD_DATE_COUNT;
  const since: string = isoDateFromOffset(firstOffset);
  const until: string = isoDateFromOffset(
    firstOffset + DASHBOARD_DATE_COUNT - 1,
  );
  return { since, until };
}

function dashboardDates(
  range: E2eDateRange,
): readonly [string, string, string] {
  return [
    range.since,
    isoDateFromOffset(offsetFromReservedStart(range.since) + 1),
    range.until,
  ];
}

function isoDateFromOffset(offset: number): string {
  const date = new Date(`${RESERVED_DATE_START}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  const isoDate: string = date.toISOString().slice(0, 10);
  if (isoDate > RESERVED_DATE_END) {
    throw new Error(
      "E2E date allocation exhausted the reserved 2099 fixture window.",
    );
  }
  return isoDate;
}

function offsetFromReservedStart(isoDate: string): number {
  const start = new Date(`${RESERVED_DATE_START}T00:00:00.000Z`);
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  return Math.floor((date.getTime() - start.getTime()) / 86_400_000);
}

function assertReservedDates(dates: ReadonlyArray<string>): void {
  for (const date of dates) {
    if (date < RESERVED_DATE_START || date > RESERVED_DATE_END) {
      throw new Error(
        `E2E fixture date ${date} is outside the reserved 2099 fixture window.`,
      );
    }
  }
}

function timestampForDate(date: string, hour: number): Date {
  return new Date(`${date}T${hour.toString().padStart(2, "0")}:00:00.000Z`);
}
