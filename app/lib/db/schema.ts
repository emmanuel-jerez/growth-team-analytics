import { sql } from "drizzle-orm";
import {
  pgTable,
  pgView,
  text,
  date,
  jsonb,
  boolean as booleanColumn,
  numeric,
  smallint,
  integer,
  bigint,
  timestamp,
  uuid,
  primaryKey,
  index,
  unique,
  check,
} from "drizzle-orm/pg-core";

/**
 * Lookup tables use stable text slugs as primary keys so fact-table queries
 * stay readable (e.g. WHERE channel_slug = 'meta') without forcing joins.
 * Adding a new product / channel / country is one INSERT, no migration.
 */

export const products = pgTable("products", {
  slug: text("slug").primaryKey(),
  displayName: text("display_name").notNull(),
});

/**
 * Durable mapping from external marketplace/product identifiers to seeded
 * dashboard products. Amazon Sales & Traffic reports currently use child ASINs.
 */
export const productExternalIds = pgTable(
  "product_external_ids",
  {
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.externalId] }),
    index("idx_product_external_ids_product").on(t.productSlug),
  ],
);

export const channels = pgTable("channels", {
  slug: text("slug").primaryKey(),
  displayName: text("display_name").notNull(),
});

export const salesChannels = pgTable("sales_channels", {
  slug: text("slug").primaryKey(),
  displayName: text("display_name").notNull(),
});

export const countries = pgTable("countries", {
  code: text("code").primaryKey(),
  displayName: text("display_name").notNull(),
});

/**
 * Destination URL registry for app-owned mappings from ad creative URLs to the
 * dashboard grain used by `daily_ad_performance`.
 *
 * URL normalization and creative extraction live in follow-up MRs; this table
 * stores the canonical URL string that later ingest code matches to a
 * `(channel, country, product)` bucket.
 */
export const destinationUrlMappings = pgTable(
  "destination_url_mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    destinationUrl: text("destination_url").notNull(),
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code, { onUpdate: "cascade" }),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    label: text("label").notNull(),
    notes: text("notes"),
    status: text("status").notNull().default("active"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdByClerkUserId: text("created_by_clerk_user_id"),
    updatedByClerkUserId: text("updated_by_clerk_user_id"),
    createdByEmail: text("created_by_email"),
    updatedByEmail: text("updated_by_email"),
  },
  (t) => [
    unique("uq_destination_url_mappings_destination_url").on(t.destinationUrl),
    index("idx_destination_url_mappings_bucket").on(
      t.channelSlug,
      t.countryCode,
      t.productSlug,
    ),
    index("idx_destination_url_mappings_status").on(t.status),
    check(
      "destination_url_mappings_status_check",
      sql`${t.status} IN ('active', 'disabled')`,
    ),
    check("destination_url_mappings_version_check", sql`${t.version} >= 1`),
  ],
);

export const destinationUrlMappingSnapshots = pgTable(
  "destination_url_mapping_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mappingId: uuid("mapping_id")
      .notNull()
      .references(() => destinationUrlMappings.id, { onDelete: "cascade" }),
    mappingVersion: integer("mapping_version").notNull(),
    operation: text("operation").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    actorClerkUserId: text("actor_clerk_user_id"),
    actorEmail: text("actor_email"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_destination_url_mapping_snapshots_mapping").on(
      t.mappingId,
      t.createdAt,
    ),
    check(
      "destination_url_mapping_snapshots_operation_check",
      sql`${t.operation} IN ('create', 'update', 'disable', 'restore', 'delete')`,
    ),
    check(
      "destination_url_mapping_snapshots_version_check",
      sql`${t.mappingVersion} >= 1`,
    ),
  ],
);

/**
 * Meta-only URL registry for matching creative destination URLs to canonical
 * Amazon Attribution ad groups. This supports ad-group-level spend without
 * changing the product-level `daily_ad_performance` grain.
 */
export const metaAdGroupUrlMappings = pgTable(
  "meta_ad_group_url_mappings",
  {
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    destinationUrl: text("destination_url").notNull(),
    effectiveFrom: date("effective_from")
      .notNull()
      .default(sql`'2020-01-01'`),
    campaignName: text("campaign_name").notNull(),
    adGroupName: text("ad_group_name").notNull(),
    canonicalAdGroupKey: text("canonical_ad_group_key").notNull(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code, { onUpdate: "cascade" }),
    label: text("label"),
    uniqueUrlId: text("unique_url_id"),
  },
  (t) => [
    primaryKey({
      name: "meta_ad_group_url_mappings_pk",
      columns: [t.channelSlug, t.destinationUrl, t.effectiveFrom],
    }),
    index("idx_meta_ad_group_url_mappings_url_effective").on(
      t.destinationUrl,
      t.effectiveFrom,
    ),
    index("idx_meta_ad_group_url_mappings_ad_group").on(t.canonicalAdGroupKey),
    index("idx_meta_ad_group_url_mappings_bucket").on(
      t.channelSlug,
      t.countryCode,
      t.productSlug,
    ),
  ],
);

/**
 * Operator-reviewed exceptions for rare Meta URL mapping cases where the raw
 * destination URL evidence is correct but needs explicit review, exclusion, or
 * a narrow coverage-only override.
 */
export const metaUrlMappingExceptions = pgTable(
  "meta_url_mapping_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    status: text("status").notNull().default("active"),
    resolutionType: text("resolution_type").notNull(),
    normalizedDestinationUrl: text("normalized_destination_url"),
    campaignName: text("campaign_name"),
    adSetName: text("ad_set_name"),
    adId: text("ad_id"),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    overrideProductSlug: text("override_product_slug").references(
      () => products.slug,
      { onUpdate: "cascade" },
    ),
    overrideCanonicalAdGroupKey: text("override_canonical_ad_group_key"),
    reason: text("reason").notNull(),
    createdByClerkUserId: text("created_by_clerk_user_id").notNull(),
    createdByEmail: text("created_by_email"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedByClerkUserId: text("updated_by_clerk_user_id").notNull(),
    updatedByEmail: text("updated_by_email"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    archivedByClerkUserId: text("archived_by_clerk_user_id"),
    archivedByEmail: text("archived_by_email"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_meta_url_mapping_exceptions_active_window").on(
      t.status,
      t.startsOn,
      t.endsOn,
    ),
    index("idx_meta_url_mapping_exceptions_url").on(t.normalizedDestinationUrl),
    index("idx_meta_url_mapping_exceptions_ad").on(t.adId),
    check(
      "meta_url_mapping_exceptions_status_check",
      sql`${t.status} IN ('active', 'archived')`,
    ),
    check(
      "meta_url_mapping_exceptions_resolution_check",
      sql`${t.resolutionType} IN ('reviewed', 'override', 'exclude')`,
    ),
    check(
      "meta_url_mapping_exceptions_date_range_check",
      sql`${t.endsOn} >= ${t.startsOn}`,
    ),
    check(
      "meta_url_mapping_exceptions_scope_check",
      sql`${t.normalizedDestinationUrl} IS NOT NULL OR ${t.campaignName} IS NOT NULL OR ${t.adSetName} IS NOT NULL OR ${t.adId} IS NOT NULL`,
    ),
    check(
      "meta_url_mapping_exceptions_override_targets_check",
      sql`(
        ${t.resolutionType} = 'override'
        AND ${t.overrideProductSlug} IS NOT NULL
      ) OR (
        ${t.resolutionType} <> 'override'
        AND ${t.overrideProductSlug} IS NULL
        AND ${t.overrideCanonicalAdGroupKey} IS NULL
      )`,
    ),
    check(
      "meta_url_mapping_exceptions_archive_check",
      sql`(
        ${t.status} = 'archived'
        AND ${t.archivedByClerkUserId} IS NOT NULL
        AND ${t.archivedAt} IS NOT NULL
      ) OR (
        ${t.status} = 'active'
        AND ${t.archivedByClerkUserId} IS NULL
        AND ${t.archivedByEmail} IS NULL
        AND ${t.archivedAt} IS NULL
      )`,
    ),
  ],
);

/**
 * Date-bounded CRO split-test mappings. A test records the Meta control URL
 * whose spend should stay attached to the parent experiment while member rows
 * map exact Amazon Attribution campaign/ad-group names for revenue joins.
 */
export const croSplitTests = pgTable(
  "cro_split_tests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    controlUrl: text("control_url").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on"),
    splitNotes: text("split_notes"),
    notes: text("notes"),
    intelligemsExperienceId: text("intelligems_experience_id"),
    status: text("status").notNull().default("draft"),
    winnerMemberId: uuid("winner_member_id"),
    winnerEffectiveDate: date("winner_effective_date"),
    winnerChosenAt: timestamp("winner_chosen_at", { withTimezone: true }),
    winnerChosenByClerkUserId: text("winner_chosen_by_clerk_user_id"),
    winnerChosenByEmail: text("winner_chosen_by_email"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdByClerkUserId: text("created_by_clerk_user_id"),
    updatedByClerkUserId: text("updated_by_clerk_user_id"),
    createdByEmail: text("created_by_email"),
    updatedByEmail: text("updated_by_email"),
  },
  (t) => [
    index("idx_cro_split_tests_channel_dates").on(
      t.channelSlug,
      t.startsOn,
      t.endsOn,
    ),
    index("idx_cro_split_tests_product").on(t.productSlug),
    index("idx_cro_split_tests_control_url").on(t.controlUrl),
    index("idx_cro_split_tests_status").on(t.status),
    unique("uq_cro_split_tests_intelligems_experience").on(
      t.intelligemsExperienceId,
    ),
    check(
      "cro_split_tests_status_check",
      sql`${t.status} IN ('draft', 'active', 'completed', 'archived')`,
    ),
    check(
      "cro_split_tests_date_range_check",
      sql`${t.endsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn}`,
    ),
    check(
      "cro_split_tests_winner_complete_check",
      sql`(
        ${t.winnerMemberId} IS NULL
        AND ${t.winnerEffectiveDate} IS NULL
        AND ${t.winnerChosenAt} IS NULL
      ) OR (
        ${t.winnerMemberId} IS NOT NULL
        AND ${t.winnerEffectiveDate} IS NOT NULL
        AND ${t.winnerChosenAt} IS NOT NULL
      )`,
    ),
    check("cro_split_tests_version_check", sql`${t.version} >= 1`),
  ],
);

export const croSplitTestMembers = pgTable(
  "cro_split_test_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    testId: uuid("test_id")
      .notNull()
      .references(() => croSplitTests.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    destinationUrl: text("destination_url").notNull(),
    amazonAttributionCampaignName: text(
      "amazon_attribution_campaign_name",
    ).notNull(),
    amazonAttributionAdGroupName: text(
      "amazon_attribution_ad_group_name",
    ).notNull(),
    amazonAttributionKey: text("amazon_attribution_key").notNull(),
    canonicalAdGroupKey: text("canonical_ad_group_key"),
    intelligemsVariationId: text("intelligems_variation_id"),
    intelligemsRedirectId: text("intelligems_redirect_id"),
    splitPercentage: numeric("split_percentage", { precision: 5, scale: 2 }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_cro_split_test_members_test").on(t.testId),
    index("idx_cro_split_test_members_attribution_key").on(
      t.amazonAttributionKey,
    ),
    index("idx_cro_split_test_members_canonical_ad_group").on(
      t.canonicalAdGroupKey,
    ),
    unique("uq_cro_split_test_members_test_destination_url").on(
      t.testId,
      t.destinationUrl,
    ),
    unique("uq_cro_split_test_members_intelligems_source").on(
      t.testId,
      t.intelligemsVariationId,
      t.intelligemsRedirectId,
    ),
    check(
      "cro_split_test_members_role_check",
      sql`${t.role} IN ('control', 'variant')`,
    ),
    check(
      "cro_split_test_members_split_percentage_check",
      sql`${t.splitPercentage} IS NULL OR (${t.splitPercentage} >= 0 AND ${t.splitPercentage} <= 100)`,
    ),
    check(
      "cro_split_test_members_intelligems_source_check",
      sql`(${t.intelligemsVariationId} IS NULL AND ${t.intelligemsRedirectId} IS NULL) OR (${t.intelligemsVariationId} IS NOT NULL AND ${t.intelligemsRedirectId} IS NOT NULL)`,
    ),
  ],
);

export const croSplitTestSnapshots = pgTable(
  "cro_split_test_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    testId: uuid("test_id")
      .notNull()
      .references(() => croSplitTests.id, { onDelete: "cascade" }),
    testVersion: integer("test_version").notNull(),
    operation: text("operation").notNull(),
    snapshot: jsonb("snapshot").notNull(),
    actorClerkUserId: text("actor_clerk_user_id"),
    actorEmail: text("actor_email"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_cro_split_test_snapshots_test").on(t.testId),
    check(
      "cro_split_test_snapshots_operation_check",
      sql`${t.operation} IN ('create', 'update', 'archive', 'restore', 'choose_winner')`,
    ),
    check("cro_split_test_snapshots_version_check", sql`${t.testVersion} >= 1`),
  ],
);

/**
 * Ad performance per (date, channel, canonical Attribution ad group). Revenue
 * and ROAS are intentionally not stored; Attribution-backed revenue comes from
 * `daily_attribution_revenue.revenue_with_brb`.
 */
export const dailyAdGroupPerformance = pgTable(
  "daily_ad_group_performance",
  {
    date: date("date").notNull(),
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    canonicalAdGroupKey: text("canonical_ad_group_key").notNull(),
    adSpend: numeric("ad_spend", { precision: 12, scale: 2 }),
    impressions: integer("impressions"),
    clicks: integer("clicks"),
  },
  (t) => [
    primaryKey({
      columns: [t.date, t.channelSlug, t.canonicalAdGroupKey],
    }),
    index("idx_daily_ad_group_performance_channel_date").on(
      t.channelSlug,
      t.date,
    ),
    index("idx_daily_ad_group_performance_ad_group").on(t.canonicalAdGroupKey),
  ],
);

/**
 * One row per calendar day. Holds metrics that are NOT derivable from the
 * granular fact tables: hand-entered notes, contribution margin, and
 * ASIN-vs-overall reconciliation diffs from Amazon Seller Central.
 *
 * Totals (total_ad_spend, total_amazon_revenue, mer) ARE derivable from the
 * fact tables. The columns exist so the figure recorded for a given day
 * survives later upstream mutation, but only total_amazon_revenue has a
 * writer (the Amazon Data Kiosk ingest). total_ad_spend and mer have no
 * writer at all, so only a hand edit can fill them; the dashboard and the
 * agent-tools endpoints derive both at read time through
 * `app/lib/attribution/daily-spend-reconciliation{.server,}.ts`. Do not read
 * those two columns raw — see invariant 6 in `docs/AGENTS.md`.
 */
export const dailySummary = pgTable("daily_summary", {
  date: date("date").primaryKey(),
  dayOfWeek: smallint("day_of_week"),
  totalAdSpend: numeric("total_ad_spend", { precision: 12, scale: 2 }),
  totalAmazonRevenue: numeric("total_amazon_revenue", {
    precision: 12,
    scale: 2,
  }),
  asinDiffVsOverall: numeric("asin_diff_vs_overall", {
    precision: 12,
    scale: 2,
  }),
  mer: numeric("mer", { precision: 8, scale: 4 }),
  contributionMargin: numeric("contribution_margin", {
    precision: 12,
    scale: 2,
  }),
  notes: text("notes"),
});

/**
 * Amazon revenue per ASIN/product per day. Replaces the wide "per product"
 * columns in the legacy sheet (Neck Cream / Belly Cream / ...).
 */
export const dailyProductRevenue = pgTable(
  "daily_product_revenue",
  {
    date: date("date").notNull(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    revenue: numeric("revenue", { precision: 12, scale: 2 }),
    notes: text("notes"),
  },
  (t) => [
    primaryKey({ columns: [t.date, t.productSlug] }),
    index("idx_daily_product_revenue_product").on(t.productSlug),
  ],
);

/**
 * AMC retail-purchase aggregates by ISO week. A NULL product row is the
 * account-level total, which is intentionally not inferred by summing SKU
 * rows because the available hero-SKU set is not exhaustive.
 */
export const weeklyAmcPurchaseFacts = pgTable(
  "weekly_amc_purchase_facts",
  {
    weekStart: date("week_start").notNull(),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
    }),
    totalSales: numeric("total_sales", { precision: 14, scale: 2 }).notNull(),
    totalPurchasers: integer("total_purchasers").notNull(),
    adExposedSales: numeric("ad_exposed_sales", {
      precision: 14,
      scale: 2,
    }).notNull(),
    adExposedPurchasers: integer("ad_exposed_purchasers").notNull(),
  },
  (t) => [
    unique("uq_weekly_amc_purchase_facts_grain")
      .on(t.weekStart, t.productSlug)
      .nullsNotDistinct(),
    index("idx_weekly_amc_purchase_facts_product_week").on(
      t.productSlug,
      t.weekStart,
    ),
    check(
      "weekly_amc_purchase_facts_week_start_monday_check",
      sql`EXTRACT(ISODOW FROM ${t.weekStart}) = 1`,
    ),
    check(
      "weekly_amc_purchase_facts_nonnegative_check",
      sql`${t.totalSales} >= 0 AND ${t.totalPurchasers} >= 0 AND ${t.adExposedSales} >= 0 AND ${t.adExposedPurchasers} >= 0`,
    ),
    check(
      "weekly_amc_purchase_facts_exposed_subset_check",
      sql`${t.adExposedSales} <= ${t.totalSales} AND ${t.adExposedPurchasers} <= ${t.totalPurchasers}`,
    ),
  ],
);

/**
 * Weekly Shopping Insights aggregates supporting the AMC organic-cohort
 * interpretation. Like purchase facts, a NULL product row is an explicit
 * account-level total.
 */
export const weeklyAmcShoppingInsightFacts = pgTable(
  "weekly_amc_shopping_insight_facts",
  {
    weekStart: date("week_start").notNull(),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
    }),
    detailPageViews: integer("detail_page_views").notNull(),
    sessions: integer("sessions").notNull(),
  },
  (t) => [
    unique("uq_weekly_amc_shopping_insight_facts_grain")
      .on(t.weekStart, t.productSlug)
      .nullsNotDistinct(),
    index("idx_weekly_amc_shopping_insight_facts_product_week").on(
      t.productSlug,
      t.weekStart,
    ),
    check(
      "weekly_amc_shopping_insight_facts_week_start_monday_check",
      sql`EXTRACT(ISODOW FROM ${t.weekStart}) = 1`,
    ),
    check(
      "weekly_amc_shopping_insight_facts_nonnegative_check",
      sql`${t.detailPageViews} >= 0 AND ${t.sessions} >= 0`,
    ),
  ],
);

/**
 * Weekly TikTok paid and organic activity. The raw API edges land in a later
 * MR; this table establishes their shared report grain.
 */
export const weeklyTiktokActivityFacts = pgTable(
  "weekly_tiktok_activity_facts",
  {
    weekStart: date("week_start").primaryKey(),
    paidSpend: numeric("paid_spend", { precision: 14, scale: 2 }).notNull(),
    organicPostCount: integer("organic_post_count").notNull(),
    videoViews: integer("video_views").notNull(),
  },
  (t) => [
    check(
      "weekly_tiktok_activity_facts_week_start_monday_check",
      sql`EXTRACT(ISODOW FROM ${t.weekStart}) = 1`,
    ),
    check(
      "weekly_tiktok_activity_facts_nonnegative_check",
      sql`${t.paidSpend} >= 0 AND ${t.organicPostCount} >= 0 AND ${t.videoViews} >= 0`,
    ),
  ],
);

/**
 * Date-ranged conditions that make a reporting week less reliable. The first
 * use is buy-box loss, but the free-form kind preserves room for later
 * data-quality conditions without another schema change.
 */
export const reliabilityWindows = pgTable(
  "reliability_windows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
    }),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_reliability_windows_scope_dates").on(
      t.productSlug,
      t.startsOn,
      t.endsOn,
    ),
    check(
      "reliability_windows_date_range_check",
      sql`${t.startsOn} <= ${t.endsOn}`,
    ),
  ],
);

/**
 * Locked weekly organic-sales baseline values. A NULL product row is the
 * account-level baseline, matching the weekly AMC fact-table convention.
 */
export const tiktokHaloBaselines = pgTable(
  "tiktok_halo_baselines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
    }),
    periodStartsOn: date("period_starts_on").notNull(),
    periodEndsOn: date("period_ends_on").notNull(),
    weeksIncluded: integer("weeks_included").notNull(),
    weeklyOrganicSales: numeric("weekly_organic_sales", {
      precision: 14,
      scale: 2,
    }).notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_tiktok_halo_baselines_period_product")
      .on(t.periodStartsOn, t.periodEndsOn, t.productSlug)
      .nullsNotDistinct(),
    index("idx_tiktok_halo_baselines_product").on(t.productSlug),
    check(
      "tiktok_halo_baselines_date_range_check",
      sql`${t.periodStartsOn} <= ${t.periodEndsOn}`,
    ),
    check(
      "tiktok_halo_baselines_period_start_monday_check",
      sql`EXTRACT(ISODOW FROM ${t.periodStartsOn}) = 1`,
    ),
    check(
      "tiktok_halo_baselines_period_end_sunday_check",
      sql`EXTRACT(ISODOW FROM ${t.periodEndsOn}) = 7`,
    ),
    check(
      "tiktok_halo_baselines_weeks_included_check",
      sql`${t.weeksIncluded} > 0`,
    ),
    check(
      "tiktok_halo_baselines_period_weeks_match_check",
      sql`(${t.periodEndsOn} - ${t.periodStartsOn} + 1) = ${t.weeksIncluded} * 7`,
    ),
    check(
      "tiktok_halo_baselines_sales_check",
      sql`${t.weeklyOrganicSales} >= 0`,
    ),
  ],
);

/**
 * Sales-channel demand units per (date, product, sales channel). Amazon ingest
 * currently writes ordered units from mapped child-ASIN Sales & Traffic rows.
 */
export const dailyUnitSales = pgTable(
  "daily_unit_sales",
  {
    date: date("date").notNull(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    salesChannelSlug: text("sales_channel_slug")
      .notNull()
      .references(() => salesChannels.slug, { onUpdate: "cascade" }),
    unitsSold: integer("units_sold").notNull(),
    source: text("source").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.date, t.productSlug, t.salesChannelSlug] }),
    index("idx_daily_unit_sales_product").on(t.productSlug),
    index("idx_daily_unit_sales_channel_date").on(t.salesChannelSlug, t.date),
    check("daily_unit_sales_units_sold_check", sql`${t.unitsSold} >= 0`),
  ],
);

/**
 * Editable daily unit-demand forecasts per product and sales channel. The
 * route/action layer owns access-scope checks and audit identity before writes
 * reach this table.
 */
export const dailyUnitDemandForecasts = pgTable(
  "daily_unit_demand_forecasts",
  {
    date: date("date").notNull(),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    salesChannelSlug: text("sales_channel_slug")
      .notNull()
      .references(() => salesChannels.slug, { onUpdate: "cascade" }),
    forecastedUnits: integer("forecasted_units").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedByClerkUserId: text("updated_by_clerk_user_id").notNull(),
    updatedByEmail: text("updated_by_email"),
  },
  (t) => [
    primaryKey({
      columns: [t.date, t.productSlug, t.salesChannelSlug],
    }),
    index("idx_daily_unit_demand_forecasts_product").on(t.productSlug),
    index("idx_daily_unit_demand_forecasts_channel_date").on(
      t.salesChannelSlug,
      t.date,
    ),
    check(
      "daily_unit_demand_forecasts_units_check",
      sql`${t.forecastedUnits} >= 0`,
    ),
    check(
      "daily_unit_demand_forecasts_units_int_range_check",
      sql`${t.forecastedUnits} <= 2147483647`,
    ),
  ],
);

/**
 * Ad performance per (date, channel, country, product). Replaces the
 * dozens of (Adspend / Ad-Revenue / ROAS) column groups in the legacy sheet.
 *
 * ROAS is intentionally NOT stored: it is `ad_revenue / NULLIF(ad_spend, 0)`
 * and computing it in queries guarantees it can never go stale.
 */
export const dailyAdPerformance = pgTable(
  "daily_ad_performance",
  {
    date: date("date").notNull(),
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code, { onUpdate: "cascade" }),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    adSpend: numeric("ad_spend", { precision: 12, scale: 2 }),
    adRevenue: numeric("ad_revenue", { precision: 12, scale: 2 }),
    impressions: integer("impressions"),
    clicks: integer("clicks"),
    notes: text("notes"),
  },
  (t) => [
    primaryKey({
      columns: [t.date, t.channelSlug, t.countryCode, t.productSlug],
    }),
    index("idx_daily_ad_performance_channel").on(t.channelSlug),
    index("idx_daily_ad_performance_product").on(t.productSlug),
    index("idx_daily_ad_performance_country").on(t.countryCode),
  ],
);

/**
 * Per-(channel × country × product) ROAS targets, time-versioned via
 * `effective_from`. `product_slug` is nullable: a NULL row means
 * "applies to all products for this channel + country" and is the
 * fallback when no product-specific row exists for a given date.
 *
 * Currently sourced manually; will be ops-editable in the future.
 */
export const channelTargets = pgTable(
  "channel_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code, { onUpdate: "cascade" }),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
    }),
    effectiveFrom: date("effective_from").notNull(),
    roasTarget: numeric("roas_target", { precision: 8, scale: 4 }).notNull(),
    notes: text("notes"),
  },
  (t) => [
    unique("uq_channel_targets_natural")
      .on(t.channelSlug, t.countryCode, t.productSlug, t.effectiveFrom)
      .nullsNotDistinct(),
    index("idx_channel_targets_lookup").on(
      t.channelSlug,
      t.countryCode,
      t.productSlug,
      t.effectiveFrom,
    ),
  ],
);

/**
 * Per-(date × canonical ad_group × publisher) performance from the Amazon Attribution
 * API (`POST /attribution/report`, `reportType: PERFORMANCE`,
 * `groupBy: "ADGROUP"`). Powers advertorial-level views of click-throughs,
 * detail-page views, and revenue with a 14-day attribution window.
 *
 * `campaignId` / `adGroupId` are the API's human-readable name strings
 * (see exploration spike). `canonicalAdGroupKey` is the stable logical
 * identity used for upserts when the raw ad-group display name gains a
 * tracking suffix. `publisher` is the tag-placement surface (`About`,
 * `Instagram`, `Meta`, `TikTok`, …) and is part of the PK because a
 * single ad group can have rows from multiple publishers.
 *
 * Computed metrics (EPV, conversion rate, ATC rate) are intentionally NOT
 * stored — derived in queries from the count + revenue columns.
 */
export const dailyAttributionPerformance = pgTable(
  "daily_attribution_performance",
  {
    date: date("date").notNull(),
    campaignId: text("campaign_id").notNull(),
    adGroupId: text("ad_group_id").notNull(),
    canonicalAdGroupKey: text("canonical_ad_group_key").notNull(),
    publisher: text("publisher").notNull(),

    campaignName: text("campaign_name"),
    adGroupName: text("ad_group_name"),
    channelSlug: text("channel_slug").references(() => channels.slug, {
      onUpdate: "cascade",
    }),
    countryCode: text("country_code").references(() => countries.code, {
      onUpdate: "cascade",
    }),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
    }),

    clickThroughs: integer("click_throughs").notNull().default(0),
    detailPageViews: integer("detail_page_views").notNull().default(0),
    addToCarts: integer("add_to_carts").notNull().default(0),
    purchases: integer("purchases").notNull().default(0),
    unitsSold: integer("units_sold").notNull().default(0),

    attributedSales: numeric("attributed_sales", {
      precision: 12,
      scale: 2,
    }),
    totalAttributedSales: numeric("total_attributed_sales", {
      precision: 12,
      scale: 2,
    }),
    brbBonusAmount: numeric("brb_bonus_amount", {
      precision: 12,
      scale: 2,
    }),
  },
  (t) => [
    primaryKey({ columns: [t.date, t.canonicalAdGroupKey, t.publisher] }),
    index("idx_attribution_canonical_ad_group_key").on(t.canonicalAdGroupKey),
    index("idx_attribution_ad_group_name").on(t.adGroupName),
    index("idx_attribution_campaign_id").on(t.campaignId),
    index("idx_attribution_reporting_bucket").on(
      t.channelSlug,
      t.countryCode,
      t.productSlug,
      t.date,
    ),
    index("idx_attribution_ad_group_reporting_bucket").on(
      t.channelSlug,
      t.countryCode,
      t.productSlug,
      t.date,
      t.canonicalAdGroupKey,
    ),
  ],
);

/**
 * Effective-dated, source-attributed mapping from an opaque Amazon Attribution
 * `maas` tag to the exact campaign/ad-group identity used by reporting.
 *
 * Rows are retained when a later source snapshot omits the tag. Multiple
 * effective identities for one tag are intentionally representable so the
 * resolver can fail closed with `crosswalk_conflict` instead of overwriting
 * historical evidence.
 */
export const intelligemsAttributionCrosswalk = pgTable(
  "intelligems_attribution_crosswalk",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attributionTag: text("attribution_tag").notNull(),
    campaignName: text("campaign_name").notNull(),
    adGroupName: text("ad_group_name").notNull(),
    amazonAttributionKey: text("amazon_attribution_key").notNull(),
    canonicalAdGroupKey: text("canonical_ad_group_key").notNull(),
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code, { onUpdate: "cascade" }),
    productSlug: text("product_slug")
      .notNull()
      .references(() => products.slug, { onUpdate: "cascade" }),
    sourceKind: text("source_kind").notNull(),
    sourceRecordId: text("source_record_id").notNull(),
    sourceStatus: text("source_status").notNull().default("unknown"),
    sourceUpdatedAt: timestamp("source_updated_at", { withTimezone: true }),
    firstVerifiedAt: timestamp("first_verified_at", {
      withTimezone: true,
    }).notNull(),
    lastVerifiedAt: timestamp("last_verified_at", {
      withTimezone: true,
    }).notNull(),
    effectiveFrom: timestamp("effective_from", {
      withTimezone: true,
    }).notNull(),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    effectiveToInferred: booleanColumn("effective_to_inferred")
      .notNull()
      .default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_intelligems_attribution_crosswalk_source_record").on(
      t.sourceKind,
      t.sourceRecordId,
      t.effectiveFrom,
    ),
    index("idx_intelligems_attribution_crosswalk_lookup").on(
      t.attributionTag,
      t.effectiveFrom,
      t.effectiveTo,
    ),
    index("idx_intelligems_attribution_crosswalk_reporting_identity").on(
      t.canonicalAdGroupKey,
    ),
    check(
      "intelligems_attribution_crosswalk_tag_check",
      sql`${t.attributionTag} ~ '^maas_adg_[A-Za-z0-9_-]+$'`,
    ),
    check(
      "intelligems_attribution_crosswalk_source_kind_check",
      sql`${t.sourceKind} IN ('amazon_attribution_tag_registry')`,
    ),
    check(
      "intelligems_attribution_crosswalk_source_status_check",
      sql`${t.sourceStatus} IN ('active', 'inactive', 'unknown')`,
    ),
    check(
      "intelligems_attribution_crosswalk_effective_window_check",
      sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} > ${t.effectiveFrom}`,
    ),
    check(
      "intelligems_attribution_crosswalk_verification_window_check",
      sql`${t.lastVerifiedAt} >= ${t.firstVerifiedAt}`,
    ),
  ],
);

/**
 * BRB-inclusive revenue projection over `daily_attribution_performance`.
 * `revenue_with_brb = COALESCE(attributed_sales, 0) + COALESCE(brb_bonus_amount, 0)`.
 * Use this view (not the underlying table) anywhere ROAS is computed
 * for an Attribution-backed channel. The double `COALESCE` keeps
 * `revenue_with_brb` numeric whenever either side has data; only
 * fully-empty rows produce 0. See invariant 8 in `docs/AGENTS.md`.
 */
export const dailyAttributionRevenue = pgView("daily_attribution_revenue", {
  date: date("date").notNull(),
  campaignId: text("campaign_id").notNull(),
  adGroupId: text("ad_group_id").notNull(),
  canonicalAdGroupKey: text("canonical_ad_group_key").notNull(),
  publisher: text("publisher").notNull(),
  campaignName: text("campaign_name"),
  adGroupName: text("ad_group_name"),
  channelSlug: text("channel_slug"),
  countryCode: text("country_code"),
  productSlug: text("product_slug"),
  attributedSales: numeric("attributed_sales", { precision: 12, scale: 2 }),
  brbBonusAmount: numeric("brb_bonus_amount", { precision: 12, scale: 2 }),
  revenueWithBrb: numeric("revenue_with_brb", { precision: 13, scale: 2 }),
  clickThroughs: integer("click_throughs").notNull(),
  detailPageViews: integer("detail_page_views").notNull(),
  addToCarts: integer("add_to_carts").notNull(),
  purchases: integer("purchases").notNull(),
  unitsSold: integer("units_sold").notNull(),
  totalAttributedSales: numeric("total_attributed_sales", {
    precision: 12,
    scale: 2,
  }),
}).as(
  sql`
    SELECT
      date,
      campaign_id,
      ad_group_id,
      canonical_ad_group_key,
      publisher,
      campaign_name,
      ad_group_name,
      channel_slug,
      country_code,
      product_slug,
      attributed_sales,
      brb_bonus_amount,
      COALESCE(attributed_sales, 0) + COALESCE(brb_bonus_amount, 0) AS revenue_with_brb,
      click_throughs,
      detail_page_views,
      add_to_carts,
      purchases,
      units_sold,
      total_attributed_sales
    FROM daily_attribution_performance
  `,
);

/**
 * Audit log for ingest runs. One row per attempted sync (Meta / TikTok /
 * Amazon SP-API / manual / legacy_sheet) for a given window. Required
 * the moment we start writing real ingest jobs so "did it run, what
 * happened" is queryable without scraping server logs.
 *
 * `source` is intentionally free-form text so we can add new sources
 * during exploration without a migration.
 */
export const ingestRuns = pgTable(
  "ingest_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    windowStart: date("window_start").notNull(),
    windowEnd: date("window_end").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull(),
    rowsWritten: integer("rows_written").notNull().default(0),
    errorMessage: text("error_message"),
    sourceAsOf: timestamp("source_as_of", { withTimezone: true }),
  },
  (t) => [
    check(
      "ingest_runs_status_check",
      sql`${t.status} IN ('running', 'succeeded', 'failed', 'partial')`,
    ),
    index("idx_ingest_runs_source_started").on(t.source, t.startedAt.desc()),
  ],
);

/**
 * Amazon Attribution PRODUCTS facts at the verified external-product grain.
 *
 * The source always aggregates PRODUCTS at ad-group level and returns separate
 * `Promoted` and `Brand Halo` rows. `campaign_id` / `ad_group_id` are the
 * source's human-readable name strings. The US profile is pinned to
 * AMAZON.COM, USD, and America/Los_Angeles; checks make profile drift fail
 * before mixed-market data can land.
 *
 * `product_slug` is optional enrichment through `product_external_ids`.
 * Unmapped ASINs remain first-class facts and are never dropped or collapsed.
 */
export const dailyAttributionProductPerformance = pgTable(
  "daily_attribution_product_performance",
  {
    date: date("date").notNull(),
    advertiserName: text("advertiser_name").notNull(),
    campaignId: text("campaign_id").notNull(),
    adGroupId: text("ad_group_id").notNull(),
    publisher: text("publisher").notNull(),
    marketplace: text("marketplace").notNull(),
    productAsin: text("product_asin").notNull(),
    productConversionType: text("product_conversion_type").notNull(),

    productName: text("product_name").notNull(),
    brandName: text("brand_name").notNull(),
    productCategory: text("product_category").notNull(),
    productSubcategory: text("product_subcategory").notNull(),
    productGroup: text("product_group").notNull(),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
      onDelete: "set null",
    }),

    detailPageViews: bigint("detail_page_views", { mode: "number" })
      .notNull()
      .default(0),
    addToCarts: bigint("add_to_carts", { mode: "number" }).notNull().default(0),
    purchases: bigint("purchases", { mode: "number" }).notNull().default(0),
    unitsSold: bigint("units_sold", { mode: "number" }).notNull().default(0),
    totalProductSales: numeric("total_product_sales", {
      precision: 14,
      scale: 2,
    })
      .notNull()
      .default("0"),
    currencyCode: text("currency_code").notNull(),
    sourceTimezone: text("source_timezone").notNull(),
    lastIngestRunId: uuid("last_ingest_run_id")
      .notNull()
      .references(() => ingestRuns.id),
  },
  (t) => [
    primaryKey({
      name: "daily_attribution_product_performance_pk",
      columns: [
        t.date,
        t.advertiserName,
        t.campaignId,
        t.adGroupId,
        t.publisher,
        t.marketplace,
        t.productAsin,
        t.productConversionType,
      ],
    }),
    index("idx_attribution_products_campaign_date").on(t.campaignId, t.date),
    // The campaign picker scans a date range for distinct campaign identities.
    // The primary key above already leads with exactly those three columns, so
    // the missing piece is width, not order: at eight columns it is wide enough
    // that the planner preferred a sequential scan, and measurably so. This
    // three-column copy is what makes that scan index-only as the table grows
    // with daily ingest.
    index("idx_attribution_products_date_campaign").on(
      t.date,
      t.campaignId,
      t.advertiserName,
    ),
    index("idx_attribution_products_asin_date").on(t.productAsin, t.date),
    index("idx_attribution_products_product_slug_date").on(
      t.productSlug,
      t.date,
    ),
    index("idx_attribution_products_ingest_run").on(t.lastIngestRunId),
    check(
      "attribution_products_conversion_type_check",
      sql`${t.productConversionType} IN ('promoted', 'brand_halo')`,
    ),
    check(
      "attribution_products_profile_check",
      sql`${t.marketplace} = 'AMAZON.COM' AND ${t.currencyCode} = 'USD' AND ${t.sourceTimezone} = 'America/Los_Angeles'`,
    ),
    check(
      "attribution_products_nonnegative_metrics_check",
      sql`${t.detailPageViews} >= 0 AND ${t.addToCarts} >= 0 AND ${t.purchases} >= 0 AND ${t.unitsSold} >= 0 AND ${t.totalProductSales} >= 0`,
    ),
  ],
);

/**
 * Manual Amazon Attribution campaign-product exports have a different source
 * grain than the API PRODUCTS response: they are campaign totals, do not
 * expose promoted/Brand Halo splits, and omit units sold. Keep them separate
 * so the API fact table continues to represent only its verified source.
 */
export const dailyAttributionProductCsvPerformance = pgTable(
  "daily_attribution_product_csv_performance",
  {
    date: date("date").notNull(),
    advertiserName: text("advertiser_name").notNull(),
    campaignId: text("campaign_id").notNull(),
    productAsin: text("product_asin").notNull(),

    productName: text("product_name").notNull(),
    productSlug: text("product_slug").references(() => products.slug, {
      onUpdate: "cascade",
      onDelete: "set null",
    }),

    detailPageViews: bigint("detail_page_views", { mode: "number" })
      .notNull()
      .default(0),
    addToCarts: bigint("add_to_carts", { mode: "number" }).notNull().default(0),
    purchases: bigint("purchases", { mode: "number" }).notNull().default(0),
    unitsSold: bigint("units_sold", { mode: "number" }),
    totalProductSales: numeric("total_product_sales", {
      precision: 14,
      scale: 2,
    })
      .notNull()
      .default("0"),

    marketplace: text("marketplace").notNull(),
    currencyCode: text("currency_code").notNull(),
    sourceTimezone: text("source_timezone").notNull(),
    sourceFileName: text("source_file_name").notNull(),
    lastIngestRunId: uuid("last_ingest_run_id")
      .notNull()
      .references(() => ingestRuns.id),
  },
  (t) => [
    primaryKey({
      name: "daily_attribution_product_csv_performance_pk",
      columns: [t.date, t.advertiserName, t.campaignId, t.productAsin],
    }),
    index("idx_attribution_products_csv_campaign_date").on(
      t.campaignId,
      t.date,
    ),
    index("idx_attribution_products_csv_asin_date").on(t.productAsin, t.date),
    index("idx_attribution_products_csv_product_slug_date").on(
      t.productSlug,
      t.date,
    ),
    index("idx_attribution_products_csv_ingest_run").on(t.lastIngestRunId),
    check(
      "attribution_products_csv_profile_check",
      sql`${t.marketplace} = 'AMAZON.COM' AND ${t.currencyCode} = 'USD' AND ${t.sourceTimezone} = 'America/Los_Angeles'`,
    ),
    check(
      "attribution_products_csv_nonnegative_metrics_check",
      sql`${t.detailPageViews} >= 0 AND ${t.addToCarts} >= 0 AND ${t.purchases} >= 0 AND (${t.unitsSold} IS NULL OR ${t.unitsSold} >= 0) AND ${t.totalProductSales} >= 0`,
    ),
  ],
);

/**
 * Campaign identity for each successful manual Attribution product CSV run.
 *
 * Fact rows are intentionally replaceable within an imported window. Keep the
 * run-to-campaign relationship immutable so a sparse window remains visible
 * for coverage, freshness, and campaign selection after a later replacement
 * changes or removes the facts that originally referenced the run.
 */
export const attributionProductCsvCampaignIngestRuns = pgTable(
  "attribution_product_csv_campaign_ingest_runs",
  {
    ingestRunId: uuid("ingest_run_id")
      .primaryKey()
      .references(() => ingestRuns.id),
    advertiserName: text("advertiser_name").notNull(),
    campaignId: text("campaign_id").notNull(),
  },
  (t) => [
    index("idx_attribution_products_csv_campaign_ingest_runs_campaign").on(
      t.advertiserName,
      t.campaignId,
    ),
  ],
);

/**
 * Latest validated Intelligems experience configuration observed by the manual
 * sync. Intelligems stays an external QA/configuration source here; Amazon
 * revenue and Attribution-backed reporting remain owned by their existing
 * ingest paths.
 */
export const intelligemsExperienceSnapshots = pgTable(
  "intelligems_experience_snapshots",
  {
    experienceId: text("experience_id").primaryKey(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    category: text("category").notNull(),
    status: text("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    lastUpdatedAt: timestamp("last_updated_at", { withTimezone: true }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    rawPayload: jsonb("raw_payload").notNull(),
    syncStatus: text("sync_status").notNull().default("synced"),
    syncErrorMessage: text("sync_error_message"),
    lastIngestRunId: uuid("last_ingest_run_id").references(
      () => ingestRuns.id,
      { onDelete: "set null" },
    ),
  },
  (t) => [
    index("idx_intelligems_exp_status_updated").on(
      t.status,
      t.lastUpdatedAt.desc(),
    ),
    index("idx_intelligems_exp_ingest_run").on(t.lastIngestRunId),
    check(
      "intelligems_exp_category_check",
      sql`${t.category} IN ('experiment', 'personalization')`,
    ),
    check(
      "intelligems_exp_status_check",
      sql`${t.status} IN ('pending', 'started', 'ended', 'paused')`,
    ),
    check(
      "intelligems_exp_sync_status_check",
      sql`${t.syncStatus} IN ('synced', 'skipped', 'failed_validation')`,
    ),
  ],
);

/**
 * Flattened split-URL redirect members from the latest Intelligems snapshot.
 * Matching to app-owned URL/CRO tables is intentionally deferred to the
 * comparison model; these rows preserve the raw redirect configuration and
 * nullable normalized slots for that follow-up.
 */
export const intelligemsSplitUrlMembers = pgTable(
  "intelligems_split_url_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experienceId: text("experience_id")
      .notNull()
      .references(() => intelligemsExperienceSnapshots.experienceId, {
        onDelete: "cascade",
      }),
    variationId: text("variation_id").notNull(),
    redirectId: text("redirect_id").notNull(),
    variationName: text("variation_name").notNull(),
    isControl: booleanColumn("is_control").notNull(),
    splitPercentage: numeric("split_percentage", { precision: 5, scale: 2 }),
    displayOrder: integer("display_order"),
    redirectGroup: integer("redirect_group"),
    originUrl: text("origin_url"),
    destinationUrl: text("destination_url"),
    queryParams: jsonb("query_params")
      .notNull()
      .default(sql`'[]'::jsonb`),
    redirectType: text("redirect_type"),
    filterType: text("filter_type"),
    redirectOnce: booleanColumn("redirect_once"),
    skip: booleanColumn("skip"),
    normalizedOriginUrl: text("normalized_origin_url"),
    normalizedDestinationUrl: text("normalized_destination_url"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    ingestRunId: uuid("ingest_run_id").references(() => ingestRuns.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    unique("uq_intelligems_split_member_redirect").on(
      t.experienceId,
      t.variationId,
      t.redirectId,
    ),
    index("idx_intelligems_split_members_experience").on(t.experienceId),
    index("idx_intelligems_split_members_destination").on(t.destinationUrl),
    index("idx_intelligems_split_members_ingest_run").on(t.ingestRunId),
    check(
      "intelligems_split_pct_check",
      sql`${t.splitPercentage} IS NULL OR (${t.splitPercentage} >= 0 AND ${t.splitPercentage} <= 100)`,
    ),
  ],
);

/**
 * Append-only evidence captured while an Intelligems split URL member is live.
 * These rows intentionally do not reference the replaceable latest-snapshot
 * tables, so historical identity survives a later full-sync replacement.
 */
export const intelligemsMemberResolutionObservations = pgTable(
  "intelligems_member_resolution_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experienceId: text("experience_id").notNull(),
    variationId: text("variation_id").notNull(),
    redirectId: text("redirect_id").notNull(),
    ingestRunId: uuid("ingest_run_id")
      .notNull()
      .references(() => ingestRuns.id),
    effectiveUrl: text("effective_url"),
    captureStatus: text("capture_status").notNull(),
    urlGeniusUrl: text("url_genius_url"),
    finalAllowedUrl: text("final_allowed_url"),
    attributionTag: text("attribution_tag"),
    amazonAttributionCampaignName: text("amazon_attribution_campaign_name"),
    amazonAttributionAdGroupName: text("amazon_attribution_ad_group_name"),
    amazonAttributionKey: text("amazon_attribution_key"),
    canonicalAdGroupKey: text("canonical_ad_group_key"),
    resolutionMethod: text("resolution_method"),
    sanitizedEvidence: jsonb("sanitized_evidence")
      .notNull()
      .default(sql`'{}'::jsonb`),
    observedAt: timestamp("observed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    liveCapture: booleanColumn("live_capture").notNull().default(false),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_intelligems_member_resolution_observation").on(
      t.experienceId,
      t.variationId,
      t.redirectId,
      t.ingestRunId,
    ),
    index("idx_intelligems_member_resolution_latest").on(
      t.experienceId,
      t.variationId,
      t.redirectId,
      t.observedAt.desc(),
    ),
    index("idx_intelligems_member_resolution_ingest_run").on(t.ingestRunId),
    check(
      "intelligems_member_resolution_capture_status_check",
      sql`${t.captureStatus} IN ('captured_tag', 'report_resolved', 'blocked', 'failed')`,
    ),
    check(
      "intelligems_member_resolution_method_check",
      sql`${t.resolutionMethod} IS NULL OR ${t.resolutionMethod} IN ('live_http', 'historical_import', 'verified_crosswalk')`,
    ),
    check(
      "intelligems_member_resolution_success_check",
      sql`(
        ${t.captureStatus} = 'captured_tag'
        AND ${t.attributionTag} IS NOT NULL
      ) OR (
        ${t.captureStatus} = 'report_resolved'
        AND ${t.attributionTag} IS NOT NULL
        AND ${t.amazonAttributionCampaignName} IS NOT NULL
        AND ${t.amazonAttributionAdGroupName} IS NOT NULL
        AND ${t.amazonAttributionKey} IS NOT NULL
      ) OR (
        ${t.captureStatus} IN ('blocked', 'failed')
        AND ${t.errorCode} IS NOT NULL
      )`,
    ),
  ],
);

/**
 * Immutable per-experience disposition history. A later `default` row is the
 * explicit internal override for an earlier ignore or exclusion.
 */
export const intelligemsExperienceDispositions = pgTable(
  "intelligems_experience_dispositions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experienceId: text("experience_id").notNull(),
    disposition: text("disposition").notNull(),
    reason: text("reason").notNull(),
    actorKind: text("actor_kind").notNull(),
    actorClerkUserId: text("actor_clerk_user_id"),
    actorEmail: text("actor_email"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("idx_intelligems_experience_disposition_latest").on(
      t.experienceId,
      t.createdAt.desc(),
    ),
    check(
      "intelligems_experience_disposition_check",
      sql`${t.disposition} IN ('default', 'ignored', 'excluded_non_attribution')`,
    ),
    check(
      "intelligems_experience_disposition_actor_check",
      sql`${t.actorKind} IN ('system', 'user')`,
    ),
  ],
);

/**
 * One durable row per materially distinct reconciliation outcome. Repeated
 * observations update timestamps and counts without resetting notification
 * state, while a changed fingerprint creates a fresh alertable row.
 */
export const intelligemsAutomationAttempts = pgTable(
  "intelligems_automation_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    experienceId: text("experience_id").notNull(),
    result: text("result").notNull(),
    reasonCode: text("reason_code"),
    fingerprint: text("fingerprint").notNull(),
    firstObservedAt: timestamp("first_observed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastObservedAt: timestamp("last_observed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    occurrenceCount: integer("occurrence_count").notNull().default(1),
    lastIngestRunId: uuid("last_ingest_run_id").references(
      () => ingestRuns.id,
      { onDelete: "set null" },
    ),
    notificationStatus: text("notification_status")
      .notNull()
      .default("not_required"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_intelligems_automation_attempt_fingerprint").on(
      t.experienceId,
      t.fingerprint,
    ),
    index("idx_intelligems_automation_attempt_latest").on(
      t.experienceId,
      t.lastObservedAt.desc(),
    ),
    index("idx_intelligems_automation_attempt_ingest_run").on(
      t.lastIngestRunId,
    ),
    check(
      "intelligems_automation_attempt_result_check",
      sql`${t.result} IN ('reconciled', 'blocked', 'skipped', 'unchanged')`,
    ),
    check(
      "intelligems_automation_attempt_notification_check",
      sql`${t.notificationStatus} IN ('not_required', 'pending', 'sent', 'failed')`,
    ),
    check(
      "intelligems_automation_attempt_occurrence_check",
      sql`${t.occurrenceCount} >= 1`,
    ),
  ],
);

/**
 * Cross-run cache for Meta creative payloads used only when ad insights omit a
 * destination URL. Ad IDs are stable lookup keys; the creative IDs remain in
 * the validated payload so refreshed rows replace the complete prior result.
 */
export const metaAdCreativeUrlCache = pgTable(
  "meta_ad_creative_url_cache",
  {
    adId: text("ad_id").primaryKey(),
    creatives: jsonb("creatives").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("idx_meta_ad_creative_url_cache_fetched_at").on(t.fetchedAt)],
);

/**
 * Spend-bearing Meta ad URL coverage captured during URL-matched spend ingest.
 * This is diagnostic data only: fact-table writes still own dashboard spend,
 * while these rows explain why each ad URL was matched, skipped, or needs
 * review for a specific ingest run.
 */
export const metaUrlSpendCoverageDiagnostics = pgTable(
  "meta_url_spend_coverage_diagnostics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ingestRunId: uuid("ingest_run_id")
      .notNull()
      .references(() => ingestRuns.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    normalizedDestinationUrl: text("normalized_destination_url"),
    rawDestinationUrlSample: text("raw_destination_url_sample"),
    destinationUrlIndex: integer("destination_url_index").notNull(),
    destinationUrlCount: integer("destination_url_count").notNull(),
    campaignId: text("campaign_id").notNull(),
    campaignName: text("campaign_name").notNull(),
    adSetId: text("ad_set_id").notNull(),
    adSetName: text("ad_set_name").notNull(),
    adId: text("ad_id").notNull(),
    adName: text("ad_name").notNull(),
    adSpend: numeric("ad_spend", { precision: 12, scale: 2 }).notNull(),
    impressions: integer("impressions").notNull(),
    clicks: integer("clicks").notNull(),
    outboundClicks: integer("outbound_clicks"),
    landingPageViews: integer("landing_page_views"),
    matchStatus: text("match_status").notNull(),
    matchedChannelSlug: text("matched_channel_slug").references(
      () => channels.slug,
      { onUpdate: "cascade" },
    ),
    matchedCountryCode: text("matched_country_code").references(
      () => countries.code,
      { onUpdate: "cascade" },
    ),
    matchedProductSlug: text("matched_product_slug").references(
      () => products.slug,
      { onUpdate: "cascade" },
    ),
    matchedCanonicalAdGroupKey: text("matched_canonical_ad_group_key"),
    productMatchCandidates: jsonb("product_match_candidates")
      .notNull()
      .default(sql`'[]'::jsonb`),
    adGroupMatchCandidates: jsonb("ad_group_match_candidates")
      .notNull()
      .default(sql`'[]'::jsonb`),
    reviewReason: text("review_reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_meta_url_spend_cov_run_ad_url").on(
      t.ingestRunId,
      t.date,
      t.adId,
      t.destinationUrlIndex,
    ),
    index("idx_meta_url_spend_cov_run_url").on(
      t.ingestRunId,
      t.normalizedDestinationUrl,
    ),
    index("idx_meta_url_spend_cov_status_date").on(t.matchStatus, t.date),
    index("idx_meta_url_spend_cov_ad").on(t.adId, t.date),
    check(
      "meta_url_spend_cov_status_check",
      sql`${t.matchStatus} IN ('matched', 'unmapped', 'ambiguous', 'product_only', 'ad_group_matched')`,
    ),
    check(
      "meta_url_spend_cov_url_index_check",
      sql`${t.destinationUrlIndex} >= 0`,
    ),
    check(
      "meta_url_spend_cov_url_count_check",
      sql`${t.destinationUrlCount} >= 0`,
    ),
    check("meta_url_spend_cov_spend_check", sql`${t.adSpend} >= 0`),
    check("meta_url_spend_cov_impressions_check", sql`${t.impressions} >= 0`),
    check("meta_url_spend_cov_clicks_check", sql`${t.clicks} >= 0`),
    check(
      "meta_url_spend_cov_outbound_clicks_check",
      sql`${t.outboundClicks} IS NULL OR ${t.outboundClicks} >= 0`,
    ),
    check(
      "meta_url_spend_cov_landing_page_views_check",
      sql`${t.landingPageViews} IS NULL OR ${t.landingPageViews} >= 0`,
    ),
  ],
);

/**
 * Durable per-day spend-coverage evidence produced by the daily spend
 * reconciliation (see `app/lib/attribution/daily-spend-reconciliation.ts`).
 *
 * One row per `(reconciliation_run_id, date, channel_slug, country_code)`.
 * `covered` records whether that in-scope `(channel, country)` pair had at
 * least one non-null `daily_ad_performance.ad_spend` fact for the date, and
 * `spend` is the summed fact spend for that pair (null when uncovered). This is
 * the audit trail behind "did we resolve `daily_summary.total_ad_spend` for
 * this day, and from which facts" — it is written by the reconciliation
 * backfill, never on the dashboard read path.
 *
 * `reconciliation_run_id` FKs to `ingest_runs.id` (source
 * `'spend_reconciliation'`), mirroring `meta_url_spend_coverage_diagnostics`.
 * The reconciliation is append-only: each backfill inserts a fresh run plus its
 * coverage rows, and the latest succeeded run for a window is authoritative.
 */
export const dailySpendCoverage = pgTable(
  "daily_spend_coverage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reconciliationRunId: uuid("reconciliation_run_id")
      .notNull()
      .references(() => ingestRuns.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    channelSlug: text("channel_slug")
      .notNull()
      .references(() => channels.slug, { onUpdate: "cascade" }),
    countryCode: text("country_code")
      .notNull()
      .references(() => countries.code, { onUpdate: "cascade" }),
    covered: booleanColumn("covered").notNull(),
    spend: numeric("spend", { precision: 12, scale: 2 }),
    spendFactCount: integer("spend_fact_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_daily_spend_coverage_run_date_scope").on(
      t.reconciliationRunId,
      t.date,
      t.channelSlug,
      t.countryCode,
    ),
    index("idx_daily_spend_coverage_scope_date").on(
      t.channelSlug,
      t.countryCode,
      t.date,
    ),
    index("idx_daily_spend_coverage_run").on(t.reconciliationRunId),
    check(
      "daily_spend_coverage_fact_count_check",
      sql`${t.spendFactCount} >= 0`,
    ),
    check(
      "daily_spend_coverage_covered_consistency_check",
      sql`(${t.covered} = true AND ${t.spendFactCount} > 0) OR (${t.covered} = false AND ${t.spendFactCount} = 0)`,
    ),
  ],
);

/**
 * The operational ledger: one row per thing that went wrong (or per mapping
 * proposal) that an operator was told about, and what became of it.
 *
 * This table exists so an alert has somewhere durable to remember itself
 * between the moment it fires and the moment it resolves. Without it a Slack
 * message is the only record, which means nothing can correlate a recovery
 * back to the failure it recovered from, and a re-run posts a second alert
 * instead of replying in the first one's thread.
 *
 * Writes are owned by the alerting layer, never by ingest itself: ingest
 * records its own outcome in `ingest_runs`, and this table records the
 * consequence someone was notified about.
 *
 * Deliberate shape decisions:
 *
 * - `classification` is free-form text at the column level, like
 *   `ingest_runs.source`. Code assigns it, never the narration model, but the
 *   vocabulary is not yet settled: the first consumers will
 *   reveal which labels are load-bearing, and guessing a `check` now would only
 *   force a migration to widen it. The shape is still bounded in the DAO
 *   (`assertBoundedIncidentClassification`), so an open vocabulary is not an
 *   opening for upstream error text.
 * - `window_start` / `window_end` are nullable because not every incident has a
 *   date window. An ingest failure covers the dates it was restating; a token
 *   going stale covers no dates at all.
 * - `evidence` holds the bounded, code-assembled facts behind the alert. It
 *   must never carry raw upstream error text, payloads, or stack traces —
 *   `ingest_runs.error_message` stays server-side (see `docs/claude-tag.md`).
 *   The bound is enforced in TypeScript, not SQL, the same way
 *   `intelligems_member_resolution_observations.sanitized_evidence` is.
 * - `slack_thread_ts` is the correlation key a later recovery observation
 *   replies into. One incident owns at most one thread, which the unique
 *   constraint enforces; many incidents may have no thread yet, which Postgres
 *   allows because nulls are distinct.
 */
export const operationalIncidents = pgTable(
  "operational_incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    source: text("source").notNull(),
    windowStart: date("window_start"),
    windowEnd: date("window_end"),
    classification: text("classification").notNull(),
    slackChannelId: text("slack_channel_id"),
    slackThreadTs: text("slack_thread_ts"),
    status: text("status").notNull().default("open"),
    evidence: jsonb("evidence")
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("uq_operational_incidents_slack_thread").on(
      t.slackChannelId,
      t.slackThreadTs,
    ),
    index("idx_operational_incidents_source_status").on(t.source, t.status),
    index("idx_operational_incidents_kind_created").on(
      t.kind,
      t.createdAt.desc(),
    ),
    check(
      "operational_incidents_kind_check",
      sql`${t.kind} IN ('ingest_failure', 'token_health', 'mapping_proposal')`,
    ),
    check(
      "operational_incidents_status_check",
      sql`${t.status} IN ('open', 'recovered', 'proposal_pending', 'applied', 'dismissed')`,
    ),
    check(
      "operational_incidents_window_consistency_check",
      sql`(${t.windowStart} IS NULL AND ${t.windowEnd} IS NULL) OR (${t.windowStart} IS NOT NULL AND ${t.windowEnd} IS NOT NULL AND ${t.windowStart} <= ${t.windowEnd})`,
    ),
    check(
      "operational_incidents_thread_requires_channel_check",
      sql`${t.slackThreadTs} IS NULL OR ${t.slackChannelId} IS NOT NULL`,
    ),
  ],
);

/**
 * Northbeam Data Export facts at the vendor's own ad-level export grain.
 *
 * This is a record of what Northbeam reported on the day we fetched it, not a
 * derived view: Northbeam restates recent days as modeled conversions settle,
 * so the daily job re-fetches a trailing window and replaces these rows.
 *
 * Grain notes, all confirmed against a real ad-level export (2026-08-13):
 *
 * - `(date, platform, campaign_id, ad_set_id, ad_id)` plus the attribution
 *   tuple is the natural key. `(date, platform, ad_id)` alone is NOT unique —
 *   Northbeam returns non-ad rows (email flows, SMS, organic) with an empty
 *   `ad_id`, and those collide with each other. Empty id strings are kept
 *   verbatim rather than nulled so the key stays total.
 * - `platform` holds Northbeam's raw internal code (`fb`, `adwords`,
 *   `tiktok_gmv`, ...), not the friendly name its breakdown endpoint shows.
 *   Some rows carry a JSON blob such as `{"medium":"sms","source":"..."}`
 *   instead of a code; it is stored as-is.
 * - For `platform = 'fb'`, `ad_id` is the platform's own Meta ad ID, which is
 *   what makes this table joinable to `meta_ad_creative_url_cache` and the
 *   URL-matched spend machinery.
 * - **Every metric is `numeric`, including the count-shaped ones.** Multi-touch
 *   attribution splits an event across touchpoints, so a real row can report
 *   0.111… transactions or 156922.708… impressions — both observed in live
 *   exports. `visits` has not been seen fractional, but it is the same class
 *   of attributed metric from the same engine, so it is stored the same way
 *   rather than betting on it. An integer column here loses real data
 *   silently.
 * - The attribution tuple is part of row identity so a second model or window
 *   can land beside the first without a migration. Values are the request-side
 *   identifiers we asked for, not the display names the CSV echoes back.
 *
 * Per invariant 1 no ROAS or CAC column exists here even though Northbeam can
 * report both; the components are stored and the ratios computed at read time.
 *
 * Runs replace their whole fetched window rather than upserting row by row —
 * see `northbeam-dao.server.ts` for why a restatement makes an upsert wrong.
 */
export const dailyNorthbeamAdPerformance = pgTable(
  "daily_northbeam_ad_performance",
  {
    date: date("date").notNull(),
    platform: text("platform").notNull(),
    campaignId: text("campaign_id").notNull(),
    campaignName: text("campaign_name").notNull(),
    adSetId: text("ad_set_id").notNull(),
    adSetName: text("ad_set_name").notNull(),
    adId: text("ad_id").notNull(),
    adName: text("ad_name").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull(),

    attributionModel: text("attribution_model").notNull(),
    attributionWindowDays: smallint("attribution_window_days").notNull(),
    accountingMode: text("accounting_mode").notNull(),

    spend: numeric("spend", { precision: 18, scale: 6 }),
    attributedRevenue: numeric("attributed_revenue", {
      precision: 18,
      scale: 6,
    }),
    transactions: numeric("transactions", { precision: 18, scale: 6 }),
    visits: numeric("visits", { precision: 18, scale: 6 }),
    impressions: numeric("impressions", { precision: 18, scale: 6 }),

    ingestRunId: uuid("ingest_run_id")
      .notNull()
      .references(() => ingestRuns.id, { onDelete: "restrict" }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({
      columns: [
        t.date,
        t.platform,
        t.campaignId,
        t.adSetId,
        t.adId,
        t.attributionModel,
        t.attributionWindowDays,
        t.accountingMode,
      ],
    }),
    index("idx_daily_northbeam_ad_performance_ad").on(t.adId, t.date),
    index("idx_daily_northbeam_ad_performance_platform_date").on(
      t.platform,
      t.date,
    ),
    index("idx_daily_northbeam_ad_performance_run").on(t.ingestRunId),
    check(
      "daily_northbeam_ad_performance_window_check",
      sql`${t.attributionWindowDays} IN (1, 3, 7, 14, 30, 60, 90)`,
    ),
    check(
      "daily_northbeam_ad_performance_accounting_mode_check",
      sql`${t.accountingMode} IN ('cash', 'accrual')`,
    ),
  ],
);
